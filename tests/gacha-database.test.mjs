import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test as nodeTest } from 'node:test'
import { gachaScope, initializeGachaDatabase, LEGACY_GACHA_SCOPE } from '../server/utils/gacha-database.ts'

const guild = '111111111111111111'
const state = JSON.stringify({
  counter: 310,
  non6StarCount: 33,
  results: { six: 4 },
})
const operators = JSON.stringify([
  {
    id: 'six',
    rarity: 6,
    seed: 123,
    copiesBefore: 3,
  },
])

function openLegacyDatabase(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(`CREATE TABLE gacha_users (user_id TEXT PRIMARY KEY, last_pool_id TEXT NOT NULL);
    INSERT INTO gacha_users VALUES ('player', 'summer')`)
  for (const prefix of ['gacha', 'practice']) {
    db.exec(`CREATE TABLE ${prefix}_pools (user_id TEXT, pool_id TEXT, state TEXT, PRIMARY KEY (user_id, pool_id));
      CREATE TABLE ${prefix}_packs (id TEXT PRIMARY KEY, owner TEXT, pool_id TEXT, pool_name TEXT, counter INTEGER, operators TEXT)`)
    db.prepare(`INSERT INTO ${prefix}_pools VALUES ('player', 'summer', ?)`).run(state)
    db.prepare(`INSERT INTO ${prefix}_packs VALUES (?, 'player', 'summer', 'Summer', 310, ?)`).run(prefix, operators)
  }
  return db
}

for (const [name, destination] of [
  ['assigned to one server', guild],
  ['left unassigned', undefined],
]) {
  nodeTest(`legacy history is preserved when ${name}`, (t) => {
    const db = openLegacyDatabase(t)
    initializeGachaDatabase(db, destination)
    // An environment change on a later restart must never reattribute already scoped history.
    initializeGachaDatabase(db, '222222222222222222')
    const expected = destination ?? LEGACY_GACHA_SCOPE
    assert.equal(db.prepare('SELECT last_pool_id FROM gacha_users WHERE guild_id = ? AND user_id = ?').get(expected, 'player').last_pool_id, 'summer')
    for (const prefix of ['gacha', 'practice']) {
      const row = db.prepare(`SELECT guild_id, state FROM ${prefix}_pools`).all()
      assert.equal(row.length, 1)
      assert.equal(row[0].guild_id, expected)
      assert.equal(row[0].state, state)
      const [pack] = db.prepare(`SELECT * FROM ${prefix}_packs`).all()
      assert.equal(pack.guild_id, expected)
      assert.equal(pack.id, prefix)
      assert.equal(pack.owner, 'player')
      assert.equal(pack.counter, 310)
      assert.equal(pack.operators, operators)
      assert.equal(gachaScope(undefined), gachaScope(null))
      for (const scope of [
        gachaScope(null),
        gachaScope('222222222222222222'),
      ]) {
        assert.equal(db.prepare(`SELECT 1 FROM ${prefix}_pools WHERE guild_id = ?`).get(scope), undefined)
        assert.equal(db.prepare(`SELECT 1 FROM ${prefix}_packs WHERE guild_id = ?`).get(scope), undefined)
      }
    }
  })
}

nodeTest('a failed migration leaves all original records in place for a retry', (t) => {
  const db = openLegacyDatabase(t)
  assert.throws(() => initializeGachaDatabase(db, 'oops'), /Discord server ID/)
  db.exec('UPDATE practice_pools SET state = \'broken\'')
  assert.throws(() => initializeGachaDatabase(db, guild), /CHECK constraint/)
  assert.equal(db.isTransaction, false)
  assert.equal(db.prepare('PRAGMA table_info(gacha_users)').all().some(row => row.name === 'guild_id'), false)
  assert.equal(db.prepare('SELECT state FROM gacha_pools').get().state, state)
  assert.equal(db.prepare('SELECT operators FROM gacha_packs').get().operators, operators)
  db.prepare('UPDATE practice_pools SET state = ?').run(state)
  initializeGachaDatabase(db, guild)
  assert.equal(db.prepare('SELECT guild_id FROM practice_packs').get().guild_id, guild)
})
