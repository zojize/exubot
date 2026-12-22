import type { HistoryActor, Rarity } from '../server/services/headhunting/history.ts'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { historyEmbed, historyGrade, readPullHistory, searchHistoryPools } from '../server/services/headhunting/history.ts'
import { gachaScope, initializeGachaDatabase } from '../server/utils/gacha-database.ts'

const player = { guild: 'one', user: 'alice' }
const names: Record<string, { name: string, rarity?: Rarity }> = {
  six: { name: '予愿安洁莉娜', rarity: 6 },
  five: { name: '罗兰' },
  three: { name: '斑点', rarity: 3 },
}
const operator = (id: string) => names[id]
function poolName(id: string) {
  return id === 'archived'
    ? '往日卡池'
    : undefined
}

function save(db: DatabaseSync, actor: HistoryActor, poolId: string, results: Record<string, number>, misses: number) {
  const table = poolId.startsWith('practice:')
    ? 'practice_pools'
    : 'gacha_pools'
  const counter = Object.values(results).reduce((sum, count) => sum + count, 0)
  db.prepare(`INSERT INTO ${table} (guild_id, user_id, pool_id, state) VALUES (?, ?, ?, ?)`)
    .run(actor.guild, actor.user, poolId, JSON.stringify({ counter, non6StarCount: misses, results }))
}

