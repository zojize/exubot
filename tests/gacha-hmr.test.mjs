import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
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
      'public',
      excel,
    ])
      await mkdir(join(app, path), { recursive: true })
    for (const path of ['discord/commands/1pull.ts', 'discord/commands/10pull.ts', 'server/utils/gacha.ts'])
      await copyFile(join(root, path), join(app, path))
    const modules = join(app, 'node_modules')
    await mkdir(modules)
    for (const name of await readdir(join(root, 'node_modules'))) {
      if (!name.startsWith('.'))
        await symlink(join(root, 'node_modules', name), join(modules, name), 'dir')
    }

    const write = (path, data) => writeFile(join(app, path), data)
    const single = join(app, 'discord/commands/1pull.ts')
    const before = await readFile(single, 'utf8')
    await write('discord/commands/other.ts', before.replace('寻访一次', 'other').replace('useInteraction()!.user.id', '"other-player"'))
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
        gachaPoolClient: available.map(({ gachaPoolId }) => ({ gachaPoolId, gachaPoolDetail })),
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

    async function run(name, pool) {
      const res = await fetch(`${api}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          options: { 寻访卡池: pool },
        }),
        signal: AbortSignal.timeout(10_000),
      })
      return res.json()
    }

    async function pull(name, count, pool) {
      const result = await run(name, pool)
      assert.equal(result.ok, true, result.error ?? log)
      assert.match(result.response, new RegExp(`已寻访次数：${count}\\n`))
      assert.match(result.response, /Operator/)
      return result.response
    }

    const description = '模拟单次寻访'
    startBot()
    await waitForDescription(description)
    await pull('寻访一次', 1)
    await pull('寻访十次', 11)

    const edited = before.replace(description, 'Edited pull').replace('return `本次寻访', `if (!(pull.executor instanceof WidgetExecutor)) throw new Error('Widget alias changed identity')
      if (pull.executor.state.gachaTimes !== Infinity) throw new Error('Unlimited pull cap was lost')
      const store = storage('data')
      await store.setItem('proof', 'Edited reply')
      return \`\${await store.getItem('proof')}\\n本次寻访`)
    await writeFile(single, `import { GachaExecutor as WidgetExecutor } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/base'
import { useStorage as storage } from '#imports'
${edited}`)

    await waitForDescription('Edited pull')
    assert.match(await pull('寻访一次', 12), /^Edited reply\n/)
    await pull('寻访十次', 22)

    await pull('寻访一次', 1, 'second')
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
    assert.match(resumed, /Guaranteed Operator/)
    await pull('寻访十次', 22)
    await pull('other', 2)
    await pull('寻访一次', 23, 'test')

    const db = new DatabaseSync(join(app, 'data/gacha.sqlite'))
    try {
      const progress = db.prepare('SELECT state FROM gacha_pools WHERE user_id = ? AND pool_id = ?')
      assert.equal(JSON.parse(progress.get('other-player', 'expired').state).counter, 1)
      const saved = JSON.parse(progress.get('dashboard-preview-user', 'second').state)
      assert.equal(saved.non6StarCount, 22)
      assert.equal(saved.guarantee5Avail, 0)
      assert.deepEqual(saved.results, { operator: 21, guaranteed: 1 })

      // A failure updating the selected pool must also roll back the draw.
      db.exec(`CREATE TRIGGER fail_selection BEFORE UPDATE ON gacha_users
        BEGIN SELECT RAISE(ABORT, 'injected write failure'); END;`)
      assert.equal((await run('寻访一次', 'second')).ok, false)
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
