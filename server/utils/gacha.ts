import type { GachaPoolClientData as ClientPool } from 'prts-widgets/widgets/GachaSimulatorV2/gamedata-types'
import type { GachaDBServer, GachaPoolClientData as ServerPool } from 'prts-widgets/widgets/GachaSimulatorV2/types'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { WEEDY_ENDPOINT } from 'prts-widgets/utils/consts'
import { GachaExecutor } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/base'

let characters: Record<string, { name: string }> | undefined
export function readCharacters(): Record<string, { name: string }> {
  if (characters)
    return characters
  const data = fs.readFileSync('data/ArknightsGameResource/gamedata/excel/character_table.json', 'utf-8')
  const json = JSON.parse(data)
  characters = Object.fromEntries(
    Object.entries(json).map(([charId, char]) => [
      charId,
      { name: (char as { name: string }).name },
    ]),
  )
  return characters
}

let database: DatabaseSync | undefined

function getGachaDatabase() {
  if (database)
    return database

  const db = new DatabaseSync('data/gacha.sqlite', { timeout: 750 })
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS gacha_pools (
      user_id TEXT NOT NULL, pool_id TEXT NOT NULL, state TEXT NOT NULL CHECK (json_valid(state)),
      PRIMARY KEY (user_id, pool_id)
    );
    CREATE TABLE IF NOT EXISTS gacha_users (
      user_id TEXT PRIMARY KEY NOT NULL, last_pool_id TEXT NOT NULL
    );`)
  }
  catch (error) {
    db.close()
    throw error
  }
  database = db
  return db
}

type ServerTable = Record<string, ServerPool>
let serverTable: ServerTable | undefined
let pending: Promise<ServerTable> | undefined
let lastFetched = 0
const cacheDuration = 24 * 60 * 60 * 1000

async function loadServerTable() {
  const response = await fetch(new URL('/gacha_table.json', WEEDY_ENDPOINT), {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok)
    throw new Error(`Could not load gacha pools (HTTP ${response.status})`)

  const data: GachaDBServer = await response.json()
  serverTable = Object.fromEntries(data.gachaPoolClient.map(pool => [pool.gachaPoolId, pool]))
  lastFetched = Date.now()
  return serverTable
}

function getServerTable() {
  if (serverTable && Date.now() - lastFetched < cacheDuration)
    return Promise.resolve(serverTable)

  pending ??= loadServerTable().catch((error) => {
    if (serverTable)
      return serverTable
    throw error
  }).finally(() => {
    pending = undefined
  })
  return pending
}

let clientPools: ClientPool[] | undefined

function getClientPools() {
  if (clientPools)
    return clientPools

  const data = fs.readFileSync('data/ArknightsGameResource/gamedata/excel/gacha_table.json', 'utf-8')
  const { gachaPoolClient }: { gachaPoolClient: ClientPool[] } = JSON.parse(data)
  const nameCounts = new Map<string, number>()
  for (const { gachaPoolName: name } of gachaPoolClient)
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)

  for (const pool of gachaPoolClient) {
    if (nameCounts.get(pool.gachaPoolName)! > 1) {
      const date = new Date(pool.openTime * 1000).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      })
      pool.gachaPoolName = `${pool.gachaPoolName.replace('适合多种场合的强力干员', '标准寻访')} (${date})`
    }
  }
  clientPools = gachaPoolClient.sort((a, b) => b.openTime - a.openTime)
  return clientPools
}

function drawFromPool(db: DatabaseSync, tables: ServerTable, userId: string, poolId: string | undefined, count: 1 | 10) {
  const id = poolId ?? db.prepare('SELECT last_pool_id FROM gacha_users WHERE user_id = ?').get(userId)?.last_pool_id
  const pools = getClientPools()
  let clientPool = pools.find(pool => pool.gachaPoolId === id)
  if (poolId === undefined && (!clientPool || !tables[clientPool.gachaPoolId]))
    clientPool = pools.find(pool => tables[pool.gachaPoolId])
  if (!clientPool || !tables[clientPool.gachaPoolId])
    return

  const executor = new GachaExecutor(tables[clientPool.gachaPoolId], clientPool)
  const saved = db.prepare('SELECT state FROM gacha_pools WHERE user_id = ? AND pool_id = ?').get(userId, clientPool.gachaPoolId)
  if (saved) {
    executor.state = JSON.parse(saved.state as string)
    // JSON represents the simulator's unlimited pull cap as null.
    executor.state.gachaTimes ??= Number.POSITIVE_INFINITY
  }

  const pulls = []
  for (let i = 0; i < count; i++) {
    const pull = executor.doGachaOnce()
    if (!pull)
      break
    pulls.push(pull)
  }
  const formatted = pulls.length
    ? formatGachaPull(pulls)
    : undefined
  db.prepare(`INSERT INTO gacha_pools (user_id, pool_id, state) VALUES (?, ?, ?)
    ON CONFLICT (user_id, pool_id) DO UPDATE SET state = excluded.state`)
    .run(userId, clientPool.gachaPoolId, JSON.stringify(executor.state))
  db.prepare(`INSERT INTO gacha_users (user_id, last_pool_id) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET last_pool_id = excluded.last_pool_id`)
    .run(userId, clientPool.gachaPoolId)
  return { executor, poolName: clientPool.gachaPoolName, formatted }
}

export async function pullGacha(userId: string, poolId: string | undefined, count: 1 | 10) {
  const tables = await getServerTable()
  const db = getGachaDatabase()
  // Lock before reading the last pool or counters, including across bot processes.
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = drawFromPool(db, tables, userId, poolId, count)
    db.exec('COMMIT')
    return result
  }
  catch (error) {
    if (db.isTransaction)
      db.exec('ROLLBACK')
    throw error
  }
}

export async function searchGachaPool(query: string) {
  // Autocomplete cannot defer its response while the remote pool metadata loads.
  const loading = getServerTable().catch(() => undefined)
  if (query && !serverTable) {
    await Promise.race([
      loading,
      delay(750, undefined, { ref: false }),
    ])
  }

  const choices: { name: string, value: string }[] = []
  for (const { gachaPoolId: id, gachaPoolName: name } of getClientPools()) {
    if (serverTable && !serverTable[id])
      continue

    let label = name
    if (!label.includes(query)) {
      label = `${name}（${id}）`
      if (!label.includes(query)) {
        const featured = serverTable?.[id]?.gachaPoolDetail.detailInfo.upCharInfo?.perCharList
        if (!featured)
          continue
        const names = featured.flatMap(({ charIdList }) => charIdList.map(id => readCharacters()[id]?.name ?? id))
        label = `${name}（${names.join('，')}）`
        if (!label.includes(query))
          continue
      }
    }

    choices.push({ name: label, value: id })
    if (choices.length === 25)
      break
  }
  return choices
}

const starVariants = [
  '☆',
  '☆☆',
  '☆☆☆',
  '★★★★',
  '⭐⭐⭐⭐⭐',
  '🌟🌟🌟🌟🌟🌟',
]

function decorateCharName(name: string, rarity: number) {
  return rarity >= 4
    ? `**${name}**`
    : name
}

function formatGachaPull(pulls: NonNullable<ReturnType<GachaExecutor['doGachaOnce']>>[]) {
  const chars = readCharacters()
  const rows = pulls
    .map(({ charId, rarity }) => ({ name: chars[charId]?.name ?? charId, rarity }))
  const maxLength = Math.max(...rows.map(({ name }) => name.length))
  return rows
    .map(({ name, rarity }) => `${decorateCharName(name, rarity)}${'　'.repeat(maxLength - name.length + 1)}${starVariants[rarity]}`)
    .join('\n')
}
