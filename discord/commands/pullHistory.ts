import { historyEmbed } from '../../server/services/headhunting/history'
import { historyPoolChoices, playerHistory } from '../../server/services/headhunting/history-command'
import { languageFor } from '../../shared/headhunting/language'
import { renderHistoryCard } from '../../shared/headhunting/media'

/**
 * @name 寻访记录
 * @description 查看自己的寻访评价、卡池统计和六星记录
 */
export default defineSlashCommand(async (pool?: string) => {
  describeCommand({ defer: 'public' })
  describeOption(pool, {
    name: '寻访卡池',
    description: '按卡池筛选寻访记录',
    autocomplete: historyPoolChoices,
  })

  const interaction = useInteraction()!
  const { locale, t } = useDiscordI18n()
  const history = playerHistory(interaction.guildId, interaction.user.id, pool, languageFor(locale))
  if (!history.total) {
    if (pool !== undefined)
      return t('history.emptyBanner')
    return t(interaction.guildId ? 'history.emptyServer' : 'history.emptyDM')
  }
  const summary = historyEmbed(history)
  try {
    const { member, user } = interaction
    const player = member && 'displayName' in member
      ? member.displayName
      : member?.nick ?? user.displayName
    const attachment = await renderHistoryCard({ ...history, player })
    const description = [
      summary.title,
      summary.description,
      ...summary.fields.map(field => `${field.name}\n${field.value}`),
    ].join('\n').slice(0, 1024)
    return reply.file({ attachment, name: 'pull-history.png', description }).send()
  }
  catch (error) {
    console.error('Pull history image unavailable', error instanceof Error
      ? error.message
      : 'Unknown error')
    return reply(undefined, {
      embeds: [summary],
    })
  }
})
