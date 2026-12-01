import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'

export const LEGACY_GACHA_SCOPE = 'legacy'

export function gachaScope(guildId: string | null | undefined) {
  return guildId ?? 'dm'
}

export function initializeGachaDatabase(db: DatabaseSync, legacyGuildId?: string) {
  if (legacyGuildId && !/^\d{17,20}$/.test(legacyGuildId))
    throw new Error('EXUBOT_LEGACY_GUILD_ID must be a Discord server ID')

  function createScopedTable(table: string, columns: string, definition: string) {
    const existing = db.prepare(`PRAGMA table_info(${table})`).all()
    if (existing.some(column => column.name === 'guild_id'))
      return
    if (existing.length)
      db.exec(`ALTER TABLE ${table} RENAME TO ${table}_unscoped`)
    db.exec(`CREATE TABLE ${table} (guild_id TEXT NOT NULL, ${definition})`)
    if (existing.length) {
      db.prepare(`INSERT INTO ${table} (guild_id, ${columns}) SELECT ?, ${columns} FROM ${table}_unscoped`)
        .run(legacyGuildId || LEGACY_GACHA_SCOPE)
      db.exec(`DROP TABLE ${table}_unscoped`)
    }
  }

  db.exec('BEGIN IMMEDIATE')
  try {
    createScopedTable('gacha_users', 'user_id, last_pool_id', `
      user_id TEXT NOT NULL, last_pool_id TEXT NOT NULL, PRIMARY KEY (guild_id, user_id)`)
    for (const prefix of ['gacha', 'practice']) {
      createScopedTable(`${prefix}_pools`, 'user_id, pool_id, state', `
        user_id TEXT NOT NULL, pool_id TEXT NOT NULL, state TEXT NOT NULL CHECK (json_valid(state)),
        PRIMARY KEY (guild_id, user_id, pool_id)`)
      createScopedTable(`${prefix}_packs`, 'id, owner, pool_id, pool_name, counter, operators', `
        id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, pool_id TEXT NOT NULL, pool_name TEXT NOT NULL,
        counter INTEGER NOT NULL, operators TEXT NOT NULL CHECK (json_valid(operators))`)
      if (!db.prepare(`PRAGMA table_info(${prefix}_packs)`).all().some(column => column.name === 'pool_category'))
        db.exec(`ALTER TABLE ${prefix}_packs ADD COLUMN pool_category TEXT`)
      db.exec(`CREATE INDEX IF NOT EXISTS ${prefix}_packs_history ON ${prefix}_packs (guild_id, owner, pool_id, counter)`)
    }
    db.exec('COMMIT')
  }
  catch (error) {
    if (db.isTransaction)
      db.exec('ROLLBACK')
    throw error
  }
}

let database: DatabaseSync | undefined

export function getGachaDatabase() {
  if (database)
    return database
  const db = new DatabaseSync('data/gacha.sqlite', { timeout: 750 })
  try {
    initializeGachaDatabase(db, process.env.EXUBOT_LEGACY_GUILD_ID)
  }
  catch (error) {
    db.close()
    throw error
  }
  database = db
  return db
}
