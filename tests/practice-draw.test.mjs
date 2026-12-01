import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drawPracticeOperator } from '../shared/headhunting/practice-draw.ts'

const table = {
  gachaPoolDetail: {
    detailInfo: {
      availCharInfo: {
        perAvailList: [
          {
            rarityRank: 5,
            charIdList: ['morpheus', 'six'],
          },
          {
            rarityRank: 4,
            charIdList: ['roland', 'almond', 'five'],
          },
          {
            rarityRank: 3,
            charIdList: ['four'],
          },
          {
            rarityRank: 2,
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
  return drawPracticeOperator(state, table, () => {
    assert.ok(values.length, 'No random value provided for draw')
    return values.shift()
  }).charId
}

test('practice draws split the announced rate-ups within each rarity', () => {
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

test('150 consecutive misses guarantee the following six-star, once', () => {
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
