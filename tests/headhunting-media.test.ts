import type { HeadhuntingOperator, MediaStage } from '../shared/headhunting/render-cache.ts'
import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { PullMediaCache } from '../shared/headhunting/render-cache.ts'

const one = [
  {
    id: 'one',
    rarity: 4,
    copiesBefore: 0,
    seed: 42,
  },
]
const ten = Array.from({ length: 10 }, (_, i) => ({ ...one[0]!, seed: i }))

function harness(cacheBytes = 128 * 1024 * 1024, maxJobs = 48) {
  const started: string[] = []
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<Buffer>>>()
  const render = (ops: readonly HeadhuntingOperator[], stage: MediaStage, index: number) => {
    const key = [ops[0]!.id, stage, index].join(':')
    const gate = Promise.withResolvers<Buffer>()
    gates.set(key, gate)
    started.push(key)
    return gate.promise
  }
  const cache = new PullMediaCache(render, { cacheBytes, maxJobs })
  return { cache, started, gates }
}

test('the initial draw warms the open and first GIF and shares work with an early click', async () => {
  const { cache, started, gates } = harness()
  cache.warm('draw', ten)
  await setImmediate()
  assert.deepEqual(started, ['one:open:0', 'one:operator:0'])
  const firstClick = cache.get('draw', ten, 'open')
  const duplicate = cache.get('draw', ten, 'open')
  gates.get('one:open:0')!.resolve(Buffer.from('open'))
  assert.equal((await firstClick).source, 'pending')
  assert.equal((await duplicate).file.toString(), 'open')
  const again = await cache.get('draw', ten, 'open')
  assert.equal(again.source, 'ready')
  assert.equal(again.file.toString(), 'open')
  assert.equal(started.filter(k => k === 'one:open:0').length, 1)
  cache.release('draw')
})

test('a cold click jumps ahead of speculative work and a failed warm can retry', async () => {
  const { cache, started, gates } = harness()
  cache.warm('draw', ten)
  const next = cache.get('new', [
    { ...one[0]!, id: 'other' },
  ], 'open')
  await setImmediate()
  assert.equal(started.length, 2)
  gates.get('one:open:0')!.resolve(Buffer.from('open'))
  await setImmediate()
  assert.equal(started[2], 'other:open:0')
  gates.get('other:open:0')!.resolve(Buffer.from('other'))
  assert.equal((await next).source, 'cold')
  gates.get('one:operator:0')!.reject(new Error('encode interrupted'))
  await setImmediate()
  const retried = cache.get('draw', ten, 'operator', 'zh', 0)
  await setImmediate()
  gates.get('one:operator:0')!.resolve(Buffer.from('first'))
  assert.equal((await retried).file.toString(), 'first')
  assert.equal(started.filter(k => k === 'one:operator:0').length, 2)
  cache.release('draw')
})

test('finishing a pack discards pending prefetches and cached GIFs respect a byte budget', async () => {
  const { cache, started, gates } = harness(5)
  cache.warm('draw', ten)
  await setImmediate()
  cache.release('draw')
  gates.get('one:open:0')!.resolve(Buffer.from('old'))
  gates.get('one:operator:0')!.resolve(Buffer.from('old'))
  await setImmediate()
  assert.equal(started.length, 2)
  const a = cache.get('first', one, 'open')
  await setImmediate()
  gates.get('one:open:0')!.resolve(Buffer.from('1234'))
  await a
  const b = cache.get('second', [
    { ...one[0]!, id: 'other' },
  ], 'open')
  await setImmediate()
  gates.get('other:open:0')!.resolve(Buffer.from('abcd'))
  await b
  assert.equal((await cache.get('second', one, 'open')).source, 'ready')
  const again = cache.get('first', one, 'open')
  await setImmediate()
  gates.get('one:open:0')!.resolve(Buffer.from('new'))
  assert.equal((await again).source, 'cold')
})

test('foreground work can displace a queued prefetch and use the reserved lane', async () => {
  const { cache, started, gates } = harness(200, 4)
  cache.warm('first', ten)
  const ops = [
    { ...one[0]!, id: 'clicked' },
  ]
  const clicked = cache.get('second', ops, 'open')
  gates.get('one:open:0')!.resolve(Buffer.from('open'))
  await setImmediate()
  assert.equal(started[2], 'clicked:open:0')
  gates.get('clicked:open:0')!.resolve(Buffer.from('clicked'))
  assert.equal((await clicked).source, 'cold')
  gates.get('one:operator:0')!.resolve(Buffer.from('first'))
  await setImmediate()
  gates.get('one:summary:0')!.resolve(Buffer.from('summary'))
  await setImmediate()

  cache.warm('first', ten, 'zh', 1)
  gates.get('one:operator:1')!.resolve(Buffer.from('second'))
  await setImmediate()
  assert.ok(started.includes('one:operator:2'))
  assert.ok(!started.includes('one:operator:3'))
  const direct = cache.get('first', ten, 'operator', 'zh', 3)
  assert.equal(started.at(-1), 'one:operator:3')
  gates.get('one:operator:3')!.resolve(Buffer.from('third'))
  assert.equal((await direct).source, 'pending')
  cache.release('first')
})

test('cache entries and queued renders are isolated by language', async () => {
  const cache = new PullMediaCache(async (_, _stage, _index, language) => Buffer.from(language))
  cache.warm('same', one, 'zh')
  const english = await cache.get('same', one, 'open', 'en')
  const chinese = await cache.get('same', one, 'open', 'zh')
  assert.equal(english.file.toString(), 'en')
  assert.equal(chinese.file.toString(), 'zh')
  assert.equal((await cache.get('same', one, 'open', 'en')).source, 'ready')
  cache.release('same')
  assert.equal((await cache.get('same', one, 'open', 'zh')).source, 'cold')
})
