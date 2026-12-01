import type { ButtonInteraction, Message } from 'discord.js'
import { performance } from 'node:perf_hooks'
import { ComponentType, MessageFlags } from 'discord.js'
import { packCaption } from '../../server/services/headhunting/command'
import { advancePack, packButtons, readPackButton } from '../../server/services/headhunting/controls'
import { activePackEdits, clearPackEdit, findPack, lockPackEdit, recordPackEdit } from '../../server/services/headhunting/packs'
import { readCharacters } from '../../server/utils/gacha'
import { pullMedia } from '../../shared/headhunting/media'
import { practiceOperatorNames } from '../../shared/headhunting/practice'
import { recoverPackEdits } from './recoverHeadhunting'

function matchingButton(message: Message, customId: string) {
  for (const row of message.components) {
    if (row.type === ComponentType.ActionRow) {
      for (const component of row.components) {
        if (component.type === ComponentType.Button && component.customId === customId)
          return component
      }
    }
  }
}

async function pressButton(click: ButtonInteraction) {
  const button = readPackButton(click.customId)
  if (!button)
    return

  // A fresh component token can edit the original message even after the slash token expires.
  const received = performance.now()
  await click.deferUpdate()
  const pack = findPack(button.id)
  if (!pack || pack.owner !== click.user.id) {
    await click.followUp({
      content: pack ? '只有发起寻访的博士可以操作这个寻访包。' : '找不到这个寻访包，请重新寻访。',
      flags: MessageFlags.Ephemeral,
    })
    return
  }
  const next = advancePack(button.view, button.action, pack.operators.length)
  if (next === undefined || next === 'drop')
    return

  const messageId = click.message.id
  // A new button can be clicked before the HTTP edit that enabled it has returned.
  while (activePackEdits.has(messageId))
    await activePackEdits.get(messageId)
  const unlock = lockPackEdit(messageId)
  let recorded = false
  let needsRecovery = false
  const operators = pack.operators
  try {
    const current = matchingButton(await click.fetchReply(), click.customId)
    if (!current || current.disabled)
      return

    recordPackEdit(click.channelId, messageId, click.customId)
    recorded = true
    // Keep the current caption and attachment in place while the next GIF is prepared and uploaded.
    await click.editReply({
      components: packButtons(button.id, button.view, operators.length, button.action),
    })
    const busyMs = Math.round(performance.now() - received)
    const finished = next === 'summary' || (next === 'open' && operators.length === 1) || next === 9
    const stage = typeof next === 'number'
      ? 'operator'
      : next
    const beforeMedia = performance.now()
    const pending = pullMedia.get(button.id, operators, stage, typeof next === 'number'
      ? next
      : 0)
    if (!finished) {
      pullMedia.warm(button.id, operators, typeof next === 'number'
        ? next + 1
        : 0)
    }
    const media = await pending
    const fetched = performance.now()
    let content = packCaption(pack.poolName, operators.length, pack.counter, pack.practice)
    if (finished || typeof next === 'number') {
      const characters = readCharacters()
      const shown = finished
        ? operators
        : [operators[next as number]!]
      const names = shown.map(op => `${practiceOperatorNames[op.id] ?? characters[op.id]?.name ?? op.id}（${op.rarity}星）`).join('、')
      content += `\n${finished
        ? '寻访结果'
        : `第 ${Number(next) + 1} 位 / 共 10 位`} · ${names}`
    }
    const name = next === 'summary'
      ? 'results'
      : typeof next === 'number'
        ? next + 1
        : 'open'
    const editingAt = performance.now()
    await click.editReply({
      content,
      attachments: [],
      files: [
        { attachment: media.file, name: `headhunting-${name}.gif` },
      ],
      components: packButtons(button.id, next, operators.length),
    })
    clearPackEdit(messageId, click.customId)
    recorded = false
    if (finished)
      pullMedia.release(button.id)
    const edited = performance.now()
    // eslint-disable-next-line no-console -- Separate renderer wait from Discord upload latency in production.
    console.info('Headhunting GIF edited', JSON.stringify({
      pack: button.id,
      view: next,
      source: media.source,
      busyMs,
      renderMs: media.renderMs,
      waitMs: Math.round(fetched - beforeMedia),
      editMs: Math.round(edited - editingAt),
      totalMs: Math.round(edited - received),
      bytes: media.file.length,
    }))
  }
  catch (error) {
    const detail = error instanceof Error
      ? error.message
      : 'Unknown error'
    console.error('Headhunting message update failed:', detail)
    if (recorded) {
      try {
        const current = matchingButton(await click.fetchReply(), click.customId)
        if (current?.disabled) {
          await click.editReply({
            components: packButtons(button.id, button.view, operators.length),
          })
        }
        clearPackEdit(messageId, click.customId)
        // The attachment edit can succeed at Discord even if the HTTP response is lost.
        if (!current)
          return
      }
      catch {
        needsRecovery = true
      }
    }
    await click.followUp({ content: '寻访动画未能更新，请重试。', flags: MessageFlags.Ephemeral })
  }
  finally {
    unlock()
    if (needsRecovery)
      void recoverPackEdits(click.client)
  }
}

export default defineListener('interactionCreate', async (interaction) => {
  if (interaction.isButton())
    await pressButton(interaction)
})
