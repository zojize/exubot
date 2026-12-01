import assert from 'node:assert/strict'
import { test as nodeTest } from 'node:test'
import { poolHistoryMetadata } from '../shared/headhunting/pool-history.ts'

const poolId = 'LIMITED_80_0_1'

function table(chance = 0.35) {
  return {
    gachaPoolId: poolId,
    gachaPoolDetail: {
      detailInfo: {
        upCharInfo: {
          perCharList: [
            {
              rarityRank: 4,
              percent: 0.5,
              charIdList: ['five-star'],
            },
            {
              rarityRank: 5,
              percent: chance,
              charIdList: ['limited', 'regular'],
            },
          ],
        },
        weightUpCharInfoList: [
          { charId: 'past-limited', rarityRank: 5, weight: 500 },
        ],
      },
    },
  }
}

nodeTest('only the current banner’s featured six-stars count as UP', () => {
  const { category, featuredSixStars } = poolHistoryMetadata(poolId, 'LIMITED', table())
  assert.equal(category, '限定寻访')
  assert.deepEqual([...featuredSixStars], ['limited', 'regular'])
  assert.equal(featuredSixStars.has('five-star'), false)
  assert.equal(featuredSixStars.has('past-limited'), false)
})

nodeTest('known no-UP and missing or unselected rate-ups stay distinct', () => {
  assert.equal(poolHistoryMetadata(poolId, 'LIMITED', table(0)).featuredSixStars.size, 0)
  const noFeaturedList = table()
  noFeaturedList.gachaPoolDetail.detailInfo.upCharInfo = null
  assert.equal(poolHistoryMetadata(poolId, 'ATTAIN', noFeaturedList).featuredSixStars.size, 0)
  assert.equal(poolHistoryMetadata(poolId, 'FESCLASSIC', table()).featuredSixStars, undefined)
  assert.equal(poolHistoryMetadata(poolId, 'SPECIAL', table()).featuredSixStars, undefined)
  assert.equal(poolHistoryMetadata(poolId, 'LIMITED').featuredSixStars, undefined)
  assert.equal(poolHistoryMetadata('LIMITED_80_0_2', 'LIMITED', table()).featuredSixStars, undefined)
  const fixedKernel = { main6RarityCharId: 'one', sub6RarityCharId: 'two' }
  assert.deepEqual([
    ...poolHistoryMetadata('CLASSIC_37_0_1', 'CLASSIC', undefined, fixedKernel).featuredSixStars,
  ], ['one', 'two'])
  assert.equal(poolHistoryMetadata(poolId, 'FESCLASSIC', undefined, fixedKernel).featuredSixStars, undefined)
})

nodeTest('archive categories resolve from the exact rule or a recognized game edition ID', () => {
  assert.equal(poolHistoryMetadata('NORM_1_0_1').category, '标准寻访')
  assert.equal(poolHistoryMetadata('NORM_6_0_4', 'NORMAL').category, '限定寻访')
  assert.equal(poolHistoryMetadata('CLASSIC_DOUBLE_60_0_3').category, '中坚寻访')
  assert.equal(poolHistoryMetadata('LIMITED_21_0_1').category, '限定寻访')
  assert.equal(poolHistoryMetadata('LINKAGE_65_0_1').category, '联动寻访')
  assert.equal(poolHistoryMetadata('LIMITED_21_0_1', 'NORMAL').category, '标准寻访')
  assert.equal(poolHistoryMetadata('惊奇幻想夜').category, undefined)
  assert.equal(poolHistoryMetadata('UNSUPPORTED_1_0_1').category, undefined)
})
