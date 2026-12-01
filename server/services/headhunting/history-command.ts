import type { AutocompleteInteraction } from 'discord.js'
import { practiceOperatorNames } from '../../../shared/headhunting/practice'
import { readCharacters, readHistoryPoolMetadata, readHistoryPoolName } from '../../utils/gacha'
import { gachaScope, getGachaDatabase } from '../../utils/gacha-database'
import { readPullHistory, searchHistoryPools } from './history'

export function historyPoolChoices(query: string, interaction: AutocompleteInteraction) {
  return searchHistoryPools(getGachaDatabase(), {
    guild: gachaScope(interaction.guildId),
    user: interaction.user.id,
  }, readHistoryPoolName, query)
}

export function playerHistory(guildId: string | null, user: string, selection?: string) {
  let characters: ReturnType<typeof readCharacters> | undefined
  const db = getGachaDatabase()
  const actor = {
    guild: gachaScope(guildId),
    user,
  }
  function operator(id: string) {
    const name = practiceOperatorNames[id]
    if (name)
      return { name }
    return (characters ??= readCharacters())[id]
  }
  // Read the pool counters and their receipts from the same SQLite snapshot.
  db.exec('BEGIN')
  try {
    return readPullHistory(db, actor, readHistoryPoolName, operator, selection, readHistoryPoolMetadata)
  }
  finally {
    db.exec('END')
  }
}
