import type { ButtonInteraction, Message } from 'discord.js'
import type { PackView } from '../../server/services/headhunting/controls'
import type { Language } from '../../shared/headhunting/language'
import { performance } from 'node:perf_hooks'
import { ComponentType, MessageFlags } from 'discord.js'
import { displayOperators, packCaption } from '../../server/services/headhunting/command'
import { advancePack, packButtons, readPackButton } from '../../server/services/headhunting/controls'
import { activePackEdits, clearPackEdit, findPack, lockPackEdit, recordPackEdit } from '../../server/services/headhunting/packs'
import { gachaScope, LEGACY_GACHA_SCOPE } from '../../server/utils/gacha-database'
import { languageFor } from '../../shared/headhunting/language'
import { pullMedia } from '../../shared/headhunting/media'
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

function isFinalView(view: PackView, count: number) {
  return view === 'summary' || view === 9 || (view === 'open' && count === 1)
}

function captionForView(pack: NonNullable<ReturnType<typeof findPack>>, operators: ReturnType<typeof displayOperators>, language: Language, view: PackView, helperId?: string) {
  let caption = packCaption(pack.poolName, operators.length, language, pack.counter)
  if (helperId) {
    caption += language === 'en'
      ? `\n<@${helperId}> opened the pack for <@${pack.owner}>`
      : `\n<@${helperId}> 帮 <@${pack.owner}> 开了包`
  }
  const final = isFinalView(view, operators.length)
  if (!final && typeof view !== 'number')
    return caption
  const shown = typeof view === 'number' && !final
    ? [operators[view]!]
    : operators
  const position = Number(view) + 1
  if (language === 'en') {
    const label = final
      ? 'Results'
      : `Operator ${position} of ${operators.length}`
    const names = shown.map(op => `${op.name} (${op.rarity}★)`).join(', ')
    return `${caption}\n${label}: ${names}`
  }
  const label = final
    ? '寻访结果'
    : `第 ${position} 位 / 共 ${operators.length} 位`
  const names = shown.map(op => `${op.name}（${op.rarity}星）`).join('、')
  return `${caption}\n${label}：${names}`
}

function belongsToInteraction(pack: NonNullable<ReturnType<typeof findPack>>, id: string, click: ButtonInteraction) {
  if (pack.guildId !== LEGACY_GACHA_SCOPE)
    return pack.guildId === gachaScope(click.guildId)
  // Legacy receipts lack a guild. Discord still identifies their original slash command.
  const original = click.message.interactionMetadata ?? click.message.interaction
  return original?.id === id && original.user.id === pack.owner
}

async function pressButton(click: ButtonInteraction) {
  const button = readPackButton(click.customId)
  if (!button)
    return

  // A fresh component token can edit the original message even after the slash token expires.
  const received = performance.now()
  await click.deferUpdate()
  const { language } = button
  const english = languageFor(click.locale) === 'en'
  const pack = findPack(button.id)
  if (!pack || !belongsToInteraction(pack, button.id, click)) {
    await click.followUp({
      content: english ? 'Pack not found. Start a new pull.' : '找不到这个寻访包，请重新寻访。',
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
  try {
    const operators = displayOperators(pack.operators, language)
    const current = matchingButton(await click.fetchReply(), click.customId)
    if (!current || current.disabled)
      return
    if (button.view !== 'drop' && click.user.id !== pack.owner && click.user.id !== button.helperId) {
      await click.followUp({
        content: english ? 'Only the player who pulled or opened this pack can continue.' : '只有发起寻访或开包的博士可以继续查看。',
        flags: MessageFlags.Ephemeral,
      })
      return
    }

    recordPackEdit(click.channelId, messageId, click.customId)
    recorded = true
    await click.editReply({
      content: captionForView(pack, operators, language, button.view, button.helperId),
      allowedMentions: { parse: [] },
      components: packButtons(button.id, button.view, operators.length, { language, pending: button.action, helperId: button.helperId }),
    })
    const busyMs = Math.round(performance.now() - received)
    const finished = isFinalView(next, operators.length)
    const stage = typeof next === 'number'
      ? 'operator'
      : next
    const beforeMedia = performance.now()
    const pending = pullMedia.get(button.id, operators, stage, language, typeof next === 'number'
      ? next
      : 0)
    if (!finished) {
      pullMedia.warm(button.id, operators, language, typeof next === 'number'
        ? next + 1
        : 0)
    }
    const media = await pending
    const fetched = performance.now()
    const name = next === 'summary'
      ? 'results'
      : typeof next === 'number'
        ? next + 1
        : 'open'
    const editingAt = performance.now()
    const helperId = button.view === 'drop' && click.user.id !== pack.owner
      ? click.user.id
      : button.helperId
    await click.editReply({
      content: captionForView(pack, operators, language, next, helperId),
      allowedMentions: { parse: [] },
      attachments: [],
      files: [
        { attachment: media.file, name: `headhunting-${name}.gif` },
      ],
      components: packButtons(button.id, next, operators.length, { language, helperId }),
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
            components: packButtons(button.id, button.view, pack.operators.length, { language, helperId: button.helperId }),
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
    await click.followUp({
      content: english ? 'Couldn’t update the animation. Please try again.' : '寻访动画未能更新，请重试。',
      flags: MessageFlags.Ephemeral,
    })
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
