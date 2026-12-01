import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawSingleFeatureOperator, restoreSingleFeatureGuarantee, supportsSingleFeaturePool } from '../shared/headhunting/single-feature-draw.ts'

const table = {
  gachaPoolDetail: {
    detailInfo: {
      availCharInfo: {
        perAvailList: [
          {
            rarityRank: 5,
            totalPercent: 0.02,
            charIdList: ['morpheus', 'six'],
          },
          {
            rarityRank: 4,
            totalPercent: 0.08,
            charIdList: ['roland', 'almond', 'five'],
          },
          {
            rarityRank: 3,
            totalPercent: 0.5,
            charIdList: ['four'],
          },
          {
            rarityRank: 2,
            totalPercent: 0.4,
            charIdList: ['three'],
          },
        ],
      },
      upCharInfo: {
        perCharList: [
          {
            rarityRank: 5,
            count: 1,
            percent: 0.5,
            charIdList: ['morpheus'],
          },
          {
            rarityRank: 4,
            count: 2,
            percent: 0.25,
            charIdList: ['roland', 'almond'],
          },
        ],
      },
    },
  },
}

function progress(overrides = {}) {
  return {
    counter: 0,
    non6StarCount: 0,
    guarantee5Avail: 1,
    guarantee5Count: 10,
    guarantee6Up6Avail: 1,
    guarantee6Up6Count: 150,
    results: {},
    ...overrides,
  }
}

function draw(state, ...values) {
  return drawSingleFeatureOperator(state, table, () => {
    assert.ok(values.length, 'No random value provided for draw')
    return values.shift()
  }).charId
}

test('single-feature draws split the published rate-ups within each rarity', () => {
  assert.equal(draw(progress(), 0.01, 0.49999, 0), 'morpheus')
  assert.equal(draw(progress(), 0.01, 0.5, 0), 'six')
  assert.equal(draw(progress(), 0.05, 0.49, 0), 'roland')
  assert.equal(draw(progress(), 0.05, 0.49, 0.5), 'almond')
  assert.equal(draw(progress(), 0.05, 0.5, 0), 'five')
  assert.equal(draw(progress(), 0.11, 0), 'four')
  assert.equal(draw(progress(), 0.7, 0), 'three')
})

test('the first ten guarantee preserves a natural six and expires after a five or six', () => {
  const state = progress({ counter: 9 })
  assert.equal(draw(state, 0.9, 0.7, 0), 'five')
  assert.equal(state.guarantee5Avail, 0)
  assert.equal(draw(state, 0.9, 0), 'three')
  assert.equal(draw(progress({ counter: 9 }), 0.01, 0.6, 0), 'six')
})

test('six-star odds increase on draw 51 and reach 100% after 98 misses', () => {
  assert.equal(draw(progress({ non6StarCount: 49 }), 0.039, 0.9, 0), 'five')
  assert.equal(draw(progress({ non6StarCount: 50 }), 0.039, 0.9, 0), 'six')
  const state = progress({ non6StarCount: 98 })
  assert.equal(draw(state, 0.999999, 0.9, 0), 'six')
  assert.equal(state.non6StarCount, 0)
})

test('pulls 150 and 151 may stay three-star, then the next six-star is featured exactly once', () => {
  const state = progress({ counter: 149, guarantee5Avail: 0 })
  assert.equal(draw(state, 0.9, 0), 'three')
  assert.equal(draw(state, 0.9, 0), 'three')
  assert.equal(draw(state, 0, 0), 'morpheus')
  assert.equal(state.guarantee6Up6Avail, 0)
  assert.equal(draw(state, 0, 0.9, 0), 'six')
  assert.equal(state.counter, 153)
  assert.deepEqual(state.results, { three: 2, morpheus: 1, six: 1 })
  const early = progress({ counter: 120 })
  assert.equal(draw(early, 0, 0.1, 0), 'morpheus')
  assert.equal(early.guarantee6Up6Count, 271)
})

test('a six-star on pull 150 can miss the featured operator', () => {
  const state = progress({ counter: 149, guarantee5Avail: 0 })
  assert.equal(draw(state, 0, 0.99, 0), 'six')
  assert.equal(draw(state, 0.9, 0), 'three')
  assert.equal(draw(state, 0, 0), 'morpheus')
  assert.equal(draw(state, 0, 0.99, 0), 'six')
})

test('an early featured pull resets the miss streak without spending the one-shot guarantee', () => {
  const state = progress({ counter: 148, guarantee5Avail: 0 })
  assert.equal(draw(state, 0, 0.1, 0), 'morpheus')
  for (let i = 0; i < 150; i++)
    assert.equal(draw(state, 0, 0.9, 0), 'six')
  assert.equal(draw(state, 0, 0), 'morpheus')
  assert.equal(draw(state, 0, 0.99, 0), 'six')
})

test('legacy single-feature saves recover consecutive misses and keep previously awarded guarantees spent', () => {
  const early = progress({ counter: 170, guarantee6Up6Avail: 0 })
  restoreSingleFeatureGuarantee(early, 1, [20])
  assert.equal(draw(early, 0, 0), 'morpheus')
  assert.equal(draw(early, 0, 0.9, 0), 'six')

  const used = progress({ counter: 301, guarantee6Up6Avail: 0 })
  restoreSingleFeatureGuarantee(used, 1, [150])
  assert.equal(draw(used, 0, 0.9, 0), 'six')

  const aggregates = progress({
    counter: 310,
    non6StarCount: 20,
    guarantee6Up6Count: 0,
    guarantee6Up6Avail: 0,
  })
  restoreSingleFeatureGuarantee(aggregates, 3, [])
  assert.equal(aggregates.guarantee6Up6Count, 440)
  assert.equal(aggregates.guarantee6Up6Avail, 1)

  const uncertainAward = progress({ counter: 190, guarantee6Up6Avail: 0 })
  restoreSingleFeatureGuarantee(uncertainAward, 1, [])
  assert.equal(draw(uncertainAward, 0, 0.9, 0), 'six')
  assert.equal(uncertainAward.guarantee6Up6Avail, 0)

  const knownEarly = progress({ counter: 302, guarantee6Up6Avail: 0 })
  restoreSingleFeatureGuarantee(knownEarly, 3, [20, 149, 150])
  assert.equal(draw(knownEarly, 0, 0), 'morpheus')

  const noFeatured = progress({ counter: 180, guarantee6Up6Count: 0, guarantee6Up6Avail: 0 })
  restoreSingleFeatureGuarantee(noFeatured, 0, [])
  assert.equal(draw(noFeatured, 0, 0), 'morpheus')
})

test('only complete single-feature rosters can enter the picker', () => {
  assert.equal(supportsSingleFeaturePool(table), true)
  const invalid = (mutate) => {
    const copy = structuredClone(table)
    mutate(copy.gachaPoolDetail.detailInfo)
    assert.equal(supportsSingleFeaturePool(copy), false)
  }
  invalid(detail => detail.upCharInfo.perCharList.shift())
  invalid(detail => detail.availCharInfo.perAvailList.splice(1, 1))
  invalid((detail) => {
    detail.availCharInfo.perAvailList[0].charIdList = ['morpheus']
  })
  invalid((detail) => {
    detail.upCharInfo.perCharList[0].charIdList = ['missing']
  })
})
