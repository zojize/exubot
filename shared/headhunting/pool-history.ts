import type { GachaPoolClientData as ServerPool } from 'prts-widgets/widgets/GachaSimulatorV2/types'

const categories: Record<string, string> = {
  NORMAL: '标准寻访',
  SINGLE: '标准寻访',
  DOUBLE: '标准寻访',
  LIMITED: '限定寻访',
  CLASSIC: '中坚寻访',
  CLASSIC_DOUBLE: '中坚寻访',
  FESCLASSIC: '中坚寻访',
  CLASSIC_ATTAIN: '中坚寻访',
  LINKAGE: '联动寻访',
  ATTAIN: '跨年欢庆寻访',
  SPECIAL: '定向甄选',
  NEWBEE: '新人特惠寻访',
}

export function poolHistoryMetadata(poolId: string, rule?: string, table?: ServerPool, dynMeta?: object | null) {
  // Older receipts retain their exact edition ID even after its catalog entry is gone.
  const prefix = /^(\w+)_\d+_\d+_\d+$/.exec(poolId)?.[1]
  const kind = rule ?? (prefix === 'NORM'
    ? 'NORMAL'
    : prefix)
  // The first 地生五金 used a NORMAL rule before LIMITED existed: https://ak.hypergryph.com/news/2020012811
  const categoryRule = poolId === 'NORM_6_0_4'
    ? 'LIMITED'
    : kind
  const category = categoryRule && Object.hasOwn(categories, categoryRule)
    ? categories[categoryRule]
    : undefined
  const detail = table?.gachaPoolId === poolId
    ? table.gachaPoolDetail.detailInfo
    : undefined

  let featuredSixStars: ReadonlySet<string> | undefined
  if (detail && kind && category) {
    const group = detail.upCharInfo?.perCharList.find(group => group.rarityRank === 5)
    // These editions can contain a list of candidates without the player's final selection.
    const selectable = kind === 'SPECIAL' || kind === 'FESCLASSIC'
    if (!selectable) {
      // Past limited operators with a secondary weight bonus are not the current featured six-stars.
      featuredSixStars = new Set(group && group.percent > 0
        ? group.charIdList
        : [])
    }
  }
  else if (!detail && (kind === 'CLASSIC' || kind === 'CLASSIC_DOUBLE') && dynMeta
    && 'main6RarityCharId' in dynMeta && typeof dynMeta.main6RarityCharId === 'string' && dynMeta.main6RarityCharId
    && 'sub6RarityCharId' in dynMeta && typeof dynMeta.sub6RarityCharId === 'string' && dynMeta.sub6RarityCharId) {
    featuredSixStars = new Set([dynMeta.main6RarityCharId, dynMeta.sub6RarityCharId])
  }
  return { category, featuredSixStars }
}
