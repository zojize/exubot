import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { bannerName, categoryName, languageFor, operatorName } from '../shared/headhunting/language.ts'

test('Discord locales select English for either region and keep the original language otherwise', () => {
  for (const locale of ['en-US', 'en-GB', 'en'])
    assert.equal(languageFor(locale), 'en')
  for (const locale of [
    'zh-CN',
    'zh-TW',
    'ja',
    null,
    undefined,
  ])
    assert.equal(languageFor(locale), 'zh')
})

test('banner titles retain the CN release date and edition ID in English', () => {
  const sameDay = '中坚寻访 (2026年3月5日)（CLASSIC_71_0_1）'
  assert.equal(bannerName(sameDay, 'zh'), sameDay)
  assert.equal(bannerName(sameDay, 'en'), 'Kernel Headhunting (Mar 5, 2026) [CLASSIC_71_0_1]')
  assert.equal(bannerName('地生五金 (2020年1月16日)', 'en'), 'Earthborn Metals (Jan 16, 2020)')
  assert.equal(bannerName('惊奇幻想夜', 'en'), 'Night of Wonders')
  assert.equal(bannerName('惊奇幻想夜（先行模拟）', 'en'), 'Night of Wonders (Preview)')
  assert.equal(bannerName('新卡池', 'en'), '新卡池')
  assert.equal(categoryName('中坚寻访', 'en'), 'Kernel Headhunting')
  assert.equal(categoryName('标准寻访', 'zh'), '标准寻访')
})

test('every bundled banner has an English title', () => {
  const file = new URL('../data/ArknightsGameResource/gamedata/excel/gacha_table.json', import.meta.url)
  const { gachaPoolClient } = JSON.parse(readFileSync(file, 'utf8'))
  for (const { gachaPoolName } of gachaPoolClient)
    assert.doesNotMatch(bannerName(gachaPoolName, 'en'), /\p{Script=Han}/u, gachaPoolName)
})

test('operators use English codenames, including practice and newly released characters', () => {
  assert.equal(operatorName('char_196_sunbr', '古米', 'zh', 'Гум'), '古米')
  assert.equal(operatorName('char_196_sunbr', '古米', 'en', 'Гум'), 'Gummy')
  assert.equal(operatorName('practice_morpheus', '莫菲丝', 'en'), 'Morpheus')
  assert.equal(operatorName('practice_roland', '罗兰', 'en'), 'Roland')
  assert.equal(operatorName('char_4105_almond', '杏仁', 'en', 'Almond'), 'Almond')
  assert.equal(operatorName('future', '原名', 'en'), '原名')
})
