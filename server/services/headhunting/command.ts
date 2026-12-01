import type { pullGacha } from '../../utils/gacha'
import { dropMedia, pullMedia } from '../../../shared/headhunting/media'
import { practiceBannerUrl } from '../../../shared/headhunting/practice'
import { packButtons } from './controls'

export function packCaption(poolName: string, count: number, counter?: number, practice = false) {
  const heading = `${poolName} · ${count === 1
    ? '寻访一次'
    : '寻访十次'}`
  if (counter === undefined)
    return heading
  if (practice)
    return `${heading}\n非UP干员名单为估算 · [官方卡池图](<${practiceBannerUrl}>)\n先行模拟次数：${counter}`
  return `${heading}\n已寻访次数：${counter}`
}

export async function sendRecruitmentPack(id: string, pack: Awaited<ReturnType<typeof pullGacha>>) {
  if (pack === 'practice-ended')
    return '「惊奇幻想夜」的先行模拟已结束，请重新选择卡池。'
  if (pack === 'practice-unavailable')
    return '「惊奇幻想夜」的先行模拟暂不可用，请重新选择卡池。'
  if (!pack)
    return '未找到指定的寻访卡池，请检查卡池名称是否正确。'
  const { operators, poolName, counter } = pack
  if (!operators.length)
    return '寻访卡池剩余抽取次数已耗尽'

  pullMedia.warm(id, operators)
  try {
    return await reply.file({ attachment: await dropMedia(operators), name: 'headhunting-drop.gif' })
      .send(packCaption(poolName, operators.length, counter, pack.practice), {
        components: packButtons(id, 'drop', operators.length),
      })
  }
  catch (error) {
    pullMedia.release(id)
    throw error
  }
}
