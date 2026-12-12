import type { DatabaseSync } from 'node:sqlite'
import type { Language } from '../../../shared/headhunting/language'
import { bannerName, categoryName } from '../../../shared/headhunting/language.ts'

type Family = 'gacha' | 'practice'
export type Rarity = 3 | 4 | 5 | 6
const rarities = [6, 5, 4, 3] as const
const recentLimit = 5

interface Pool {
  family: Family
  alias: string
  id: string
  name: string
  category?: string
  lastPack: string
}

export interface HistoryActor {
  guild: string
  user: string
}

type PoolName = (id: string) => string | undefined
type Operator = (id: string) => { name: string, rarity?: number } | undefined

function newestId(a: string, b: string) {
  // Decimal Discord snowflakes preserve chronological order by length, then by digit.
  return b.length - a.length || b.localeCompare(a)
}

function historyPools(db: DatabaseSync, actor: HistoryActor, poolName: PoolName, language: Language) {
  const pools: Pool[] = []
  for (const family of ['gacha', 'practice'] as const) {
    const rows = db.prepare(`SELECT p.pool_id, last.pool_name, last.pool_category, last.id FROM ${family}_pools p
      LEFT JOIN ${family}_packs last ON last.id = (SELECT id FROM ${family}_packs
        WHERE guild_id = p.guild_id AND owner = p.user_id AND pool_id = p.pool_id ORDER BY counter DESC LIMIT 1)
      WHERE p.guild_id = ? AND p.user_id = ?`).all(actor.guild, actor.user)
    for (const row of rows) {
      const id = String(row.pool_id)
      const name = family === 'practice'
        ? poolName(id) ?? row.pool_name
        : row.pool_name ?? poolName(id)
      const title = String(name ?? id)
      pools.push({
        family,
        id,
        category: typeof row.pool_category === 'string'
          ? row.pool_category
          : undefined,
        name: bannerName(title, language),
        alias: bannerName(title, language === 'en'
          ? 'zh'
          : 'en'),
        lastPack: String(row.id ?? ''),
      })
    }
  }
  // Different editions occasionally share a title. Keep both selectable by their own ID.
  for (const [name, group] of Map.groupBy(pools, pool => pool.name)) {
    if (group.length < 2)
      continue
    group.sort((a, b) => newestId(b.lastPack, a.lastPack) || a.id.localeCompare(b.id))
    for (const [index, pool] of group.entries()) {
      let edition = language === 'en'
        ? `Record ${index + 1}`
        : `记录 ${index + 1}`
      if (/^\d{17,20}$/.test(pool.lastPack)) {
        const lastDraw = new Date(Number(BigInt(pool.lastPack) >> 22n) + 1420070400000)
        edition += `, ${lastDraw.toLocaleDateString(language, { timeZone: 'Asia/Shanghai' })}`
      }
      const suffix = language === 'en'
        ? ` (${edition})`
        : `（${edition}）`
      pool.name = name.slice(0, 100 - suffix.length) + suffix
    }
  }
  return pools.sort((a, b) => newestId(a.lastPack, b.lastPack) || a.id.localeCompare(b.id))
}

function searchTerm(text: string) {
  return text.trim().toLowerCase().replaceAll('’', '\'')
}

export function searchHistoryPools(db: DatabaseSync, actor: HistoryActor, poolName: PoolName, query: string, language: Language = 'zh') {
  const term = searchTerm(query)
  return historyPools(db, actor, poolName, language)
    .filter(pool => [pool.name, pool.alias, pool.id].some(value => searchTerm(value).includes(term)))
    .slice(0, 25)
    .map(pool => ({
      name: pool.name.slice(0, 100),
      value: pool.id,
    }))
}

interface PoolMetadata {
  category?: string
  featuredSixStars?: ReadonlySet<string>
}

interface SixStar {
  id: string
  pack: string
  name: string
  draw: number
  wait?: number
  featured?: boolean
  multi: number
}

interface PoolState {
  counter: number
  non6StarCount?: number
  results: Record<string, number>
}

interface GradeStats {
  completed: number
  waits: number
  eligible: number
  rated: number
  missed: number
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })

function pullCount(n: number, language: Language) {
  if (language === 'zh')
    return `${number.format(n)} 抽`
  return n === 1
    ? '1 pull'
    : `${number.format(n)} pulls`
}

