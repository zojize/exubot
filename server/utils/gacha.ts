import type { GachaPoolClientData as ClientPool } from 'prts-widgets/widgets/GachaSimulatorV2/gamedata-types'
import type { GachaDBServer, GachaPoolClientData as ServerPool } from 'prts-widgets/widgets/GachaSimulatorV2/types'
import type { HeadhuntingOperator } from '../../shared/headhunting/media'
import type { SingleFeatureState } from '../../shared/headhunting/single-feature-draw'
import { randomInt } from 'node:crypto'
import fs from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { WEEDY_ENDPOINT } from 'prts-widgets/utils/consts'
import { GachaExecutor } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/base'
import { GachaRuleType } from 'prts-widgets/widgets/GachaSimulatorV2/gamedata-types'
import { currentCatalogDirectory, headhuntingAssets, practiceMediaReady } from '../../shared/headhunting/media'
import { buildPracticePool, isEventPoolName, officialEventPool, practiceEventName, practicePoolId, practicePoolName, practiceSearchTerms, previousPracticeName } from '../../shared/headhunting/practice'
import { drawSingleFeatureOperator, restoreSingleFeatureGuarantee, supportsSingleFeaturePool } from '../../shared/headhunting/single-feature-draw'

type CharacterNames = Record<string, { name: string }>
const bundledExcel = 'data/ArknightsGameResource/gamedata/excel'
let bundledCharacters: CharacterNames | undefined

export function readCharacters(): CharacterNames {
  const catalog = activeCatalog()
  if (catalog)
    return catalog.characters
  return bundledCharacters ??= JSON.parse(fs.readFileSync(join(bundledExcel, 'character_table.json'), 'utf8'))
}

let database: DatabaseSync | undefined

