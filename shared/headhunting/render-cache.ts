import type { Buffer } from 'node:buffer'
import type { Language } from './language'
import { performance } from 'node:perf_hooks'

export interface HeadhuntingOperator {
  id: string
  rarity: number
  featured?: boolean | null
  classic?: boolean
  copiesBefore: number
  seed: number
}

export type MediaStage = 'open' | 'operator' | 'summary'
type Render = (operators: readonly HeadhuntingOperator[], stage: MediaStage, index: number, language: Language) => Promise<Buffer>

interface Result {
  file: Buffer
  renderMs: number
}
interface Job {
  key: string
  pack: string
  priority: number
  running: boolean
  run: () => Promise<Buffer>
  result: ReturnType<typeof Promise.withResolvers<Result>>
}

export class PullMediaCache {
  private readonly jobs = new Map<string, Job>()
  private readonly ready = new Map<string, Result & { expires: number }>()
  private readonly render: Render
  private readonly cacheBytes: number
  private readonly maxJobs: number
  private bytes = 0
  private active = 0

  constructor(render: Render, { cacheBytes = 128 * 1024 * 1024, maxJobs = 48 } = {}) {
    this.render = render
    this.cacheBytes = cacheBytes
    this.maxJobs = maxJobs
  }

  warm(pack: string, ops: readonly HeadhuntingOperator[], language: Language = 'zh', fromIndex?: number) {
    const prepare = (stage: MediaStage, index: number, priority: number) => {
      void this.queue(pack, ops, stage, index, language, priority).catch(() => {
        // A later click retries a failed or evicted prefetch.
      })
    }
    if (fromIndex === undefined)
      prepare('open', 0, 1)
    if (ops.length !== 10)
      return
    const first = fromIndex ?? 0
    if (first < ops.length)
      prepare('operator', first, 2)
    prepare('summary', 0, 3)
    for (let i = first + 1; i < ops.length; i++)
      prepare('operator', i, 4 + i - first)
  }

  async get(pack: string, ops: readonly HeadhuntingOperator[], stage: MediaStage, language: Language = 'zh', index = 0) {
    const key = this.key(pack, stage, index, language)
    const ready = this.cached(key)
    if (ready)
      return { ...ready, source: 'ready' as const }
    const source = this.jobs.has(key)
      ? 'pending'
      : 'cold'
    const result = await this.queue(pack, ops, stage, index, language, 0)
    return { ...result, source }
  }

  release(pack: string) {
    for (const key of this.ready.keys()) {
      if (key.startsWith(`${pack}:`))
        this.forget(key)
    }
    for (const job of this.jobs.values()) {
      if (job.pack === pack) {
        this.jobs.delete(job.key)
        if (!job.running)
          job.result.reject(new Error('Headhunting pack closed'))
      }
    }
  }

  private key(pack: string, stage: MediaStage, index: number, language: Language) {
    return `${pack}:${language}:${stage}:${index}`
  }

  private cached(key: string) {
    const item = this.ready.get(key)
    if (item && item.expires < Date.now()) {
      this.forget(key)
      return
    }
    return item
  }

  private forget(key: string) {
    this.bytes -= this.ready.get(key)!.file.length
    this.ready.delete(key)
  }

  private queue(pack: string, ops: readonly HeadhuntingOperator[], stage: MediaStage, index: number, language: Language, priority: number): Promise<Result> {
    const key = this.key(pack, stage, index, language)
    const ready = this.cached(key)
    if (ready)
      return Promise.resolve(ready)
    const pending = this.jobs.get(key)
    if (pending) {
      if (priority < pending.priority) {
        pending.priority = priority
        this.pump()
      }
      return pending.result.promise
    }
    if (this.jobs.size >= this.maxJobs) {
      let leastUrgent: Job | undefined
      for (const job of this.jobs.values()) {
        if (!job.running && job.priority > priority && (!leastUrgent || job.priority >= leastUrgent.priority))
          leastUrgent = job
      }
      if (!leastUrgent)
        return Promise.reject(new Error('Headhunting renderer queue is full'))
      this.jobs.delete(leastUrgent.key)
      leastUrgent.result.reject(new Error('Headhunting prefetch superseded'))
    }
    const result = Promise.withResolvers<Result>()
    this.jobs.set(key, {
      key,
      pack,
      priority,
      running: false,
      run: () => this.render(ops, stage, index, language),
      result,
    })
    this.pump()
    return result.promise
  }

  private pump() {
    while (this.active < 2) {
      let next: Job | undefined
      for (const job of this.jobs.values()) {
        if (!job.running && (!next || job.priority < next.priority))
          next = job
      }
      // Distant speculative cards use one lane, leaving room for the next actual click.
      if (!next || (next.priority >= 4 && this.active > 0))
        return
      next.running = true
      this.active++
      void this.execute(next)
    }
  }

  private async execute(job: Job) {
    const start = performance.now()
    try {
      const file = await job.run()
      const result = {
        file,
        renderMs: Math.round(performance.now() - start),
      }
      if (this.jobs.get(job.key) === job && file.length <= this.cacheBytes) {
        while (this.bytes + file.length > this.cacheBytes)
          this.forget(this.ready.keys().next().value!)
        this.ready.set(job.key, { ...result, expires: Date.now() + 15 * 60_000 })
        this.bytes += file.length
      }
      job.result.resolve(result)
    }
    catch (error) {
      job.result.reject(error)
    }
    finally {
      if (this.jobs.get(job.key) === job)
        this.jobs.delete(job.key)
      this.active--
      this.pump()
    }
  }
}
