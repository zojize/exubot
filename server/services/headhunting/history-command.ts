import type { AutocompleteInteraction } from 'discord.js'
import type { Language } from '../../../shared/headhunting/language'
import { languageFor, operatorName } from '../../../shared/headhunting/language'
import { practiceOperatorNames } from '../../../shared/headhunting/practice'
import { readCharacters, readHistoryPoolMetadata, readHistoryPoolName } from '../../utils/gacha'
import { gachaScope, getGachaDatabase } from '../../utils/gacha-database'
import { readPullHistory, searchHistoryPools } from './history'

export function historyPoolChoices(query: string, interaction: AutocompleteInteraction) {
  return searchHistoryPools(getGachaDatabase(), {
    guild: gachaScope(interaction.guildId),
    user: interaction.user.id,
  }, readHistoryPoolName, query, languageFor(interaction.locale))
}

export function playerHistory(guildId: string | null, user: string, selection: string | undefined, language: Language) {
  let characters: ReturnType<typeof readCharacters> | undefined
  const db = getGachaDatabase()
  const actor = {
    guild: gachaScope(guildId),
    user,
  }
  function operator(id: string) {
    const practice = practiceOperatorNames[id]
    const character = practice
      ? undefined
      : (characters ??= readCharacters())[id]
    return {
      name: operatorName(id, practice ?? character?.name ?? id, language, character?.appellation),
      rarity: character?.rarity,
    }
  }
  // Read the pool counters and their receipts from the same SQLite snapshot.
  db.exec('BEGIN')
  try {
    return readPullHistory(db, actor, readHistoryPoolName, operator, selection, readHistoryPoolMetadata, language)
  }
  finally {
    db.exec('END')
  }
}
