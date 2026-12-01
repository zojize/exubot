import type { DatabaseSync } from 'node:sqlite'

type Family = 'gacha' | 'practice'
export type Rarity = 3 | 4 | 5 | 6
const rarities = [6, 5, 4, 3] as const
const recentLimit = 5

interface Pool {
  family: Family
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

function historyPools(db: DatabaseSync, actor: HistoryActor, poolName: PoolName) {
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
      pools.push({
        family,
        id,
        category: typeof row.pool_category === 'string'
          ? row.pool_category
          : undefined,
        name: String(name ?? id),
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
      let edition = `记录 ${index + 1}`
      if (/^\d{17,20}$/.test(pool.lastPack)) {
        const lastDraw = new Date(Number(BigInt(pool.lastPack) >> 22n) + 1420070400000)
        edition += ` · ${lastDraw.toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
      }
      pool.name = `${name.slice(0, 98 - edition.length)}（${edition}）`
    }
  }
  return pools.sort((a, b) => newestId(a.lastPack, b.lastPack) || a.id.localeCompare(b.id))
}

export function searchHistoryPools(db: DatabaseSync, actor: HistoryActor, poolName: PoolName, query: string) {
  const term = query.trim().toLowerCase()
  return historyPools(db, actor, poolName)
    .filter(pool => pool.name.toLowerCase().includes(term) || pool.id.toLowerCase().includes(term))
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

const grades = {
  early: {
    timingOnly: '欧气满满',
    high: '双层至尊欧皇',
    medium: '歪打正着的欧皇',
    low: '歪打正着的欧皇',
  },
  typical: {
    timingOnly: '稳扎稳打',
    high: '欧气满满',
    medium: '薛定谔的欧洲人',
    low: '脱欧入非',
  },
  late: {
    timingOnly: '厚积薄发',
    high: '厚积薄发',
    medium: '脱欧入非',
    low: '面目全非',
  },
} as const

export function historyGrade(stats: GradeStats) {
  if (stats.completed < 3)
    return { grade: '记录积累中', ratingReason: '完整六星间隔不足 3 次' }
  const average = stats.waits / stats.completed
  const reason = `六星平均 ${number.format(average)} 抽（${number.format(stats.completed)} 次完整间隔）`
  const band = average <= 35
    ? grades.early
    : average <= 55
      ? grades.typical
      : grades.late
  if (stats.rated < 5 || stats.rated * 5 < stats.eligible * 4)
    return { grade: band.timingOnly, ratingReason: reason }

  const hits = stats.rated - stats.missed
  const hitRate = hits / stats.rated
  const rateBand = hitRate > 0.7
    ? 'high'
    : hitRate < 0.4
      ? 'low'
      : 'medium'
  const grade = average <= 25 && hitRate >= 0.9
    ? '传说级欧皇'
    : band[rateBand]
  return { grade, ratingReason: `${reason} · UP ${number.format(hits)}/${number.format(stats.rated)}` }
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

export function readPullHistory(db: DatabaseSync, actor: HistoryActor, poolName: PoolName, operator: Operator, selection?: string, metadata: (id: string) => PoolMetadata = () => ({})) {
  const pools = historyPools(db, actor, poolName)
  const selected = selection === undefined
    ? pools
    : pools.filter(pool => pool.id === selection || pool.name === selection)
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
      name,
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
    ...historyGrade(stats),
    categories,
    counts,
    recent,
    banners: banners.map(({ name, total, sinceSix, recent }) => ({ name, total, sinceSix, recent })),
  }
}

export function historyEmbed(history: ReturnType<typeof readPullHistory>) {
  const names = { 6: '六星', 5: '五星', 4: '四星', 3: '三星' }
  const distribution = rarities.map((rarity) => {
    const count = history.counts[rarity]
    return `${names[rarity]}  ${number.format(count)} 次（${number.format(count / history.total * 100)}%）`
  })
  if (history.unclassified > 0)
    distribution.push(`星级未知  ${number.format(history.unclassified)} 次`)
  const fields = [
    {
      name: '星级分布',
      value: distribution.join('\n'),
    },
  ]
  if (history.recent.length) {
    const recent = history.recent.map((pull) => {
      const result = [`第 ${number.format(pull.draw)} 抽  ${pull.name.slice(0, 40)}`]
      if (!history.pool)
        result.push(pull.pool.slice(0, 56))
      if (pull.wait !== undefined)
        result.push(`间隔 ${number.format(pull.wait)} 抽`)
      if (pull.featured !== undefined)
        result.push(pull.featured ? 'UP' : '歪')
      if (pull.multi > 1)
        result.push('十连多金')
      return result.join(' · ')
    })
    fields.push({
      name: '最近六星',
      value: recent.join('\n'),
    })
  }
  if (history.categories.length) {
    const lines = history.categories.map((category) => {
      const parts = [category.name, `${number.format(category.total)} 抽`, `六星 ${number.format(category.sixes)} 次`]
      if (category.knownSixes) {
        parts.push(`UP ${number.format(category.featured)} / 歪 ${number.format(category.offBanner)}`)
        if (category.knownSixes < category.sixes)
          parts.push(`已知 ${number.format(category.knownSixes)} 次`)
      }
      if (category.meanWait !== undefined)
        parts.push(`六星平均 ${number.format(category.meanWait)} 抽`)
      return parts.join(' · ')
    })
    fields.push({
      name: '卡池分类',
      value: lines.join('\n').slice(0, 1024),
    })
  }
  const headline = [`累计 ${number.format(history.total)} 抽`]
  if (history.sinceSix !== undefined)
    headline.push(`连续 ${number.format(history.sinceSix)} 抽未出六星`)
  if (history.multiSixTens)
    headline.push(`十连多金 ${number.format(history.multiSixTens)} 次`)
  return {
    title: `寻访记录 · ${history.pool?.slice(0, 120) ?? '全部卡池'}`,
    description: `${headline.join(' · ')}\n${history.grade} · ${history.ratingReason}`,
    color: 0xE6A240,
    fields,
  }
}