function pack(db: DatabaseSync, poolId: string, counter: number, id: string, operators: [string, Rarity, (boolean | null)?][]) {
  const table = poolId.startsWith('practice:')
    ? 'practice_packs'
    : 'gacha_packs'
  db.prepare(`INSERT INTO ${table} (guild_id, owner, pool_id, id, pool_name, counter, operators) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(player.guild, player.user, poolId, id, '同名卡池', counter, JSON.stringify(operators.map(([id, rarity, featured]) => ({ id, rarity, featured }))))
}

test('history counts only the selected server and player, including when filtering or autocompleting', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'archived', { six: 1, three: 3 }, 2)
  const elsewhere = [
    { ...player, guild: 'two' },
    { ...player, user: 'bob' },
    {
      ...player,
      guild: gachaScope(null),
    },
  ]
  for (const actor of elsewhere)
    save(db, actor, 'elsewhere', { six: 10 }, 0)

  const summary = readPullHistory(db, player, poolName, operator)
  assert.equal(summary.total, 4)
  assert.equal(summary.sinceSix, undefined)
  assert.deepEqual(summary.counts, { 6: 1, 5: 0, 4: 0, 3: 3 })
  assert.deepEqual(summary.recent, [])
  assert.deepEqual(searchHistoryPools(db, player, poolName, '往日'), [
    { name: '往日卡池', value: 'archived' },
  ])
  assert.deepEqual(searchHistoryPools(db, player, poolName, 'elsewhere'), [])
  assert.equal(readPullHistory(db, player, poolName, operator, 'elsewhere').total, 0)
  assert.equal(readPullHistory(db, elsewhere[2]!, poolName, operator).total, 10)
  assert.equal(readPullHistory(db, { guild: 'unused', user: 'alice' }, poolName, operator).total, 0)
})

test('records with missing receipts keep saved totals and only show verified six-star positions', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'old', {
    six: 5,
    five: 3,
    three: 10,
    unknown: 2,
  }, 1)
  pack(db, 'old', 20, '99', [
    ['five', 5],
    ['six', 6],
    ['six', 6],
    ['three', 3],
  ])
  const filtered = readPullHistory(db, player, poolName, operator, 'old')
  assert.equal(filtered.total, 20)
  assert.equal(filtered.sinceSix, 1)
  assert.deepEqual(filtered.counts, { 6: 5, 5: 3, 4: 0, 3: 10 })
  assert.equal(filtered.unclassified, 2)
  assert.deepEqual(filtered.recent.map(s => s.draw), [19, 18])
  const embed = historyEmbed(filtered)
  assert.match(embed.fields[0]!.value, /六星 {2}5 次（25%）/)
  assert.match(embed.fields[0]!.value, /星级未知 {2}2 次/)
  assert.match(embed.fields[1]!.value, /第 19 抽 {2}予愿安洁莉娜/)
  assert.equal(embed.fields[1]!.value.includes('同名卡池'), false)
})

test('same-title banners stay individually selectable and recent six-stars from different banners sort by time', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'practice:one', { six: 6 }, 0)
  save(db, player, 'two', { six: 2 }, 0)
  pack(db, 'practice:one', 6, '99', Array.from({ length: 6 }, () => ['six', 6]))
  pack(db, 'two', 2, '100', [
    ['six', 6],
    ['six', 6],
  ])
  const choices = searchHistoryPools(db, player, poolName, '同名卡池')
  assert.deepEqual(choices.map(c => c.value), ['two', 'practice:one'])
  assert.notEqual(choices[0]!.name, choices[1]!.name)
  const combined = readPullHistory(db, player, poolName, operator)
  assert.equal(combined.total, 8)
  assert.deepEqual(combined.recent.map(s => s.draw), [2, 1, 6, 5, 4])
  assert.equal(readPullHistory(db, player, poolName, operator, choices[1]!.value).total, 6)
  const embed = historyEmbed(combined)
  assert.ok(embed.fields[1]!.value.includes(choices[0]!.name))
  assert.ok(embed.fields[1]!.value.length <= 1024)
})

test('history offers at most 25 Discord choices and still finds an older pool by ID', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  for (let i = 0; i < 30; i++)
    save(db, player, `banner-${i}`, { three: 1 }, 1)
  const long = () => '池'.repeat(140)
  const choices = searchHistoryPools(db, player, long, '')
  assert.equal(choices.length, 25)
  assert.ok(choices.every(choice => choice.name.length <= 100))
  assert.equal(searchHistoryPools(db, player, long, 'banner-29')[0]?.value, 'banner-29')
})

test('completed waits stop at receipt gaps; stamped UP verdicts override roster fallback and multi-six tags require one ten-pull', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'old', { six: 4, three: 18 }, 2)
  pack(db, 'old', 2, '1', [
    ['three', 3],
    ['six', 6, false],
  ])
  const ten: [string, Rarity, (boolean | null)?][] = Array.from({ length: 10 }, () => ['three', 3])
  ten[0] = ['six', 6]
  ten[4] = ['six', 6, null]
  ten[7] = ['six', 6, true]
  pack(db, 'old', 22, '3', ten)
  db.prepare('UPDATE gacha_packs SET pool_category = ? WHERE id = ?').run('限定寻访', '3')
  const summary = readPullHistory(db, player, poolName, operator, 'old', () => ({
    category: '标准寻访',
    featuredSixStars: new Set(['six']),
  }))
  assert.equal(summary.multiSixTens, 1)
  assert.deepEqual(summary.banners[0]!.recent.map(s => [s.draw, s.wait, s.featured, s.multi]), [
    [20, 3, true, 3],
    [17, 4, undefined, 3],
    [13, undefined, true, 3],
    [2, 2, false, 0],
  ])
  assert.deepEqual(summary.categories, [
    {
      name: '限定寻访',
      total: 22,
      sixes: 4,
      featured: 2,
      offBanner: 1,
      knownSixes: 3,
      meanWait: 3,
    },
  ])
  assert.equal(summary.grade, '欧气满满')
  assert.equal(readPullHistory(db, player, poolName, operator, 'old', () => ({
    featuredSixStars: new Set(),
  })).categories[0]?.offBanner, 1)
})

test('grades distinguish six-star timing and UP hit rate at the band boundaries', () => {
  for (const [average, titles] of [
    [
      35,
      [
        '歪打正着的欧皇',
        '歪打正着的欧皇',
        '歪打正着的欧皇',
        '双层至尊欧皇',
      ],
    ],
    [
      35.1,
      ['脱欧入非', '薛定谔的欧洲人', '薛定谔的欧洲人', '欧气满满'],
    ],
    [
      55,
      ['脱欧入非', '薛定谔的欧洲人', '薛定谔的欧洲人', '欧气满满'],
    ],
    [
      55.1,
      ['面目全非', '脱欧入非', '脱欧入非', '厚积薄发'],
    ],
  ] as const) {
    const grades = [3, 4, 7, 8].map(hits => historyGrade({
      completed: 10,
      waits: Math.round(average * 10),
      eligible: 10,
      rated: 10,
      missed: 10 - hits,
    }).grade)
    assert.deepEqual(grades, titles)
  }
})

test('exceptional luck needs both a short wait and frequent UP hits', () => {
  const sample = {
    completed: 10,
    waits: 250,
    eligible: 10,
    rated: 10,
    missed: 1,
  }
  assert.deepEqual(historyGrade(sample), {
    grade: '传说级欧皇',
    ratingReason: '六星平均 25 抽（10 次完整间隔），UP 9/10',
  })
  assert.equal(historyGrade({ ...sample, waits: 251 }).grade, '双层至尊欧皇')
  assert.equal(historyGrade({ ...sample, missed: 2 }).grade, '双层至尊欧皇')
})

test('sparse histories use complete waits until enough UP outcomes are known', () => {
  const sample = {
    completed: 10,
    waits: 350,
    eligible: 10,
    rated: 10,
    missed: 3,
  }
  const grade = (patch: Partial<typeof sample>) => historyGrade({
    ...sample,
    ...patch,
  }).grade
  assert.equal(grade({ eligible: 5, rated: 5, missed: 2 }), '歪打正着的欧皇')
  assert.equal(grade({ eligible: 4, rated: 4, missed: 3 }), '欧气满满')
  assert.equal(grade({ rated: 8, missed: 3 }), '歪打正着的欧皇')
  assert.equal(grade({ eligible: 100, rated: 79 }), '欧气满满')
  assert.equal(grade({ completed: 2 }), '记录积累中')
  assert.equal(grade({
    completed: 3,
    waits: 165,
    rated: 0,
    eligible: 0,
    missed: 0,
  }), '稳扎稳打')
  assert.equal(grade({ waits: 551, rated: 4 }), '厚积薄发')
})

test('a verified UP hit after a receipt gap contributes to hit rate while its wait remains unknown', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'gaps', { six: 5, three: 15 }, 0)
  for (const [index, draw] of [1, 2, 3, 4, 20].entries()) {
    pack(db, 'gaps', draw, String(index + 1), [
      ['six', 6, true],
    ])
  }
  const summary = readPullHistory(db, player, poolName, operator, 'gaps')
  assert.equal(summary.grade, '传说级欧皇')
  assert.equal(summary.recent[0]?.wait, undefined)
  assert.equal(summary.ratingReason, '六星平均 1 抽（4 次完整间隔），UP 5/5')
  assert.ok(historyEmbed(summary).description.endsWith(`${summary.grade} — ${summary.ratingReason}`))
})

test('known no-UP results are exempt from the grade; unavailable metadata suppresses the UP-based verdict', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'rated', { six: 5 }, 0)
  pack(db, 'rated', 5, '99', [
    ['six', 6, true],
    ['six', 6, false],
    ['six', 6, true],
    ['six', 6, false],
    ['six', 6, true],
  ])
  save(db, player, 'no-up', { six: 3 }, 0)
  pack(db, 'no-up', 3, '100', [
    ['six', 6],
    ['six', 6],
    ['six', 6],
  ])
  const known = readPullHistory(db, player, poolName, operator, undefined, id => id === 'no-up'
    ? {
        category: '中坚寻访',
        featuredSixStars: new Set<string>(),
      }
    : { category: '标准寻访' })
  assert.equal(known.grade, '歪打正着的欧皇')
  const classic = known.categories.find(c => c.name === '中坚寻访')!
  assert.deepEqual([classic.sixes, classic.knownSixes, classic.offBanner], [3, 0, 0])
  const unknown = readPullHistory(db, player, poolName, operator, undefined, () => ({ category: '标准寻访' }))
  assert.equal(unknown.grade, '欧气满满')
  const fallback = historyEmbed(unknown)
  assert.match(fallback.fields.find(f => f.name === '卡池分类')!.value, /六星 8 次，UP 3 \/ 歪 2，已知 5 次/)
  assert.equal(JSON.stringify(fallback).includes('十连多金'), false)
})

test('English history keeps the same receipts, localizes search and supplies an English text fallback', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeGachaDatabase(db)
  save(db, player, 'first', { six: 5 }, 0)
  save(db, player, 'second', { three: 1 }, 1)
  pack(db, 'first', 5, '100', Array.from({ length: 5 }, () => ['six', 6, true]))
  pack(db, 'second', 1, '99', [
    ['three', 3],
  ])
  db.prepare('UPDATE gacha_packs SET pool_name = ?, pool_category = ?').run('标准寻访', '标准寻访')
  const zh = searchHistoryPools(db, player, poolName, '标准')
  const en = searchHistoryPools(db, player, poolName, 'standard', 'en')
  assert.equal(en.length, 2)
  assert.deepEqual(searchHistoryPools(db, player, poolName, 'standard', 'zh'), zh)
  assert.equal(readPullHistory(db, player, poolName, operator, 'standard headhunting').total, 0)
  assert.equal(new Set(en.map(item => item.name)).size, 2)
  assert.deepEqual(en.map(item => item.value), zh.map(item => item.value))
  assert.deepEqual(searchHistoryPools(db, player, poolName, '标准', 'en'), en)
  const summary = readPullHistory(db, player, poolName, () => ({ name: 'Skadi', rarity: 6 }), en[0]!.value, undefined, 'en')
  assert.equal(summary.total, 5)
  assert.equal(summary.language, 'en')
  assert.equal(summary.pool, en[0]!.name)
  assert.equal(summary.grade, 'Legendary luck')
  assert.equal(summary.ratingReason, '1 pull per 6★ over 5 intervals, 5/5 featured')
  const fallback = historyEmbed(summary)
  assert.doesNotMatch(JSON.stringify(fallback), /\p{Script=Han}/u)
  assert.match(fallback.title, /Pull history/)
  assert.match(fallback.fields[1]!.value, /Pull #5 {2}Skadi, after 1 pull, featured/)
  assert.match(fallback.fields[2]!.value, /5 featured \/ 0 off-banner/)
  assert.equal(readPullHistory(db, player, poolName, operator, 'first').grade, '传说级欧皇')
})
