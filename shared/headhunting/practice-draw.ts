import type { GachaState } from 'prts-widgets/widgets/GachaSimulatorV2/gacha-utils/common'
import type { GachaPoolClientData } from 'prts-widgets/widgets/GachaSimulatorV2/types'

/** Complete one practice draw, including the next-six-star rule after 150 consecutive misses. */
export function drawPracticeOperator(state: GachaState, table: GachaPoolClientData, random = Math.random) {
  const detail = table.gachaPoolDetail.detailInfo
  const sixStarChance = Math.min(1, 0.02 * (1 + Math.max(0, state.non6StarCount - 49)))
  const roll = random()
  let rarity = 5
  if (roll >= sixStarChance) {
    const otherRoll = (roll - sixStarChance) / (1 - sixStarChance) * 0.98
    rarity = otherRoll < 0.08
      ? 4
      : otherRoll < 0.58
        ? 3
        : 2
    if (state.guarantee5Avail && state.counter + 1 === state.guarantee5Count)
      rarity = 4
  }

  const eligible = detail.availCharInfo.perAvailList.find(group => group.rarityRank === rarity)!.charIdList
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
  else if (rarity === 5 && rateUp?.charIdList.includes(charId))
    state.guarantee6Up6Count = state.counter + 150
  return { charId, rarity }
}
