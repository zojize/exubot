import type { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

export interface HeadhuntingOperator {
  id: string
  rarity: number
  copiesBefore: number
  seed: number
}

type Stage = 'open' | 'operator' | 'summary'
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
const assets = resolve(process.env.EXUBOT_HEADHUNTING_ASSETS || join(root, 'data/headhunting'))
const worker = join(root, 'headhunting')
const managedPython = join(worker, 'python3')
const python = process.env.EXUBOT_HEADHUNTING_PYTHON || (existsSync(managedPython)
  ? managedPython
  : 'python3')

// Each renderer also starts FFmpeg. Limit concurrent encodes per bot process.
const lanes: Promise<void>[] = [
  Promise.resolve(),
  Promise.resolve(),
]
let nextLane = 0

export function dropMedia(operators: readonly HeadhuntingOperator[]): Promise<Buffer> {
  const tier = Math.max(...operators.map(op => op.rarity))
  if (![3, 4, 5, 6].includes(tier))
    throw new RangeError('Unknown headhunting rarity')
  return readFile(join(assets, 'bag', `drop-${tier}.gif`))
}

async function render(operators: readonly HeadhuntingOperator[], stage: Stage, index: number) {
  const dir = await mkdtemp(join(tmpdir(), 'exubot-headhunting-'))
  try {
    const spec = join(dir, 'draw.json')
    const movie = join(dir, 'recruitment.mp4')
    await writeFile(spec, JSON.stringify({ operators, stage, index }))
    await run(python, [
      join(worker, 'render.py'),
      movie,
      spec,
    ], {
      timeout: 90_000,
      env: { ...process.env, EXUBOT_HEADHUNTING_ASSETS: assets, PYTHONDONTWRITEBYTECODE: '1' },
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

export function renderPullMedia(operators: readonly HeadhuntingOperator[], stage: Stage, index = 0): Promise<Buffer> {
  const lane = nextLane
  nextLane = (lane + 1) % lanes.length
  const result = lanes[lane]!.then(() => render(operators, stage, index))
  lanes[lane] = result.then(() => {}, () => {})
  return result
}
