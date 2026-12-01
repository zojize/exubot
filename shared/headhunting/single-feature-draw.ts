import type { GachaState } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/common'
import type { GachaPoolClientData } from 'prts-widgets/widgets/GachaSimulatorV2/types'

/** Existing practice saves already use these thresholds. Older regular saves used a fixed pull number. */
export interface SingleFeatureState extends GachaState {
  nextSixStarRule?: true
}

const missesForGuarantee = 150

export function supportsSingleFeaturePool(table: GachaPoolClientData) {
  const detail = table.gachaPoolDetail?.detailInfo
  const groups = detail?.availCharInfo?.perAvailList
  const ups = detail?.upCharInfo?.perCharList
  if (detail?.weightUpCharInfoList?.length || !Array.isArray(groups) || !Array.isArray(ups)
    || groups.some(group => !group) || ups.some(up => !up)) {
    return false
  }
  const tiers = new Map(groups.map(group => [group.rarityRank, group]))
  const six = ups.find(up => up.rarityRank === 5)
  if (groups.length !== 4 || ![2, 3, 4, 5].every(rank => tiers.has(rank)) || six?.count !== 1
    || new Set(ups.map(up => up.rarityRank)).size !== ups.length) {
    return false
  }
  if (!groups.every(group => Number.isFinite(group.totalPercent) && group.totalPercent >= 0
    && Array.isArray(group.charIdList) && group.charIdList.length > 0 && new Set(group.charIdList).size === group.charIdList.length)
  || Math.abs(groups.reduce((sum, group) => sum + group.totalPercent, 0) - 1) > 1e-6) {
    return false
  }
  return ups.every((up) => {
    const eligible = tiers.get(up.rarityRank)?.charIdList
    if (!eligible || !Array.isArray(up.charIdList) || !up.count || up.count !== up.charIdList.length
      || new Set(up.charIdList).size !== up.count || !up.charIdList.every(id => eligible.includes(id))) {
      return false
    }
    const chance = up.percent * up.count
    return Number.isFinite(up.percent) && chance >= 0 && chance <= 1 && (chance === 1 || eligible.some(id => !up.charIdList.includes(id)))
  })
}

export function restoreSingleFeatureGuarantee(state: SingleFeatureState, featuredCopies: number, featuredPulls: number[]) {
  // Before pack receipts, saves recorded totals and the trailing misses since any six-star.
  // If the last featured position is unknown, only carry forward misses we can prove.
  const completeHistory = featuredCopies === featuredPulls.length
  let previous = !completeHistory
    ? featuredPulls[0] ?? state.counter - state.non6StarCount
    : 0
  // A save predating receipts cannot distinguish an early natural feature from a spent
  // fixed award. Preserve a possibly spent award when its threshold falls in that gap.
  const oldThreshold = state.guarantee6Up6Count
  let consumed = !completeHistory && state.guarantee6Up6Avail === 0 && oldThreshold > 0
    && state.counter >= oldThreshold && (featuredPulls[0] ?? Infinity) >= oldThreshold
  for (const pull of featuredPulls) {
    // The old executor actually awarded the featured operator on its threshold, even if it rolled a lower rarity.
    const legacyAward = state.guarantee6Up6Avail === 0 && pull === state.guarantee6Up6Count
      && completeHistory && featuredPulls[0]! >= pull - 1
    if (legacyAward || pull > previous + missesForGuarantee)
      consumed = true
    previous = pull
  }
  state.guarantee6Up6Avail = consumed ? 0 : 1
  state.guarantee6Up6Count = previous + missesForGuarantee
  state.nextSixStarRule = true
}

export function drawSingleFeatureOperator(state: SingleFeatureState, table: GachaPoolClientData, random = Math.random) {
  const detail = table.gachaPoolDetail.detailInfo
  const groups = detail.availCharInfo.perAvailList
  const six = groups.find(group => group.rarityRank === 5)!
  const sixStarChance = Math.min(1, six.totalPercent + 0.02 * Math.max(0, state.non6StarCount - 49))
  const roll = random()
  let group = six
  if (roll >= sixStarChance) {
    // As six-star pity increases, keep the other rarity tiers in their published proportions.
    let remainder = (roll - sixStarChance) / (1 - sixStarChance) * (1 - six.totalPercent)
    for (const candidate of groups) {
      if (candidate === six || candidate.totalPercent === 0)
        continue
      group = candidate
      remainder -= group.totalPercent
      if (remainder < 0)
        break
    }
    if (state.guarantee5Avail && state.counter + 1 === state.guarantee5Count)
      group = groups.find(candidate => candidate.rarityRank === 4)!
  }

  const { rarityRank: rarity, charIdList: eligible } = group
  const rateUp = detail.upCharInfo.perCharList.find(group => group.rarityRank === rarity)
  const guarantee = rarity === 5 && state.guarantee6Up6Avail > 0 && state.counter >= state.guarantee6Up6Count
  let choices = eligible
  if (rateUp) {
    choices = guarantee || random() < rateUp.percent * rateUp.count
      ? rateUp.charIdList
      : eligible.filter(id => !rateUp.charIdList.includes(id))
  }
  const charId = choices[Math.floor(random() * choices.length)]!
  state.counter++
  state.results[charId] = (state.results[charId] ?? 0) + 1
  state.non6StarCount = rarity === 5
    ? 0
    : state.non6StarCount + 1
  if (rarity >= 4)
    state.guarantee5Avail = 0
  if (guarantee)
    state.guarantee6Up6Avail = 0
  else if (rarity === 5 && state.guarantee6Up6Avail > 0 && rateUp?.charIdList.includes(charId))
    state.guarantee6Up6Count = state.counter + missesForGuarantee
  state.nextSixStarRule = true
  return { charId, rarity }
}