const gradeLabels = {
  lucky: { zh: '欧气满满', en: 'On a lucky streak' },
  double: { zh: '双层至尊欧皇', en: 'Double jackpot' },
  detour: { zh: '歪打正着的欧皇', en: 'A lucky detour' },
  steady: { zh: '稳扎稳打', en: 'Slow and steady' },
  uncertain: { zh: '薛定谔的欧洲人', en: 'Schrödinger’s luck' },
  fading: { zh: '脱欧入非', en: 'Luck running dry' },
  patient: { zh: '厚积薄发', en: 'Worth the wait' },
  unlucky: { zh: '面目全非', en: 'Out of luck' },
}

const grades = {
  early: {
    timingOnly: gradeLabels.lucky,
    high: gradeLabels.double,
    medium: gradeLabels.detour,
    low: gradeLabels.detour,
  },
  typical: {
    timingOnly: gradeLabels.steady,
    high: gradeLabels.lucky,
    medium: gradeLabels.uncertain,
    low: gradeLabels.fading,
  },
  late: {
    timingOnly: gradeLabels.patient,
    high: gradeLabels.patient,
    medium: gradeLabels.fading,
    low: gradeLabels.unlucky,
  },
} as const

export function historyGrade(stats: GradeStats, language: Language = 'zh') {
  const en = language === 'en'
  if (stats.completed < 3) {
    return en
      ? { grade: 'Gathering data', ratingReason: 'Fewer than 3 complete intervals between 6★ pulls' }
      : { grade: '记录积累中', ratingReason: '完整六星间隔不足 3 次' }
  }
  const average = stats.waits / stats.completed
  const reason = en
    ? `${pullCount(average, language)} per 6★ over ${number.format(stats.completed)} intervals`
    : `六星平均 ${number.format(average)} 抽（${number.format(stats.completed)} 次完整间隔）`
  const band = average <= 35
    ? grades.early
    : average <= 55
      ? grades.typical
      : grades.late
  if (stats.rated < 5 || stats.rated * 5 < stats.eligible * 4)
    return { grade: band.timingOnly[language], ratingReason: reason }

  const hits = stats.rated - stats.missed
  const hitRate = hits / stats.rated
  const rateBand = hitRate > 0.7
    ? 'high'
    : hitRate < 0.4
      ? 'low'
      : 'medium'
  const grade = average <= 25 && hitRate >= 0.9
    ? (en ? 'Legendary luck' : '传说级欧皇')
    : band[rateBand][language]
  const ratio = `${number.format(hits)}/${number.format(stats.rated)}`
  return {
    grade,
    ratingReason: en
      ? `${reason}, ${ratio} featured`
      : `${reason}，UP ${ratio}`,
  }
}

function zeroCounts(): Record<Rarity, number> {
  return { 6: 0, 5: 0, 4: 0, 3: 0 }
}

