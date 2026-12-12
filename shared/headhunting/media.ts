import type { Buffer } from 'node:buffer'
import type { Language } from './language'
import type { HeadhuntingOperator, MediaStage } from './render-cache'
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { PullMediaCache } from './render-cache'

export type { HeadhuntingOperator } from './render-cache'

const run = promisify(execFile)
const limit = 8 * 1024 * 1024

function releaseRoot() {
  if (process.env.EXUBOT_HEADHUNTING_ROOT)
    return resolve(process.env.EXUBOT_HEADHUNTING_ROOT)
  const entry = process.argv[1]
  if (entry && existsSync(entry)) {
    const server = dirname(realpathSync(entry))
    if (basename(server) === 'server' && basename(dirname(server)) === '.output')
      return dirname(dirname(server))
  }
  return process.cwd()
}

const root = releaseRoot()
const bundledAssets = resolve(process.env.EXUBOT_HEADHUNTING_ASSETS || join(root, 'data/headhunting'))
const practiceAssets = resolve(process.env.EXUBOT_HEADHUNTING_PRACTICE_ASSETS || join(root, 'data/headhunting-practice'))
const catalogPointer = resolve(process.env.EXUBOT_CN_STORE || 'data/catalog', 'current')

export function currentCatalogDirectory(): string | undefined {
  try {
    return realpathSync(catalogPointer)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw error
  }
}

export function headhuntingAssets() {
  return currentCatalogDirectory() ?? bundledAssets
}

export function practiceMediaReady() {
  const files = [
    'practice_morpheus-figure.png',
    'practice_morpheus-title.png',
    'practice_roland-figure.png',
    'practice_roland-title.png',
  ]
  return files.every(file => existsSync(join(practiceAssets, file)))
}

const worker = join(root, 'headhunting')
const managedPython = join(worker, 'python3')
const python = process.env.EXUBOT_HEADHUNTING_PYTHON || (existsSync(managedPython)
  ? managedPython
  : 'python3')

export function dropMedia(operators: readonly HeadhuntingOperator[]): Promise<Buffer> {
  const tier = Math.max(...operators.map(op => op.rarity))
  if (![3, 4, 5, 6].includes(tier))
    throw new RangeError('Unknown headhunting rarity')
  return readFile(join(headhuntingAssets(), 'bag', `drop-${tier}.gif`))
}

function rendererEnvironment() {
  return {
    ...process.env,
    EXUBOT_HEADHUNTING_ASSETS: headhuntingAssets(),
    EXUBOT_HEADHUNTING_PRACTICE_ASSETS: practiceAssets,
    PYTHONDONTWRITEBYTECODE: '1',
  }
}

export async function renderHistoryCard(report: { player: string }) {
  const job = run(python, [
    join(worker, 'history_card.py'),
  ], {
    encoding: 'buffer',
    env: rendererEnvironment(),
    timeout: 10_000,
    maxBuffer: limit,
  })
  const [{ stdout }] = await Promise.all([
    job,
    pipeline(Readable.from([
      JSON.stringify(report),
    ]), job.child.stdin!),
  ])
  if (stdout.toString('hex', 0, 8) !== '89504e470d0a1a0a')
    throw new Error('Pull history renderer returned an invalid PNG')
  return stdout
}

async function render(operators: readonly HeadhuntingOperator[], stage: MediaStage, index: number, language: Language) {
  const dir = await mkdtemp(join(tmpdir(), 'exubot-headhunting-'))
  try {
    const spec = join(dir, 'draw.json')
    const movie = join(dir, 'recruitment.gif')
    await writeFile(spec, JSON.stringify({ operators, stage, index, language }))
    await run(python, [
      join(worker, 'render.py'),
      movie,
      spec,
    ], {
      timeout: 90_000,
      env: rendererEnvironment(),
    })
    const file = await readFile(movie)
    if (!file.length || file.length > limit)
      throw new RangeError('Recruitment movie is outside the Discord attachment size limit')
    return file
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export const pullMedia = new PullMediaCache(render)
