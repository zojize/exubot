import type { ButtonInteraction } from 'discord.js'
import { performance } from 'node:perf_hooks'
import { ComponentType, MessageFlags } from 'discord.js'
import { advancePack, packButtons, readPackButton } from '../../server/services/headhunting/controls'
import { animationBanner, findPack } from '../../server/services/headhunting/packs'
import { readCharacters } from '../../server/utils/gacha'
import { pullMedia } from '../../shared/headhunting/media'

const editing = new Set<string>()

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
  if (next === undefined || next === 'drop' || editing.has(click.message.id))
    return

  editing.add(click.message.id)
  try {
    // Each row identifies its exact position in the pack. Ignore clicks delivered after it changed.
    const message = await click.fetchReply()
    const current = message.components.some(row => row.type === ComponentType.ActionRow
      && row.components.some(component => component.type === ComponentType.Button && component.customId === click.customId))
    if (!current)
      return

    const operators = pack.operators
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
    let content = `${animationBanner} · 寻访十次`
    if (finished || typeof next === 'number') {
      const characters = readCharacters()
      const shown = finished
        ? operators
        : [operators[next as number]!]
      const names = shown.map(op => `${characters[op.id]?.name ?? op.id}（${op.rarity}星）`).join('、')
      content = `${finished
        ? '寻访结果'
        : `第 ${Number(next) + 1} 位 / 共 10 位`} · ||${names}||`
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
    if (finished)
      pullMedia.release(button.id)
    const edited = performance.now()
    // eslint-disable-next-line no-console -- Separate renderer wait from Discord upload latency in production.
    console.info('Headhunting GIF edited', JSON.stringify({
      pack: button.id,
      view: next,
      source: media.source,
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
    await click.followUp({ content: '寻访动画未能更新，请重试。', flags: MessageFlags.Ephemeral })
  }
  finally {
    editing.delete(click.message.id)
  }
}

export default defineListener('interactionCreate', async (interaction) => {
  if (interaction.isButton())
    await pressButton(interaction)
})
