import type { GachaPoolClientData as ClientPool } from 'prts-widgets/widgets/GachaSimulatorV2/gamedata-types'
import type { GachaPoolClientData as ServerPool } from 'prts-widgets/widgets/GachaSimulatorV2/types'
import { GachaRuleType } from 'prts-widgets/widgets/GachaSimulatorV2/gamedata-types'

// Recruitment notice and published rates: https://ak.hypergryph.com/news/4913.html
export const practiceBannerUrl = 'https://web.hycdn.cn/upload/image/20261124/8d5ba13e8dbd17d646066611d79a618c.jpg'
export const practicePoolId = 'practice:jingqi-20261202'
export const practicePoolName = '惊奇幻想夜（先行模拟）'
export const practiceOperatorNames: Record<string, string> = {
  practice_morpheus: '莫菲丝',
  practice_roland: '罗兰',
}
export const practiceSearchTerms = [
  practicePoolName,
  '星星不愿入睡',
  ...Object.values(practiceOperatorNames),
  '杏仁',
  practicePoolId,
]
const announcedAt = Date.parse('2026-11-27T00:00:00+08:00') / 1000
const opensAt = Date.parse('2026-12-02T12:00:00+08:00') / 1000

export function isPracticeOpen(nowSeconds: number) {
  return nowSeconds >= announcedAt && nowSeconds < opensAt
}

const featured = [
  {
    rarityRank: 5,
    count: 1,
    percent: 0.5,
    charIdList: ['practice_morpheus'],
  },
  {
    rarityRank: 4,
    count: 2,
    percent: 0.25,
    charIdList: ['practice_roland', 'char_4105_almond'],
  },
]

interface Catalog {
  clients: ClientPool[]
  tables: Record<string, ServerPool>
}

export function buildPracticePool(catalog: Catalog, nowSeconds: number) {
  if (!isPracticeOpen(nowSeconds))
    return
  // Clients are newest first. Only use a verified standard roster containing Almond.
  for (const base of catalog.clients) {
    if (base.openTime > nowSeconds || ![GachaRuleType.DOUBLE, GachaRuleType.NORMAL].includes(base.gachaRuleType))
      continue
    const detail = catalog.tables[base.gachaPoolId]?.gachaPoolDetail.detailInfo
    if (!detail || detail.limitedChar?.length || detail.weightUpCharInfoList?.length)
      continue
    const groups = detail.availCharInfo.perAvailList
    if (![2, 3, 4, 5].every(rank => groups.some(group => group.rarityRank === rank && group.charIdList.length))
      || !groups.some(group => group.rarityRank === 4 && group.charIdList.includes('char_4105_almond') && group.charIdList.length > 1)) {
      continue
    }
    const perAvailList = groups.map((group) => {
      const rateUp = featured.find(entry => entry.rarityRank === group.rarityRank)
      return {
        ...group,
        charIdList: [
          ...new Set([
            ...group.charIdList,
            ...rateUp?.charIdList ?? [],
          ]),
        ],
      }
    })
    const client: ClientPool = {
      ...base,
      gachaPoolId: practicePoolId,
      gachaPoolName: practicePoolName,
      gachaPoolSummary: '',
      gachaRuleType: GachaRuleType.SINGLE,
      openTime: announcedAt,
      endTime: opensAt - 1,
      guarantee5Avail: 1,
      guarantee5Count: 10,
    }
    const table: ServerPool = {
      gachaPoolId: practicePoolId,
      gachaPoolDetail: {
        detailInfo: {
          ...detail,
          availCharInfo: { perAvailList },
          upCharInfo: { perCharList: featured },
          gachaObjList: [],
        },
      },
    }
    return { client, table }
  }
}
