import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { test as nodeTest } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')
const host = '127.0.0.1'

nodeTest('gacha progress survives command edits and process restarts', async () => {
  const app = await mkdtemp(join(tmpdir(), 'exubot-gacha-'))
  let dev
  let stopped
  let log = ''

  try {
    const socket = createServer().listen(0, host)
    await once(socket, 'listening')
    const origin = `http://${host}:${socket.address().port}`
    await new Promise(resolve => socket.close(resolve))

    const excel = 'data/ArknightsGameResource/gamedata/excel'
    for (const path of [
      'discord/commands',
      'server/utils',
      'server/services/headhunting',
      'shared',
      'data/headhunting/bag',
      'data/headhunting/renderer/assets/award/kernel',
      'public',
      excel,
    ])
      await mkdir(join(app, path), { recursive: true })
    for (const path of [
      'discord/i18n.ts',
      'discord/commands/1pull.ts',
      'discord/commands/10pull.ts',
      'discord/commands/pullHistory.ts',
      'server/utils/gacha.ts',
      'server/utils/gacha-database.ts',
      'server/services/headhunting/command.ts',
      'server/services/headhunting/controls.ts',
      'server/services/headhunting/history.ts',
      'server/services/headhunting/history-command.ts',
    ])
      await copyFile(join(root, path), join(app, path))
    await cp(join(root, 'discord/locales'), join(app, 'discord/locales'), { recursive: true })
    await cp(join(root, 'shared/headhunting'), join(app, 'shared/headhunting'), { recursive: true })
    const modules = join(app, 'node_modules')
    await mkdir(modules)
    for (const name of await readdir(join(root, 'node_modules'))) {
      if (!name.startsWith('.'))
        await symlink(join(root, 'node_modules', name), join(modules, name), 'dir')
    }

    const write = (path, data) => writeFile(join(app, path), data)
    const single = join(app, 'discord/commands/1pull.ts')
    const before = await readFile(single, 'utf8')
    await write('discord/commands/other.ts', before.replace('寻访一次', 'other').replace('interaction.user.id', '"other-player"'))
    await write('discord/commands/guest.ts', before.replace('寻访一次', 'guest').replace('interaction.user.id', '"guest-player"'))
    const retry = before.replace('寻访一次', 'retry').replace('interaction.user.id', '"retry-player"').replace('interaction.id ?? randomUUID()', '"repeated-interaction"')
    await write('discord/commands/retry.ts', retry)
    await write('discord/commands/retry-other-guild.ts', retry.replace('@name retry', '@name retry-other-guild')
      .replace('interaction.guildId', '"111111111111111111"'))
    for (const [command, guild] of [
      ['guild-a', '111111111111111111'],
      ['guild-b', '222222222222222222'],
    ]) {
      await write(`discord/commands/${command}.ts`, before.replace('寻访一次', command)
        .replace('interaction.guildId', JSON.stringify(guild)))
    }
    await write('discord/commands/practice-retry.ts', before.replace('寻访一次', 'practice-retry')
      .replace('interaction.user.id', '"other-player"').replace('interaction.id ?? randomUUID()', '"practice-receipt"'))
    const beforeLaunch = Date.parse('2026-12-01T18:00:00+08:00')
    await write('clock', String(beforeLaunch))
    await write('server/utils/fixture-clock.ts', `import { readFileSync } from 'node:fs'
      export class FixtureDate extends globalThis.Date {
        static now() { return Number(readFileSync('clock', 'utf8')) }
      }`)
    const service = await readFile(join(app, 'server/utils/gacha.ts'), 'utf8')
    await write('server/utils/gacha.ts', `import { FixtureDate as Date } from './fixture-clock'\n${service}\nexport const fixtureExecutor = () => GachaExecutor\n`)
    // The renderer is tested independently. This worker keeps background prefetches local to the fixture.
    await writeFile(join(app, 'render-fixture'), `#!/bin/sh
case "$1" in
  */history_card.py)
    cat > history-input.json
    if [ -f fail-history-render ]; then exit 1; fi
    printf '\\211PNG\\r\\n\\032\\n'
    ;;
  *) printf GIF89a > "$2" ;;
esac
`, { mode: 0o700 })
    for (const tier of [3, 4, 5, 6])
      await write(`data/headhunting/bag/drop-${tier}.gif`, 'GIF89a')
    for (const icon of ['operator', 'guaranteed', 'certificate'])
      await write(`data/headhunting/renderer/assets/award/kernel/${icon}.png`, 'fixture')
    await write('data/headhunting/renderer/operators.json', JSON.stringify({
      operator: { rarity: 4 },
      guaranteed: { rarity: 5 },
      featured: { name: '莫菲丝', rarity: 6 },
      common: { rarity: 3 },
      char_4105_almond: { rarity: 5 },
    }))
    await write('package.json', '{"type":"module","private":true}')
    await write('app.vue', '<template><div /></template>')
    await write('pool-endpoint.mjs', `export const WEEDY_ENDPOINT = ${JSON.stringify(origin)}`)
    await write('nuxt.config.ts', `export default defineNuxtConfig({
      modules: ['nuxt-discord'],
      compatibilityDate: '2026-11-01',
      devtools: { enabled: false },
      discord: { autoStart: false, watch: { enabled: true, hostname: '${host}', port: 0, sync: false } },
      alias: {
        'prts-widgets/utils/consts': ${JSON.stringify(join(app, 'pool-endpoint.mjs'))},
        'prts-widgets': ${JSON.stringify(join(root, 'deps/prts-widgets/src'))},
      },
    })`)
    await write(`${excel}/character_table.json`, JSON.stringify({
      operator: { name: 'Operator' },
      guaranteed: { name: 'Guaranteed Operator' },
    }))
    const pool = {
      gachaPoolId: 'test',
      gachaPoolName: 'Pool',
      openTime: 0,
      gachaRuleType: 'NORMAL',
      guarantee5Avail: 1,
      guarantee5Count: 12,
    }
    const pools = [
      pool,
      { ...pool, gachaPoolId: 'second', gachaPoolName: 'Second Pool' },
      { ...pool, gachaPoolId: 'expired', gachaPoolName: 'Retired Pool' },
      {
        ...pool,
        gachaPoolId: 'LINKAGE_test',
        gachaPoolName: 'Linkage Pool',
        gachaRuleType: 2,
        linkageParam: { guaranteeTarget6Count: 2 },
      },
      { ...pool, gachaPoolId: 'unrenderable', gachaPoolName: 'Missing Assets' },
      {
        ...pool,
        gachaPoolId: 'classic',
        gachaPoolName: 'Classic Pool',
        gachaRuleType: 4,
      },
      {
        ...pool,
        gachaPoolId: 'missing-token',
        gachaPoolName: 'Missing Kernel Token',
        gachaRuleType: 4,
      },
    ]
    await write(`${excel}/gacha_table.json`, JSON.stringify({
      gachaPoolClient: pools,
    }))
    const availCharInfo = {
      perAvailList: [
        {
          rarityRank: 3,
          totalPercent: 1,
          charIdList: ['operator'],
        },
        {
          rarityRank: 4,
          totalPercent: 0,
          charIdList: ['guaranteed'],
        },
      ],
    }
    const gachaPoolDetail = {
      detailInfo: {
        availCharInfo,
        upCharInfo: { perCharList: [] },
      },
    }
    function publishPools(available) {
      return write('public/gacha_table.json', JSON.stringify({
        gachaPoolClient: available.map(({ gachaPoolId }) => {
          const detailInfo = structuredClone(gachaPoolDetail.detailInfo)
          if (gachaPoolId === 'LINKAGE_test') {
            detailInfo.availCharInfo.perAvailList.push({
              rarityRank: 5,
              totalPercent: 0,
              charIdList: ['featured'],
            })
            detailInfo.upCharInfo.perCharList.push({
              rarityRank: 5,
              count: 1,
              percent: 1,
              charIdList: ['featured'],
            })
          }
          if (gachaPoolId === 'missing-token') {
            detailInfo.availCharInfo.perAvailList.push({
              rarityRank: 5,
              totalPercent: 0,
              charIdList: ['featured'],
            })
          }
          if (gachaPoolId === 'unrenderable')
            detailInfo.availCharInfo.perAvailList[0].charIdList.push('missing')
          return {
            gachaPoolId,
            gachaPoolDetail: { detailInfo },
          }
        }),
      }))
    }
    await publishPools(pools)

    function startBot() {
      dev = spawn(process.execPath, [
        join(root, 'node_modules/nuxt/bin/nuxt.mjs'),
        'dev',
        '--no-fork',
        '--host',
        host,
        '--port',
        new URL(origin).port,
      ], {
        cwd: app,
        env: {
          ...process.env,
          DISCORD_TOKEN: 'test',
          DISCORD_CLIENT_ID: '100000000000000000',
          NUXT_TELEMETRY_DISABLED: '1',
          EXUBOT_HEADHUNTING_PYTHON: join(app, 'render-fixture'),
          EXUBOT_HEADHUNTING_ROOT: app,
          EXUBOT_HEADHUNTING_ASSETS: join(app, 'data/headhunting'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      stopped = once(dev, 'exit')
      for (const stream of [dev.stdout, dev.stderr])
        stream.on('data', (data) => { log = (log + data).slice(-12000) })
    }

    const api = `${origin}/api/discord/slash-command`
    async function waitForDescription(description) {
      const deadline = Date.now() + 60_000
      while (Date.now() < deadline && dev.exitCode === null) {
        const catalog = await fetch(`${api}/all`, {
          signal: AbortSignal.timeout(3000),
        }).then(r => r.json()).catch(() => null)
        if (catalog?.commands?.some(command => command.name === '寻访一次' && command.description === description))
          return
        await delay(150)
      }
      assert.fail(`Waiting for command description "${description}" failed.\n${log}`)
    }

    async function run(name, pool, locale = 'zh-CN') {
      const res = await fetch(`${api}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          locale,
          options: { 寻访卡池: pool },
        }),
        signal: AbortSignal.timeout(10_000),
      })
      return res.json()
    }

    async function pull(name, count, pool) {
      const result = await run(name, pool)
      assert.equal(result.ok, true, result.error ?? log)
      assert.match(result.response, new RegExp(`已寻访次数：${count}$`))
      assert.ok(result.notices.some(text => text.includes('interactive controls')))
      assert.ok(result.notices.some(text => text.includes('attachments')))
      return result.response
    }

    const description = '模拟单次寻访'
    startBot()
    await waitForDescription(description)
    const initialHistory = await run('寻访记录')
    assert.equal(initialHistory.ok, true, initialHistory.error ?? log)
    assert.match(initialHistory.response, /还没有寻访记录/)
    assert.match((await run('寻访记录', undefined, 'en-GB')).response, /haven’t made any pulls/)
    assert.match((await run('寻访一次', 'missing', 'en-US')).response, /Banner not found/)
    await pull('寻访一次', 1)
    await pull('寻访十次', 11)
    const history = await run('寻访记录', 'test')
    assert.equal(history.ok, true, history.error ?? log)
    assert.ok(history.notices.some(text => text.includes('attachments or embeds')))
    const report = JSON.parse(await readFile(join(app, 'history-input.json'), 'utf8'))
    assert.equal(report.player, 'Dashboard preview')
    assert.equal(report.total, 11)
    assert.equal(report.counts[4], 11)
    assert.equal((await run('寻访记录', 'test', 'en-US')).ok, true)
    const englishReport = JSON.parse(await readFile(join(app, 'history-input.json'), 'utf8'))
    assert.equal(englishReport.language, 'en')
    assert.equal(englishReport.total, 11)
    await write('fail-history-render', '1')
    const fallback = await run('寻访记录', 'test')
    assert.equal(fallback.ok, true, fallback.error ?? log)
    assert.ok(fallback.notices.some(text => text.includes('attachments or embeds')))
    const historyChoices = await fetch(`${api}/autocomplete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locale: 'zh-CN',
        command: '寻访记录',
        option: '寻访卡池',
        value: 'Poo',
      }),
    })
    assert.deepEqual(await historyChoices.json(), [
      { name: 'Pool', value: 'test' },
    ])

    const edited = before.replace(description, 'Edited pull').replace('return sendRecruitmentPack(id, pack)', `if (WidgetExecutor !== fixtureExecutor()) throw new Error('Widget alias changed identity')
      if (!pack || typeof pack === 'string') return sendRecruitmentPack(id, pack)
      const store = storage('data')
      await store.setItem('proof', 'Edited reply')
      return sendRecruitmentPack(id, { ...pack, poolName: String(await store.getItem('proof')) + '\\n' + pack.poolName })`)
    await writeFile(single, `import { GachaExecutor as WidgetExecutor } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/base'
import { useStorage as storage } from '#imports'
${edited}`)

    await waitForDescription('Edited pull')
    assert.match(await pull('寻访一次', 12), /^Edited reply\n/)
    assert.equal((await run('寻访十次', undefined, 'en-GB')).response, 'Pool — Ten pulls\nBanner pulls: 22')

    await pull('寻访一次', 1, 'Second Pool')
    await pull('寻访十次', 11)
    await pull('other', 1)
    await pull('other', 1, 'expired')
    dev.kill('SIGKILL')
    await stopped
    await publishPools(pools.filter(pool => pool.gachaPoolId !== 'expired'))
    startBot()
    await waitForDescription('Edited pull')

    const resumed = await pull('寻访一次', 12)
    assert.match(resumed, /Second Pool/)
    assert.match(resumed, /寻访一次/)
    await pull('寻访十次', 22)
    await pull('other', 2)
    await pull('寻访一次', 23, 'test')

    const db = new DatabaseSync(join(app, 'data/gacha.sqlite'))
    try {
      const progress = db.prepare('SELECT state FROM gacha_pools WHERE guild_id = \'dm\' AND user_id = ? AND pool_id = ?')
      assert.equal(JSON.parse(progress.get('other-player', 'expired').state).counter, 1)
      const saved = JSON.parse(progress.get('dashboard-preview-user', 'second').state)
      assert.equal(saved.non6StarCount, 22)
      assert.equal(saved.guarantee5Avail, 0)
      assert.deepEqual(saved.results, { operator: 21, guaranteed: 1 })

      const packs = (owner, poolId, counter, scope = 'dm') => db.prepare(`SELECT operators FROM gacha_packs
        WHERE guild_id = ? AND owner = ? AND pool_id = ? AND counter = ?`).get(scope, owner, poolId, counter)
      assert.deepEqual(JSON.parse(packs('dashboard-preview-user', 'second', 12).operators).map(op => op.id), ['guaranteed'])
      const acrossBanners = JSON.parse(packs('dashboard-preview-user', 'second', 1).operators)[0]
      assert.equal(acrossBanners.copiesBefore, 21)
      const oldPool = JSON.parse(packs('dashboard-preview-user', 'test', 11).operators)
      assert.deepEqual(oldPool.map(op => op.copiesBefore), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
      assert.ok(oldPool.every(op => op.rarity === 4 && Number.isInteger(op.seed)))

      // Concurrent deliveries of the same interaction must save one pack and charge one draw.
      await Promise.all([
        pull('retry', 1, 'test'),
        pull('retry', 1, 'test'),
      ])
      const receipt = packs('retry-player', 'test', 1)
      await pull('retry', 1)
      assert.deepEqual(packs('retry-player', 'test', 1), receipt)
      assert.equal(JSON.parse(progress.get('retry-player', 'test').state).counter, 1)
      const mismatch = await run('retry', 'second')
      assert.equal(mismatch.ok, false)
      assert.ok(!progress.get('retry-player', 'second'))

      // One player uses the same banners in two servers as well as the dashboard's DM context.
      assert.match(await pull('guild-a', 1, 'second'), /Second Pool/)
      await pull('guild-a', 2)
      assert.match(await pull('guild-b', 1), /^Pool —/)
      await pull('guild-b', 1, 'second')
      await pull('guild-b', 2)
      const a = '111111111111111111'
      const b = '222222222222222222'
      const player = 'dashboard-preview-user'
      assert.equal(JSON.parse(packs(player, 'second', 1, a).operators)[0].copiesBefore, 0)
      assert.equal(JSON.parse(packs(player, 'second', 1, b).operators)[0].copiesBefore, 1)
      assert.equal(JSON.parse(packs(player, 'second', 2, a).operators)[0].copiesBefore, 1)
      assert.equal(JSON.parse(packs(player, 'second', 2, b).operators)[0].copiesBefore, 2)
      assert.equal(JSON.parse(progress.get(player, 'second').state).counter, 22)
      assert.equal((await run('retry-other-guild', 'test')).ok, false)
      assert.equal(packs('retry-player', 'test', 1, a), undefined)

      assert.match((await run('寻访一次', 'unrenderable')).response, /未找到/)
      assert.ok(!progress.get('dashboard-preview-user', 'unrenderable'))
      assert.match((await run('other', 'missing-token')).response, /未找到/)
      await pull('other', 1, 'classic')
      assert.equal(JSON.parse(packs('other-player', 'classic', 1).operators)[0].classic, true)
      await pull('other', 1, 'LINKAGE_test')
      await pull('other', 2)
      assert.equal(JSON.parse(packs('other-player', 'LINKAGE_test', 2).operators)[0].id, 'featured')
      assert.equal(JSON.parse(packs('other-player', 'LINKAGE_test', 2).operators)[0].featured, true)
      assert.equal(db.prepare('SELECT pool_category FROM gacha_packs WHERE pool_id = ? LIMIT 1').get('classic').pool_category, '中坚寻访')
      const rowsBeforeFailure = db.prepare('SELECT count(*) AS n FROM gacha_packs').get().n
      // A failure updating the selected pool must also roll back the draw.
      db.exec(`CREATE TRIGGER fail_selection BEFORE UPDATE ON gacha_users
        BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`)
      assert.equal((await run('寻访一次', 'second')).ok, false)
      assert.equal(db.prepare('SELECT count(*) AS n FROM gacha_packs').get().n, rowsBeforeFailure)
      db.exec('DROP TRIGGER fail_selection')
      await pull('寻访一次', 24)
      assert.equal(JSON.parse(progress.get('dashboard-preview-user', 'second').state).counter, 22)

      const invalid = await run('寻访一次', 'missing')
      assert.match(invalid.response, /未找到/)
      const overlapping = await Promise.all([
        run('寻访一次'),
        run('寻访一次'),
      ])
      assert.deepEqual(overlapping.map(r => Number(r.response.match(/已寻访次数：(\d+)/)[1])).sort(), [25, 26])

      // Promote a complete data+art snapshot while this same gateway process is live.
      const catalog = join(app, 'data/catalog')
      async function activate(name, nextPools, tables = {}) {
        const generation = join(catalog, name)
        await cp(join(app, 'data/headhunting'), generation, { recursive: true })
        await mkdir(join(generation, 'excel'))
        await writeFile(join(generation, 'excel/gacha_table.json'), JSON.stringify({ gachaPoolClient: nextPools }))
        await writeFile(join(generation, 'gacha_table.json'), JSON.stringify({
          gachaPoolClient: nextPools.map(client => ({ gachaPoolId: client.gachaPoolId, gachaPoolDetail: tables[client.gachaPoolId] ?? gachaPoolDetail })),
        }))
        await symlink(name, join(catalog, 'next'))
        await rename(join(catalog, 'next'), join(catalog, 'current'))
      }
      const first = { ...pool, gachaPoolId: 'cn1', gachaPoolName: 'First CN Pool' }
      const newer = {
        ...pool,
        gachaPoolId: 'cn2',
        gachaPoolName: 'New CN Pool',
        openTime: 1,
      }
      const preload = { ...pool, gachaPoolId: 'future', openTime: beforeLaunch / 1000 + 86400 }
      await mkdir(catalog)
      await activate('first', [first])
      assert.match(await pull('other', 1, 'cn1'), /First CN Pool/)
      assert.match((await run('other', 'cn2')).response, /未找到/)
      await activate('second', [first, newer, preload])
      assert.match(await pull('other', 1, 'cn2'), /New CN Pool/)
      assert.match(await pull('other', 2), /New CN Pool/)
      assert.match((await run('other', 'future')).response, /未找到/)
      assert.match(await pull('other', 2, 'cn1'), /First CN Pool/)

      const practiceId = 'practice:jingqi-20261202'
      const practiceName = '惊奇幻想夜'
      const previousName = '惊奇幻想夜（先行模拟）'
      const eventName = '星星不愿入睡'
      const standard = {
        ...pool,
        gachaPoolId: 'standard',
        gachaPoolName: 'Regular CN Pool',
        gachaRuleType: 'NORMAL',
        openTime: 2,
      }
      const standardTable = {
        detailInfo: {
          availCharInfo: {
            perAvailList: [
              {
                rarityRank: 2,
                totalPercent: 0.4,
                charIdList: ['common'],
              },
              {
                rarityRank: 3,
                totalPercent: 0.5,
                charIdList: ['operator'],
              },
              {
                rarityRank: 4,
                totalPercent: 0.08,
                charIdList: ['guaranteed', 'char_4105_almond'],
              },
              {
                rarityRank: 5,
                totalPercent: 0.02,
                charIdList: ['featured'],
              },
            ],
          },
          upCharInfo: { perCharList: [] },
        },
      }
      await activate('standard', [first, newer, standard], { standard: standardTable })
      const choices = async (value, locale = 'zh-CN') => (await fetch(`${api}/autocomplete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locale,
          command: '寻访一次',
          option: '寻访卡池',
          value,
        }),
      })).json()
      assert.deepEqual(await choices(eventName), [])
      assert.match((await run('other', practiceId)).response, /请重新选择寻访卡池/)
      await mkdir(join(app, 'data/headhunting-practice'))
      for (const file of [
        'practice_morpheus-figure.png',
        'practice_morpheus-title.png',
        'practice_roland-figure.png',
        'practice_roland-title.png',
      ])
        await write(`data/headhunting-practice/${file}`, 'fixture')
      for (const query of [eventName, '惊奇', '莫菲丝', '罗兰', '杏仁']) {
        assert.deepEqual(await choices(query), [
          { name: practiceName, value: practiceId },
        ])
      }

      const realProgress = () => db.prepare('SELECT * FROM gacha_pools ORDER BY user_id, pool_id').all()
      const realReceipts = () => db.prepare('SELECT count(*) AS n FROM gacha_packs').get().n
      const realSelection = () => db.prepare('SELECT * FROM gacha_users ORDER BY user_id').all()
      const priorState = realProgress()
      const priorCount = realReceipts()
      const priorSelection = realSelection()
      const ten = await run('寻访十次', eventName)
      assert.equal(ten.response, `${practiceName} — 寻访十次\n已寻访次数：10`)
      assert.match(await pull('寻访一次', 11, practiceName), /惊奇幻想夜 — 寻访一次/)
      const original = await run('practice-retry', practiceId)
      assert.equal(original.response, `${practiceName} — 寻访一次\n已寻访次数：1`)
      assert.deepEqual(realProgress(), priorState)
      assert.deepEqual(realSelection(), priorSelection)
      assert.equal(realReceipts(), priorCount)
      const practiceReceipts = () => db.prepare('SELECT * FROM practice_packs ORDER BY owner, counter').all()
      // Earlier messages persist their original caption. Reopening one uses its current display name.
      db.prepare('UPDATE practice_packs SET pool_name = ? WHERE id = ?').run(previousName, 'practice-receipt')
      await pull('guild-a', 1, practiceId)
      await pull('guild-b', 1, practiceId)
      const issued = practiceReceipts()
      assert.equal(issued.length, 5)
      for (const receipt of issued.filter(row => row.guild_id !== 'dm')) {
        assert.equal(receipt.counter, 1)
        assert.equal(JSON.parse(receipt.operators)[0].copiesBefore, 0)
      }
      const copies = new Map()
      for (const receipt of issued.filter(row => row.guild_id === 'dm' && row.owner === 'dashboard-preview-user')) {
        for (const op of JSON.parse(receipt.operators)) {
          assert.equal(op.copiesBefore, copies.get(op.id) ?? 0)
          copies.set(op.id, op.copiesBefore + 1)
        }
      }
      assert.match(await pull('other', 3), /First CN Pool/)
      assert.match(await pull('guest', 1), /Regular CN Pool/)

      const officialId = 'SINGLE_80_0_1'
      const official = {
        ...pool,
        gachaPoolId: officialId,
        gachaPoolName: practiceName,
        gachaRuleType: 'SINGLE',
        openTime: 1796166000, // The CN client lists 07:00, five hours before the announced launch.
      }
      const officialTable = structuredClone(standardTable)
      officialTable.detailInfo.upCharInfo.perCharList.push({
        rarityRank: 5,
        count: 1,
        percent: 1,
        charIdList: ['featured'],
      })
      const bannerPools = [first, newer, standard, official]
      const completed = { standard: standardTable, [officialId]: officialTable }
      await activate('before-open', bannerPools, completed)
      await write('clock', String(Date.parse('2026-12-02T11:59:59+08:00')))
      assert.deepEqual(await choices(practiceName), [
        { name: practiceName, value: practiceId },
      ])
      assert.deepEqual(await choices(officialId), [])
      assert.match((await run('other', officialId)).response, /未找到/)
      assert.match(await pull('guild-a', 1), /Regular CN Pool/)

      // An opened banner with missing artwork must keep the existing selection usable.
      const incomplete = structuredClone(officialTable)
      incomplete.detailInfo.availCharInfo.perAvailList[0].charIdList.push('unrenderable')
      await activate('sync-gap', bannerPools, { ...completed, [officialId]: incomplete })
      await write('clock', String(Date.parse('2026-12-02T12:00:00+08:00')))
      assert.deepEqual(await choices(eventName), [
        { name: practiceName, value: practiceId },
      ])
      await pull('寻访十次', 21, eventName)
      const beforeHandoff = practiceReceipts()
      const regularAfterPull = realReceipts()

      // A catalog can contain the operator art before the published featured rates.
      await activate('without-rate-up', bannerPools, { ...completed, [officialId]: standardTable })
      const releasedRosterPath = join(catalog, 'without-rate-up/renderer/operators.json')
      const releasedOperators = JSON.parse(await readFile(releasedRosterPath, 'utf8'))
      releasedOperators.char_4152_morphs = { name: '莫菲丝', rarity: 6, class: 'CASTER' }
      releasedOperators.char_4240_roland = { name: '罗兰', rarity: 5, class: 'SNIPER' }
      await writeFile(releasedRosterPath, JSON.stringify(releasedOperators))
      await rename(join(app, 'data/headhunting-practice'), join(app, 'data/old-promo'))
      assert.deepEqual(await choices(eventName), [
        { name: practiceName, value: practiceId },
      ])
      await rename(join(app, 'data/old-promo'), join(app, 'data/headhunting-practice'))

      // A complete snapshot takes over both public names. Private selections cannot charge it.
      await activate('published', bannerPools, completed)
      for (const query of [eventName, practiceName]) {
        assert.deepEqual(await choices(query), [
          { name: practiceName, value: officialId },
        ])
      }
      assert.deepEqual((await choices('莫菲丝')).map(choice => choice.value), [officialId])
      assert.ok(!(await choices('')).some(choice => choice.value === practiceId))
      for (const selection of [practiceId, previousName]) {
        assert.match((await run('other', selection)).response, /请重新选择寻访卡池/)
        assert.equal((await run('practice-retry', selection)).response, original.response)
      }
      assert.equal((await run('practice-retry', eventName)).response, original.response)
      assert.equal(realReceipts(), regularAfterPull)
      await pull('寻访一次', 1, eventName)
      assert.deepEqual(await choices('night of won', 'en-US'), [
        { name: 'Night of Wonders', value: officialId },
      ])
      assert.equal((await run('寻访十次', 'Night of Wonders', 'en-US')).response, 'Night of Wonders — Ten pulls\nBanner pulls: 11')
      await pull('寻访一次', 12, officialId)
      assert.match(await pull('寻访一次', 13), /惊奇幻想夜/)
      assert.match(await pull('guild-b', 1), /惊奇幻想夜/)
      assert.equal(JSON.parse(progress.get('dashboard-preview-user', officialId).state).counter, 13)
      assert.deepEqual(practiceReceipts(), beforeHandoff)

      // The local roster expires at the event's closing time, even without a new snapshot.
      await write('clock', String(Date.parse('2026-12-16T04:00:00+08:00')))
      const otherEdition = { ...official, gachaPoolId: 'other-edition', openTime: official.openTime + 86400 }
      await activate('after-event', [first, newer, standard, otherEdition], { standard: standardTable, [otherEdition.gachaPoolId]: officialTable })
      assert.deepEqual(await choices(eventName), [])
      assert.match((await run('other', practiceId)).response, /请重新选择寻访卡池/)
      assert.equal((await run('practice-retry', practiceId)).response, original.response)

      // Exercise an ordinary persisted SINGLE banner through both production command handlers.
      const singleFeature = { ...pool, gachaRuleType: 5, gachaPoolId: 'single-feature' }
      const rosterPath = join(app, 'data/headhunting/renderer/operators.json')
      const roster = JSON.parse(await readFile(rosterPath, 'utf8'))
      await writeFile(rosterPath, JSON.stringify({
        ...roster,
        other_six: { rarity: 6 },
      }))
      const save = db.prepare('INSERT INTO gacha_pools (guild_id, user_id, pool_id, state) VALUES (\'dm\', ?, ?, ?)')
      const legacy = {
        ...saved,
        counter: 149,
        non6StarCount: 0,
        guarantee6Up6Count: 150,
        guarantee6Up6Avail: 1,
        results: { other_six: 1, operator: 148 },
      }
      for (const user of ['guest-player', 'other-player'])
        save.run(user, singleFeature.gachaPoolId, JSON.stringify(legacy))
      async function setSixChance(rate) {
        const detailInfo = {
          availCharInfo: {
            perAvailList: [
              {
                rarityRank: 5,
                totalPercent: rate,
                charIdList: ['featured', 'other_six'],
              },
              {
                rarityRank: 3,
                totalPercent: 1 - rate,
                charIdList: ['operator'],
              },
              {
                rarityRank: 4,
                totalPercent: 0,
                charIdList: ['guaranteed'],
              },
              {
                rarityRank: 2,
                totalPercent: 0,
                charIdList: ['common'],
              },
            ],
          },
          upCharInfo: {
            perCharList: [
              {
                rarityRank: 5,
                percent: 0,
                count: 1,
                charIdList: ['featured'],
              },
            ],
          },
        }
        await activate(`single-rate-${rate}`, [singleFeature], {
          'single-feature': { detailInfo },
        })
      }
      const idsAt = (owner, counter) => JSON.parse(packs(owner, singleFeature.gachaPoolId, counter).operators).map(op => op.id)
      await setSixChance(0)
      await pull('guest', 150, singleFeature.gachaPoolId)
      assert.deepEqual(idsAt('guest-player', 150), ['operator'])
      await pull('guest', 151)
      assert.deepEqual(idsAt('guest-player', 151), ['operator'])
      await setSixChance(1)
      await pull('guest', 152)
      assert.deepEqual(idsAt('guest-player', 152), ['featured'])
      await pull('guest', 153)
      assert.deepEqual(idsAt('guest-player', 153), ['other_six'])
      await pull('other', 150, singleFeature.gachaPoolId)
      assert.deepEqual(idsAt('other-player', 150), ['other_six'])
      await pull('other', 151)
      assert.deepEqual(idsAt('other-player', 151), ['featured'])

      // A receipt ending on pull 25 records its fifth operator at 20. An early featured
      // operator resets the streak, including for accounts the older executor marked spent.
      const previousTen = Array.from({ length: 10 }, (_, index) => ({
        id: index === 4
          ? 'featured'
          : 'operator',
      }))
      db.prepare('INSERT INTO gacha_packs (guild_id, id, owner, pool_id, pool_name, counter, operators) VALUES (\'dm\', ?, ?, ?, ?, ?, ?)')
        .run('old-ten', 'dashboard-preview-user', singleFeature.gachaPoolId, 'Single', 25, JSON.stringify(previousTen))
      // A featured pull at 169 in a different server must not postpone this player's guarantee.
      db.prepare('INSERT INTO gacha_packs (guild_id, id, owner, pool_id, pool_name, counter, operators) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(a, 'other-server-featured', player, singleFeature.gachaPoolId, 'Single', 169, JSON.stringify([
          { id: 'featured' },
        ]))
      save.run('dashboard-preview-user', singleFeature.gachaPoolId, JSON.stringify({
        ...legacy,
        counter: 170,
        guarantee6Up6Avail: 0,
        results: { operator: 168, featured: 1, other_six: 1 },
      }))
      await pull('寻访十次', 180, singleFeature.gachaPoolId)
      const [firstSix, ...remaining] = idsAt('dashboard-preview-user', 180)
      assert.equal(firstSix, 'featured')
      assert.equal(JSON.parse(packs(player, singleFeature.gachaPoolId, 180).operators)[0].featured, null)
      assert.equal(remaining.length, 9)
      assert.ok(remaining.every(id => id === 'other_six'))
    }
    finally {
      db.close()
    }
  }
  finally {
    if (dev && dev.exitCode === null)
      dev.kill()
    if (stopped)
      await stopped
    await rm(app, { recursive: true, force: true })
  }
})