function bannerHistory(db: DatabaseSync, actor: HistoryActor, pool: Pool, operator: Operator, metadata: PoolMetadata) {
  const params = [actor.guild, actor.user, pool.id] as const
  const row = db.prepare(`SELECT state FROM ${pool.family}_pools WHERE guild_id = ? AND user_id = ? AND pool_id = ?`).get(...params)!
  const state: PoolState = JSON.parse(String(row.state))
  const counts = zeroCounts()
  const missing = new Map<string, number>()
  for (const [id, copies] of Object.entries(state.results)) {
    const rarity = operator(id)?.rarity as Rarity | undefined
    if (rarity && rarities.includes(rarity))
      counts[rarity] += copies
    else
      missing.set(id, copies)
  }
  const packs = db.prepare(`SELECT id, counter, operators FROM ${pool.family}_packs
    WHERE guild_id = ? AND owner = ? AND pool_id = ? ORDER BY counter`).iterate(...params)
  let previousEnd = 0
  let lastSix: number | undefined = 0
  let multiSixTens = 0
  let featured = 0
  let offBanner = 0
  let completed = 0
  let waits = 0
  const recent: SixStar[] = []
  for (const pack of packs) {
    const operators: { id: string, rarity: Rarity, featured?: boolean | null }[] = JSON.parse(String(pack.operators))
    const end = Number(pack.counter)
    const start = end - operators.length
    if (start !== previousEnd)
      lastSix = undefined
    previousEnd = end
    const multi = operators.length === 10
      ? operators.filter(op => op.rarity === 6).length
      : 0
    if (multi > 1)
      multiSixTens++
    for (const [index, op] of operators.entries()) {
      // The saved receipt can resolve counts for operators absent from today's catalog.
      const copies = missing.get(op.id)
      if (copies !== undefined && rarities.includes(op.rarity)) {
        counts[op.rarity] += copies
        missing.delete(op.id)
      }
      if (op.rarity !== 6)
        continue
      const draw = start + index + 1
      const wait = lastSix === undefined
        ? undefined
        : draw - lastSix
      lastSix = draw
      let up = op.featured ?? undefined
      if (op.featured === undefined && metadata.featuredSixStars?.size)
        up = metadata.featuredSixStars.has(op.id)
      if (up === true)
        featured++
      if (up === false)
        offBanner++
      if (wait !== undefined) {
        completed++
        waits += wait
      }
      recent.push({
        id: op.id,
        pack: String(pack.id),
        name: operator(op.id)?.name ?? op.id,
        draw,
        wait,
        featured: up,
        multi,
      })
      if (recent.length > 10)
        recent.shift()
    }
  }
  const unclassified = state.counter - rarities.reduce((sum, rarity) => sum + counts[rarity], 0)
  // Unlogged/unclassified draws cannot improve the proportion with verifiable UP status.
  const rated = featured + offBanner
  const eligible = metadata.featuredSixStars?.size === 0
    ? rated
    : counts[6] + unclassified
  return {
    name: pool.name,
    category: pool.category ?? metadata.category ?? '其他',
    total: state.counter,
    sinceSix: state.non6StarCount,
    counts,
    unclassified,
    recent: recent.reverse(),
    multiSixTens,
    featured,
    offBanner,
    stats: {
      completed,
      waits,
      eligible,
      rated,
      missed: offBanner,
    },
  }
}

interface Category {
  name: string
  total: number
  sixes: number
  featured: number
  offBanner: number
  knownSixes: number
  meanWait?: number
}

function selectPool(pools: Pool[], selection: string) {
  const id = pools.find(pool => pool.id === selection)
  if (id)
    return [id]
  const term = searchTerm(selection)
  const matches = pools.filter(pool => searchTerm(pool.name) === term || searchTerm(pool.alias) === term)
  return matches.length === 1
    ? matches
    : []
}

export function readPullHistory(db: DatabaseSync, actor: HistoryActor, poolName: PoolName, operator: Operator, selection?: string, metadata: (id: string) => PoolMetadata = () => ({}), language: Language = 'zh') {
  const pools = historyPools(db, actor, poolName, language)
  const selected = selection === undefined
    ? pools
    : selectPool(pools, selection)
  const banners = selected.map(pool => bannerHistory(db, actor, pool, operator, metadata(pool.id)))
  const categoryNames = [
    ...new Set(banners.map(b => b.category)),
  ]
  const categories: Category[] = categoryNames.map((name) => {
    const group = banners.filter(b => b.category === name)
    const intervals = group.reduce((sum, b) => sum + b.stats.completed, 0)
    const featured = group.reduce((sum, b) => sum + b.featured, 0)
    const offBanner = group.reduce((sum, b) => sum + b.offBanner, 0)
    return {
      name: categoryName(name, language),
      total: group.reduce((sum, b) => sum + b.total, 0),
      sixes: group.reduce((sum, b) => sum + b.counts[6], 0),
      featured,
      offBanner,
      knownSixes: featured + offBanner,
      meanWait: intervals
        ? group.reduce((sum, b) => sum + b.stats.waits, 0) / intervals
        : undefined,
    }
  })
  const counts = zeroCounts()
  const stats: GradeStats = {
    completed: 0,
    waits: 0,
    eligible: 0,
    rated: 0,
    missed: 0,
  }
  for (const b of banners) {
    for (const rarity of rarities)
      counts[rarity] += b.counts[rarity]
    stats.completed += b.stats.completed
    stats.waits += b.stats.waits
    stats.eligible += b.stats.eligible
    stats.rated += b.stats.rated
    stats.missed += b.stats.missed
  }
  const recent = banners.flatMap(b => b.recent.map(pull => ({ ...pull, pool: b.name })))
    .sort((a, b) => newestId(a.pack, b.pack) || b.draw - a.draw)
    .slice(0, recentLimit)
  const filtered = selection === undefined
    ? undefined
    : banners[0]
  return {
    pool: filtered?.name,
    sinceSix: filtered?.sinceSix,
    total: banners.reduce((sum, b) => sum + b.total, 0),
    unclassified: banners.reduce((sum, b) => sum + b.unclassified, 0),
    multiSixTens: banners.reduce((sum, b) => sum + b.multiSixTens, 0),
    language,
    ...historyGrade(stats, language),
    categories,
    counts,
    recent,
    banners: banners.map(({ name, total, sinceSix, recent }) => ({ name, total, sinceSix, recent })),
  }
}

