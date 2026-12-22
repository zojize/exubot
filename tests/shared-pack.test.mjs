import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { after, before, test } from 'node:test'
import { MessageFlags } from 'discord.js'
import { packButtons } from '../server/services/headhunting/controls.ts'

const owner = '100000000000000001'
const friend = '100000000000000002'
const bystander = '100000000000000003'
const guildId = '200000000000000001'
const credit = `<@${friend}> 帮 <@${owner}> 开了包`

// Run the real listener and SQLite recovery journal without a gateway or renderer.
const gacha = `data:text/javascript,${encodeURIComponent(`
  export const packs = new Map()
  export const findGachaPack = id => packs.get(id)
  export const readCharacters = () => ({ a: { name: '阿米娅', appellation: 'Amiya' } })
`)}`
const media = `data:text/javascript,${encodeURIComponent(`
  export const dropMedia = () => {}
  export const pullMedia = { warm() {}, release() {}, get: async () => ({ file: new Uint8Array(1) }) }
`)}`
const { packs } = await import(gacha)
let press, recover, journal, app
const cwd = process.cwd()

before(async () => {
  app = await mkdtemp(join(tmpdir(), 'exubot-pack-buttons-'))
  await mkdir(join(app, 'data'))
  process.chdir(app)
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('/utils/gacha'))
        return { url: gacha, shortCircuit: true }
      if (specifier.endsWith('/headhunting/media'))
        return { url: media, shortCircuit: true }
      if (specifier.endsWith('/headhunting/practice'))
        return { url: 'data:text/javascript,export const practiceOperatorNames = {}', shortCircuit: true }
      if (specifier.startsWith('.') && !specifier.endsWith('.ts') && !context.parentURL.includes('/node_modules/'))
        specifier += '.ts'
      return next(specifier, context)
    },
  })
  globalThis.defineListener = (_, handler) => handler
  try {
    ;({ default: press } = await import('../discord/listeners/headhunting.ts'))
    ;({ recoverPackEdits: recover } = await import('../discord/listeners/recoverHeadhunting.ts'))
    journal = await import('../server/services/headhunting/packs.ts')
  }
  finally {
    delete globalThis.defineListener
    hooks.deregister()
  }
})

after(async () => {
  process.chdir(cwd)
  await rm(app, { recursive: true, force: true })
})

function discordPack(id, count, scope = guildId, language = 'zh') {
  const receipt = Object.freeze({
    guildId: scope,
    poolName: '惊奇幻想夜',
    owner,
    counter: 22,
    operators: Array.from({ length: count }, () => ({ id: 'a', rarity: 5 })),
  })
  packs.set(id, receipt)
  const message = {
    id: `message-${id}`,
    interactionMetadata: {
      id,
      user: { id: owner },
    },
    components: packButtons(id, 'drop', count, { language }),
    content: '',
  }
  const updates = []
  const notices = []
  const gateway = { failUpload: false, loseUploadResponse: false }
  const button = (index = 0) => message.components[0].components[index].custom_id
  const click = (user, customId = button(), server = guildId, locale = 'zh-CN') => press({
    locale,
    isButton: () => true,
    customId,
    user: { id: user },
    guildId: server,
    channelId: 'channel',
    message,
    deferUpdate: async () => {},
    fetchReply: async () => ({
      components: message.components.map(row => ({
        ...row,
        components: row.components.map(b => ({ ...b, customId: b.custom_id })),
      })),
    }),
    editReply: async (edit) => {
      if (edit.files && gateway.failUpload)
        throw new Error('failed upload')
      if (edit.content !== undefined) {
        assert.deepEqual(edit.allowedMentions, { parse: [] })
        message.content = edit.content
      }
      message.components = edit.components
      updates.push(edit)
      if (edit.files && gateway.loseUploadResponse)
        throw new Error('lost response')
    },
    followUp: async (notice) => {
      assert.equal(notice.flags, MessageFlags.Ephemeral)
      notices.push(notice.content)
    },
  })
  return {
    button,
    click,
    message,
    updates,
    notices,
    gateway,
  }
}

test('simultaneous openers share one reveal; only its owner and first opener can advance it', async () => {
  const pack = discordPack('123', 10)
  const original = pack.button()
  await Promise.all([
    pack.click(friend, original),
    pack.click(bystander, original),
  ])
  assert.equal(pack.updates.length, 2)
  assert.ok(!pack.updates[0].content.includes(credit))
  assert.ok(pack.message.content.includes(credit))
  const next = pack.button()
  await pack.click(bystander, next)
  assert.equal(pack.updates.length, 2)
  assert.match(pack.notices[0], /继续查看/)
  await pack.click(owner, next)
  assert.match(pack.message.content, /第 1 位/)
  await pack.click(friend, next) // Stale click on the previous view.
  assert.equal(pack.updates.length, 4)
  await pack.click(friend, pack.button(1))
  assert.deepEqual(pack.message.components, [])
  assert.ok(pack.message.content.includes(credit))
  assert.match(pack.message.content, /已寻访次数：22[\s\S]+寻访结果/)
})

