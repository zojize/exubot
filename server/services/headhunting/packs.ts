import type { HeadhuntingOperator } from '../../../shared/headhunting/media'
import { DatabaseSync } from 'node:sqlite'
import { findGachaPack } from '../../utils/gacha'
import { LEGACY_GACHA_SCOPE } from '../../utils/gacha-database'

interface PackRow {
  owner: string
  operators: string
}

let database: DatabaseSync | undefined
function getDatabase() {
  if (!database) {
    const db = new DatabaseSync('data/headhunting.sqlite', { timeout: 750 })
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS animation_packs (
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
  const pack = findGachaPack(id)
  if (pack)
    return pack

  // Buttons on existing test-command messages still refer to the historical banner.
  const row = getDatabase().prepare('SELECT owner, operators FROM animation_packs WHERE id = ?').get(id) as unknown as PackRow | undefined
  if (row) {
    return {
      guildId: LEGACY_GACHA_SCOPE,
      owner: row.owner,
      poolName: '燃钢之心 暴躁铁皮',
      counter: undefined,
      operators: JSON.parse(row.operators) as HeadhuntingOperator[],
    }
  }
}