export function historyEmbed(history: ReturnType<typeof readPullHistory>) {
  const en = history.language === 'en'
  const separator = en ? ', ' : '，'
  const pulls = (n: number) => pullCount(n, history.language)
  const names = { 6: '六星', 5: '五星', 4: '四星', 3: '三星' }
  const distribution = rarities.map((rarity) => {
    const count = history.counts[rarity]
    const rate = number.format(count / history.total * 100)
    return en
      ? `${rarity}★  ${number.format(count)} (${rate}%)`
      : `${names[rarity]}  ${number.format(count)} 次（${rate}%）`
  })
  if (history.unclassified > 0) {
    const count = number.format(history.unclassified)
    distribution.push(en
      ? `Unknown rarity  ${count}`
      : `星级未知  ${count} 次`)
  }
  const fields = [
    {
      name: en ? 'Rarity breakdown' : '星级分布',
      value: distribution.join('\n'),
    },
  ]
  if (history.recent.length) {
    const recent = history.recent.map((pull) => {
      const draw = en
        ? `Pull #${number.format(pull.draw)}`
        : `第 ${number.format(pull.draw)} 抽`
      const result = [`${draw}  ${pull.name.slice(0, 40)}`]
      if (!history.pool)
        result.push(pull.pool.slice(0, 56))
      if (pull.wait !== undefined) {
        result.push(en
          ? `after ${pulls(pull.wait)}`
          : `间隔 ${pulls(pull.wait)}`)
      }
      if (pull.featured !== undefined) {
        result.push(pull.featured
          ? (en ? 'featured' : 'UP')
          : (en ? 'off-banner' : '歪'))
      }
      if (pull.multi > 1) {
        result.push(en
          ? `${pull.multi} six-stars in one ten-pull`
          : '十连多金')
      }
      return result.join(separator)
    })
    fields.push({
      name: en ? 'Recent 6★ pulls' : '最近六星',
      value: recent.join('\n').slice(0, 1024),
    })
  }
  if (history.categories.length) {
    const lines = history.categories.map((category) => {
      const sixes = number.format(category.sixes)
      const parts = [
        category.name,
        pulls(category.total),
        en
          ? `${sixes} 6★`
          : `六星 ${sixes} 次`,
      ]
      if (category.knownSixes) {
        const hits = number.format(category.featured)
        const misses = number.format(category.offBanner)
        parts.push(en
          ? `${hits} featured / ${misses} off-banner`
          : `UP ${hits} / 歪 ${misses}`)
        if (category.knownSixes < category.sixes) {
          const known = number.format(category.knownSixes)
          parts.push(en
            ? `${known} known outcomes`
            : `已知 ${known} 次`)
        }
      }
      if (category.meanWait !== undefined) {
        const mean = pulls(category.meanWait)
        parts.push(en
          ? `${mean} per 6★`
          : `六星平均 ${mean}`)
      }
      return parts.join(separator)
    })
    fields.push({
      name: en ? 'Banner types' : '卡池分类',
      value: lines.join('\n').slice(0, 1024),
    })
  }
  const headline = [
    en
      ? `${pulls(history.total)} in total`
      : `累计 ${pulls(history.total)}`,
  ]
  if (history.sinceSix !== undefined) {
    const count = pulls(history.sinceSix)
    headline.push(en
      ? `${count} since last 6★`
      : `连续 ${count}未出六星`)
  }
  if (history.multiSixTens) {
    const multi = number.format(history.multiSixTens)
    headline.push(en
      ? `Ten-pulls with multiple 6★ operators: ${multi}`
      : `十连多金 ${multi} 次`)
  }
  const scope = history.pool?.slice(0, 120) ?? (en ? 'All banners' : '全部卡池')
  return {
    title: `${en ? 'Pull history' : '寻访记录'} — ${scope}`,
    description: `${headline.join(separator)}\n${history.grade} — ${history.ratingReason}`,
    color: 0xE6A240,
    fields,
  }
}