test('failed opening restores an unclaimed pack; a self-open writes no attribution', async () => {
  const pack = discordPack('124', 1)
  pack.gateway.failUpload = true
  await pack.click(friend)
  assert.equal(pack.message.components[0].components[0].disabled, false)
  assert.ok(!pack.message.content.includes(credit))
  assert.deepEqual(journal.readPackEdits(), [])
  pack.gateway.failUpload = false
  await pack.click(owner)
  assert.match(pack.message.content, /寻访结果：阿米娅（5星）/)
  assert.ok(!pack.message.content.includes('开了包'))
  assert.deepEqual(pack.message.components, [])
})

test('a lost successful upload response retains credit and rejects a stale claim', async () => {
  const pack = discordPack('128', 10)
  const original = pack.button()
  pack.gateway.loseUploadResponse = true
  await pack.click(friend, original)
  assert.deepEqual(pack.notices, [])
  assert.deepEqual(journal.readPackEdits(), [])
  await pack.click(bystander, original)
  assert.equal(pack.updates.length, 2)
  assert.ok(pack.message.content.includes(credit))
})

test('restart restores waiting controls and keeps the credited friend on the next reveal', async () => {
  const pack = discordPack('125', 10)
  await pack.click(friend)
  const skip = pack.button(1)
  pack.message.components = packButtons('125', 'open', 10, { pending: 'skip', helperId: friend })
  journal.recordPackEdit('channel', pack.message.id, skip)
  await recover({
    isReady: () => true,
    user: { id: 'bot' },
    rest: {
      get: async () => ({
        ...pack.message,
        author: { id: 'bot' },
      }),
      patch: async (_, { body }) => { pack.message.components = body.components },
    },
  })
  assert.deepEqual(journal.readPackEdits(), [])
  assert.ok(pack.message.components[0].components.every(b => !b.disabled))
  assert.equal(pack.button(1), skip)
  await pack.click(friend, skip)
  assert.ok(pack.message.content.includes(credit))
})

test('receipts stay in their server, and old unscoped receipts require the original Discord interaction', async () => {
  const pack = discordPack('126', 1)
  await pack.click(friend, pack.button(), 'another-server')
  assert.equal(pack.updates.length, 0)
  assert.match(pack.notices[0], /找不到/)
  const old = discordPack('127', 1, 'legacy')
  old.message.interactionMetadata.id = 'different-command'
  await old.click(friend)
  assert.equal(old.updates.length, 0)
  old.message.interactionMetadata.id = '127'
  await old.click(friend)
  assert.ok(old.message.content.includes(credit))
})

test('an English pack keeps its language when a Chinese-speaking helper opens it and on recovery', async () => {
  const pack = discordPack('129', 10, guildId, 'en')
  assert.equal(pack.message.components[0].components[0].label, 'Open pack')
  await pack.click(friend)
  assert.equal(pack.updates[0].components[0].components[0].label, 'Opening…')
  assert.match(pack.message.content, /Night of Wonders — Ten pulls\nBanner pulls: 22/)
  assert.match(pack.message.content, /opened the pack for/)
  await pack.click(bystander)
  assert.match(pack.notices[0], /继续查看/)
  await pack.click(bystander, pack.button(), guildId, 'en-GB')
  assert.match(pack.notices[1], /Only the player/)
  journal.recordPackEdit('channel', pack.message.id, pack.button())
  pack.message.components = packButtons('129', 'open', 10, { language: 'en', pending: 'next', helperId: friend })
  await recover({
    isReady: () => true,
    user: { id: 'bot' },
    rest: {
      get: async () => ({
        ...pack.message,
        author: { id: 'bot' },
      }),
      patch: async (_, { body }) => { pack.message.components = body.components },
    },
  })
  assert.deepEqual(pack.message.components[0].components.map(b => b.label), ['→', 'Skip'])
  await pack.click(friend)
  assert.match(pack.message.content, /Operator 1 of 10: Amiya \(5★\)/)
  await pack.click(owner, pack.button(1))
  assert.match(pack.message.content, /Results: Amiya/)
  assert.doesNotMatch(pack.message.content, /\p{Script=Han}/u)
  assert.deepEqual(pack.message.components, [])
})