function getGachaDatabase() {
  if (database)
    return database

  const db = new DatabaseSync('data/gacha.sqlite', { timeout: 750 })
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS gacha_users (
      user_id TEXT PRIMARY KEY NOT NULL, last_pool_id TEXT NOT NULL
    );`)
    for (const prefix of ['gacha', 'practice']) {
      db.exec(`CREATE TABLE IF NOT EXISTS ${prefix}_pools (
        user_id TEXT NOT NULL, pool_id TEXT NOT NULL, state TEXT NOT NULL CHECK (json_valid(state)),
        PRIMARY KEY (user_id, pool_id)
      );
      CREATE TABLE IF NOT EXISTS ${prefix}_packs (
        id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, pool_id TEXT NOT NULL, pool_name TEXT NOT NULL,
        counter INTEGER NOT NULL, operators TEXT NOT NULL CHECK (json_valid(operators))
      );`)
    }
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
let checkedSnapshot = false
let refreshAfter = 0
const cacheDuration = 24 * 60 * 60 * 1000

interface Catalog {
  clients: ClientPool[]
  tables: ServerTable
}
let managed: (Catalog & { directory: string, characters: CharacterNames }) | undefined
let bundledClients: ClientPool[] | undefined

function activeCatalog() {
  const directory = currentCatalogDirectory()
  if (!directory)
    return
  if (managed?.directory !== directory) {
    const clients = readClientPools(join(directory, 'excel'))
    const snapshot = JSON.parse(fs.readFileSync(join(directory, 'gacha_table.json'), 'utf8'))
    const tables = supportedTables(snapshot, clients, directory)
    const characters: CharacterNames = JSON.parse(fs.readFileSync(join(directory, 'renderer/operators.json'), 'utf8'))
    managed = {
      directory,
      clients,
      tables,
      characters,
    }
  }
  return managed
}

function legacyClients() {
  return bundledClients ??= readClientPools(bundledExcel)
}

function supportedTables(data: GachaDBServer, clientPools: ClientPool[], assets: string) {
  const roster = JSON.parse(fs.readFileSync(join(assets, 'renderer/operators.json'), 'utf8')) as Record<string, { rarity: number }>
  const path = join(assets, 'renderer/assets/award/kernel')
  const tokens = new Set(fs.existsSync(path)
    ? fs.readdirSync(path)
    : [])
  const clients = new Map(clientPools.map(pool => [pool.gachaPoolId, pool]))
  const pools = data.gachaPoolClient.filter((pool) => {
    const client = clients.get(pool.gachaPoolId)
    if (!client)
      return false
    if (client.gachaRuleType === GachaRuleType.SINGLE && !supportsSingleFeaturePool(pool))
      return false
    const classic = isClassicPool(client)
    if (classic && !tokens.has('certificate.png'))
      return false
    const canRender = (id: string) => !!roster[id] && (!classic || tokens.has(`${id}.png`))
    const detail = pool.gachaPoolDetail.detailInfo
    const available = detail.availCharInfo?.perAvailList
    if (!available?.length)
      return false
    const groups = [
      ...available,
      ...detail.upCharInfo?.perCharList ?? [],
    ]
    return groups.every(group => group.charIdList.every(id => canRender(id) && roster[id]!.rarity === group.rarityRank + 1))
      && (detail.weightUpCharInfoList ?? []).every(char => canRender(char.charId) && roster[char.charId]!.rarity === Number(char.rarityRank) + 1)
      && (detail.limitedChar ?? []).every(canRender)
  })
  return Object.fromEntries(pools.map(pool => [pool.gachaPoolId, pool])) as ServerTable
}

async function refreshServerTable() {
  const response = await fetch(new URL('/gacha_table.json', WEEDY_ENDPOINT), {
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok)
    throw new Error(`Could not load gacha pools (HTTP ${response.status})`)
  const updated = supportedTables(await response.json(), legacyClients(), headhuntingAssets())
  serverTable = updated
  refreshAfter = Date.now() + cacheDuration
  return updated
}

async function getServerTable() {
  if (!checkedSnapshot) {
    const snapshot = join(headhuntingAssets(), 'gacha_table.json')
    if (fs.existsSync(snapshot))
      serverTable = supportedTables(JSON.parse(fs.readFileSync(snapshot, 'utf8')), legacyClients(), headhuntingAssets())
    checkedSnapshot = true
  }
  if (serverTable && Date.now() < refreshAfter)
    return serverTable

  // Serve the verified bundle during a cold start, and the last good table during refreshes.
  pending ??= refreshServerTable().catch((error) => {
    if (!serverTable)
      throw error
    refreshAfter = Date.now() + 5 * 60_000
    return serverTable
  }).finally(() => {
    pending = undefined
  })
  return serverTable ?? pending
}

// The client game table serializes its rule enum as an integer.
const numericRules = [
  GachaRuleType.NORMAL,
  GachaRuleType.LIMITED,
  GachaRuleType.LINKAGE,
  GachaRuleType.ATTAIN,
  GachaRuleType.CLASSIC,
  GachaRuleType.SINGLE,
  GachaRuleType.FESCLASSIC,
  GachaRuleType.CLASSIC_ATTAIN,
  GachaRuleType.SPECIAL,
  GachaRuleType.DOUBLE,
  GachaRuleType.CLASSIC_DOUBLE,
]

function isClassicPool(pool: ClientPool) {
  return [
    GachaRuleType.CLASSIC,
    GachaRuleType.FESCLASSIC,
    GachaRuleType.CLASSIC_ATTAIN,
    GachaRuleType.CLASSIC_DOUBLE,
  ].includes(pool.gachaRuleType)
}

function readClientPools(excel: string) {
  const data = fs.readFileSync(join(excel, 'gacha_table.json'), 'utf8')
  const { gachaPoolClient }: { gachaPoolClient: ClientPool[] } = JSON.parse(data)
  const nameCounts = new Map<string, number>()
  for (const pool of gachaPoolClient) {
    if (typeof pool.gachaRuleType === 'number')
      pool.gachaRuleType = numericRules[pool.gachaRuleType]!
    if (pool.gachaPoolName === '适合多种场合的强力干员') {
      if (pool.gachaRuleType === GachaRuleType.FESCLASSIC) {
        pool.gachaPoolName = '中坚甄选'
      }
      else {
        pool.gachaPoolName = isClassicPool(pool)
          ? '中坚寻访'
          : '标准寻访'
      }
    }
    nameCounts.set(pool.gachaPoolName, (nameCounts.get(pool.gachaPoolName) ?? 0) + 1)
  }
  const datedNames = new Map<string, number>()
  for (const pool of gachaPoolClient) {
    if (nameCounts.get(pool.gachaPoolName)! > 1) {
      const date = new Date(pool.openTime * 1000).toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'Asia/Shanghai',
      })
      pool.gachaPoolName = `${pool.gachaPoolName} (${date})`
    }
    datedNames.set(pool.gachaPoolName, (datedNames.get(pool.gachaPoolName) ?? 0) + 1)
  }
  for (const pool of gachaPoolClient) {
    if (datedNames.get(pool.gachaPoolName)! > 1)
      pool.gachaPoolName += `（${pool.gachaPoolId}）`
  }
  return gachaPoolClient.sort((a, b) => b.openTime - a.openTime)
}

interface GachaPack {
  owner: string
  poolId: string
  poolName: string
  counter: number
  operators: HeadhuntingOperator[]
}

export function findGachaPack(id: string): GachaPack | undefined {
  const row = getGachaDatabase().prepare(`SELECT owner, pool_id AS poolId, pool_name AS poolName, counter, operators
    FROM gacha_packs WHERE id = ?
    UNION ALL SELECT owner, pool_id, pool_name, counter, operators
    FROM practice_packs WHERE id = ?`).get(id, id) as unknown as Omit<GachaPack, 'operators'> & { operators: string } | undefined
  if (row) {
    return {
      ...row,
      poolName: row.poolId === practicePoolId
        ? practicePoolName
        : row.poolName,
      operators: JSON.parse(row.operators),
    }
  }
}

function repeatPack(id: string, owner: string, poolId: string | undefined, count: number) {
  const pack = findGachaPack(id)
  if (!pack)
    return
  const sameSelection = poolId === undefined || pack.poolId === poolId || pack.poolName === poolId
    || (pack.poolId === practicePoolId && poolId === previousPracticeName)
    || ((poolId === practiceEventName || poolId === practicePoolName) && isEventPoolName(pack.poolName))
  if (pack.owner !== owner || pack.operators.length !== count || !sameSelection)
    throw new Error('寻访记录不匹配')
  return pack
}

function availablePractice(catalog: Catalog, now: number) {
  return practiceMediaReady()
    ? buildPracticePool(catalog, now)
    : undefined
}

function selectPool(db: DatabaseSync, catalog: Catalog, userId: string, requested?: string) {
  const tables = catalog.tables
  const now = Date.now() / 1000
  if (requested === practicePoolId || requested === previousPracticeName)
    return availablePractice(catalog, now) ?? 'banner-unavailable'
  if (requested === practicePoolName || requested === practiceEventName) {
    const official = officialEventPool(catalog, now)
    if (official)
      return { client: official, table: tables[official.gachaPoolId]! }
    return availablePractice(catalog, now) ?? 'banner-unavailable'
  }

  const pools = catalog.clients.filter(pool => pool.openTime <= now)
  let client: ClientPool | undefined
  if (requested !== undefined) {
    const byId = pools.find(pool => pool.gachaPoolId === requested)
    if (byId) {
      client = byId
    }
    else {
      const byName = pools.filter(pool => pool.gachaPoolName === requested && tables[pool.gachaPoolId])
      if (byName.length === 1)
        client = byName[0]
    }
  }
  else {
    const last = db.prepare('SELECT last_pool_id FROM gacha_users WHERE user_id = ?').get(userId)?.last_pool_id
    client = pools.find(pool => pool.gachaPoolId === last && tables[pool.gachaPoolId])
      ?? pools.find(pool => tables[pool.gachaPoolId])
  }
  const table = client && tables[client.gachaPoolId]
  if (client && table)
    return { client, table }
}

function restoreState(executor: GachaExecutor, serialized: string) {
  executor.state = JSON.parse(serialized)
  const state = executor.state
  state.gachaTimes ??= Number.POSITIVE_INFINITY
  // Older numeric rule IDs left these thresholds at zero even for a rate-up banner.
  const { config } = executor
  if (executor.gachaRuleType === GachaRuleType.SINGLE || state.guarantee6Up6Count !== 0 || !config.guarantee6Up6Count)
    return
  const featured = executor.upCharInfo?.perCharList.find(group => group.rarityRank === 5)?.charIdList ?? []
  const owned = featured.filter(id => state.results[id] > 0).length
  state.guarantee6Up6Avail = Math.max(0, config.guarantee6Up6Avail - owned)
  state.guarantee6DoubleUp6Count = config.guarantee6DoubleUp6Count
  if (config.guarantee6DoubleUp6Count) {
    state.guarantee6Up6Count = owned && state.counter >= config.guarantee6Up6Count
      ? config.guarantee6DoubleUp6Count
      : config.guarantee6Up6Count
  }
  else {
    state.guarantee6Up6Count = Math.max(config.guarantee6Up6Count, state.counter + 1)
  }
}

function drawFromPool(db: DatabaseSync, catalog: Catalog, userId: string, poolId: string | undefined, count: 1 | 10, id: string) {
  const selected = selectPool(db, catalog, userId, poolId)
  if (!selected || typeof selected === 'string')
    return selected
  const { client: pool, table } = selected
  const practice = pool.gachaPoolId === practicePoolId
  const prefix = practice ? 'practice' : 'gacha'
  const executor = new GachaExecutor(table, pool)
  const saved = db.prepare(`SELECT state FROM ${prefix}_pools WHERE user_id = ? AND pool_id = ?`).get(userId, pool.gachaPoolId)
  if (saved)
    restoreState(executor, saved.state as string)

  const single = pool.gachaRuleType === GachaRuleType.SINGLE
  const state: SingleFeatureState = executor.state
  if (saved && single && !practice && !state.nextSixStarRule) {
    const featured = executor.upCharInfo.perCharList.find(group => group.rarityRank === 5)!.charIdList[0]!
    const copies = state.results[featured] ?? 0
    const pulls = copies
      ? db.prepare(`SELECT counter - json_array_length(operators) + op.key + 1 AS draw
      FROM gacha_packs, json_each(operators) AS op
      WHERE owner = ? AND pool_id = ? AND json_extract(op.value, '$.id') = ? ORDER BY draw`)
          .all(userId, pool.gachaPoolId, featured)
          .map(row => Number(row.draw))
      : []
    restoreSingleFeatureGuarantee(state, copies, pulls)
  }

  // Pity is per banner. Ownership for the reveal includes pulls on all other banners.
  const elsewhere = db.prepare(`SELECT item.key AS id, SUM(item.value) AS copies
    FROM ${prefix}_pools AS p, json_each(p.state, '$.results') AS item
    WHERE p.user_id = ? AND p.pool_id != ? GROUP BY item.key`).all(userId, pool.gachaPoolId)
  const otherCopies = new Map(elsewhere.map(row => [row.id as string, row.copies as number]))
  const pack: GachaPack = {
    owner: userId,
    poolId: pool.gachaPoolId,
    poolName: pool.gachaPoolName,
    counter: executor.state.counter,
    operators: [],
  }
  for (let i = 0; i < count; i++) {
    const pull = single
      ? drawSingleFeatureOperator(state, table)
      : executor.doGachaOnce()
    if (!pull)
      return { ...pack, operators: [] }
    pack.operators.push({
      id: pull.charId,
      rarity: pull.rarity + 1,
      copiesBefore: (otherCopies.get(pull.charId) ?? 0) + executor.state.results[pull.charId]! - 1,
      seed: randomInt(2 ** 32),
      ...(isClassicPool(pool)
        ? { classic: true }
        : {}),
    })
  }

  pack.counter = executor.state.counter
  db.prepare(`INSERT INTO ${prefix}_packs (id, owner, pool_id, pool_name, counter, operators) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(id, userId, pack.poolId, pack.poolName, pack.counter, JSON.stringify(pack.operators))
  db.prepare(`INSERT INTO ${prefix}_pools (user_id, pool_id, state) VALUES (?, ?, ?)
    ON CONFLICT (user_id, pool_id) DO UPDATE SET state = excluded.state`)
    .run(userId, pack.poolId, JSON.stringify(executor.state))
  if (!practice) {
    db.prepare(`INSERT INTO gacha_users (user_id, last_pool_id) VALUES (?, ?)
      ON CONFLICT (user_id) DO UPDATE SET last_pool_id = excluded.last_pool_id`)
      .run(userId, pack.poolId)
  }
  return pack
}

