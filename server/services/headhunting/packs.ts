import type { HeadhuntingOperator } from '../../../shared/headhunting/media'
import { randomInt } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { GachaExecutor } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/base'
import pool from '../../../shared/headhunting/pool.json'

// Historical banner metadata contains nulls in descriptive fields that the simulator never reads.
const banner = pool as unknown as {
  server: ConstructorParameters<typeof GachaExecutor>[0]
  client: NonNullable<ConstructorParameters<typeof GachaExecutor>[1]>
}
export const animationBanner = banner.client.gachaPoolName

interface PackRow {
  owner: string
  operators: string
}

let database: DatabaseSync | undefined
function getDatabase() {
  if (!database) {
    const db = new DatabaseSync('data/headhunting.sqlite', { timeout: 750 })
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS animation_users (
        owner TEXT PRIMARY KEY, state TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS animation_packs (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, operators TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS animation_pending_edits (
        message_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, button_id TEXT NOT NULL
      );`)
    }
    catch (error) {
      db.close()
      throw error
    }
    database = db
  }
  return database
}

export const activePackEdits = new Map<string, Promise<void>>()

export function lockPackEdit(messageId: string) {
  const done = Promise.withResolvers<void>()
  activePackEdits.set(messageId, done.promise)
  return () => {
    if (activePackEdits.get(messageId) === done.promise)
      activePackEdits.delete(messageId)
    done.resolve()
  }
}

interface PendingPackEdit {
  channelId: string
  messageId: string
  buttonId: string
}

export function recordPackEdit(channelId: string, messageId: string, buttonId: string) {
  getDatabase().prepare(`INSERT INTO animation_pending_edits (message_id, channel_id, button_id)
    VALUES (?, ?, ?) ON CONFLICT(message_id) DO UPDATE
    SET channel_id = excluded.channel_id, button_id = excluded.button_id`).run(messageId, channelId, buttonId)
}

export function readPackEdits(): PendingPackEdit[] {
  return getDatabase().prepare(`SELECT channel_id AS channelId, message_id AS messageId, button_id AS buttonId
    FROM animation_pending_edits`).all() as unknown as PendingPackEdit[]
}

export function isPendingPackEdit(messageId: string, buttonId: string) {
  return !!getDatabase().prepare('SELECT 1 FROM animation_pending_edits WHERE message_id = ? AND button_id = ?').get(messageId, buttonId)
}

export function clearPackEdit(messageId: string, buttonId: string) {
  getDatabase().prepare('DELETE FROM animation_pending_edits WHERE message_id = ? AND button_id = ?').run(messageId, buttonId)
}

export function findPack(id: string) {
  const row = getDatabase().prepare('SELECT owner, operators FROM animation_packs WHERE id = ?').get(id) as unknown as PackRow | undefined
  if (row) {
    return {
      owner: row.owner,
      operators: JSON.parse(row.operators) as HeadhuntingOperator[],
    }
  }
}

export function drawPack(id: string, owner: string, count: 1 | 10) {
  const db = getDatabase()
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = findPack(id)
    if (existing) {
      if (existing.owner !== owner || existing.operators.length !== count)
        throw new Error('寻访记录不匹配')
      db.exec('COMMIT')
      return existing.operators
    }
    const executor = new GachaExecutor(banner.server, banner.client)
    const previous = db.prepare('SELECT state FROM animation_users WHERE owner = ?').get(owner)
    if (previous) {
      executor.state = JSON.parse(previous.state as string)
      executor.state.gachaTimes = Number.POSITIVE_INFINITY
    }
    const operators = Array.from({ length: count }, (): HeadhuntingOperator => {
      const drawn = executor.doGachaOnce()
      if (!drawn)
        throw new Error('寻访包未生成')
      return {
        id: drawn.charId,
        rarity: drawn.rarity + 1,
        copiesBefore: executor.state.results[drawn.charId]! - 1,
        seed: randomInt(2 ** 32),
      }
    })
    db.prepare('INSERT INTO animation_packs (id, owner, operators) VALUES (?, ?, ?)').run(id, owner, JSON.stringify(operators))
    db.prepare('INSERT INTO animation_users (owner, state) VALUES (?, ?) ON CONFLICT (owner) DO UPDATE SET state = excluded.state')
      .run(owner, JSON.stringify(executor.state))
    db.exec('COMMIT')
    return operators
  }
  catch (error) {
    if (db.isTransaction)
      db.exec('ROLLBACK')
    throw error
  }
}
