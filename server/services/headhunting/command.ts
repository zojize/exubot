import type { Language } from '../../../shared/headhunting/language'
import type { HeadhuntingOperator } from '../../../shared/headhunting/media'
import type { pullGacha } from '../../utils/gacha'
import { bannerName, languageFor, operatorName } from '../../../shared/headhunting/language'
import { dropMedia, pullMedia } from '../../../shared/headhunting/media'
import { practiceOperatorNames } from '../../../shared/headhunting/practice'
import { readCharacters } from '../../utils/gacha'
import { packButtons } from './controls'

export function packCaption(poolName: string, count: number, language: Language, counter?: number) {
  const banner = bannerName(poolName, language)
  const single = count === 1
  const label = language === 'en'
    ? single ? 'Single pull' : 'Ten pulls'
    : single ? '寻访一次' : '寻访十次'
  const heading = `${banner} — ${label}`
  if (counter === undefined)
    return heading
  return language === 'en'
    ? `${heading}\nBanner pulls: ${counter}`
    : `${heading}\n已寻访次数：${counter}`
}

export function displayOperators(operators: HeadhuntingOperator[], language: Language) {
  const characters = readCharacters()
  return operators.map((op) => {
    const character = characters[op.id]
    const fallback = practiceOperatorNames[op.id] ?? character?.name ?? op.id
    return {
      ...op,
      name: operatorName(op.id, fallback, language, character?.appellation),
    }
  })
}

export async function sendRecruitmentPack(id: string, pack: Awaited<ReturnType<typeof pullGacha>>) {
  const { t, locale } = useDiscordI18n()
  if (pack === 'banner-unavailable')
    return t('unavailable')
  if (!pack)
    return t('missing')
  const { operators, poolName, counter } = pack
  if (!operators.length)
    return t('exhausted')

  const language = languageFor(locale)
  pullMedia.warm(id, displayOperators(operators, language), language)
  try {
    return await reply.file({ attachment: await dropMedia(operators), name: 'headhunting-drop.gif' })
      .send(packCaption(poolName, operators.length, language, counter), {
        components: packButtons(id, 'drop', operators.length, { language }),
      })
  }
  catch (error) {
    pullMedia.release(id)
    throw error
  }
}