export async function pullGacha(userId: string, poolId: string | undefined, count: 1 | 10, id: string) {
  const previous = repeatPack(id, userId, poolId, count)
  if (previous)
    return previous
  const catalog = activeCatalog() ?? {
    clients: legacyClients(),
    tables: await getServerTable(),
  }
  const db = getGachaDatabase()
  // Another invocation may have committed this interaction while its pool was loading.
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = repeatPack(id, userId, poolId, count) ?? drawFromPool(db, catalog, userId, poolId, count, id)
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
  const catalog = activeCatalog()
  if (!catalog) {
    // An unmanaged installation may still be waiting for its first pool download.
    const loading = getServerTable().catch(() => undefined)
    if (!serverTable) {
      await Promise.race([
        loading,
        delay(750, undefined, { ref: false }),
      ])
    }
  }
  const tables = catalog?.tables ?? serverTable
  const choices: { name: string, value: string }[] = []
  const now = Date.now() / 1000
  const clients = catalog?.clients ?? legacyClients()
  if (tables && practiceSearchTerms.some(term => term.includes(query))
    && availablePractice({ clients, tables }, now)) {
    choices.push({ name: practicePoolName, value: practicePoolId })
  }
  const event = query && practiceEventName.includes(query) && tables
    ? officialEventPool({ clients, tables }, now)
    : undefined
  for (const { gachaPoolId: id, gachaPoolName: name, openTime } of clients) {
    if (openTime > now || !tables?.[id])
      continue

    let label = name
    if (!label.includes(query) && id !== event?.gachaPoolId) {
      label = `${name}（${id}）`
      if (!label.includes(query)) {
        const featured = tables[id]?.gachaPoolDetail.detailInfo.upCharInfo?.perCharList
        if (!featured)
          continue
        const characters = catalog?.characters ?? readCharacters()
        const names = featured.flatMap(({ charIdList }) => charIdList.map(id => characters[id]?.name ?? id))
        label = `${name}（${names.join('，')}）`
        if (!label.includes(query))
          continue
      }
    }

    choices.push({
      name: label.length > 100
        ? `${label.slice(0, 99)}…`
        : label,
      value: id,
    })
    if (choices.length === 25)
      break
  }
  return choices
}
