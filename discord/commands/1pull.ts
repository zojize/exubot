import { randomUUID } from 'node:crypto'
import { sendRecruitmentPack } from '../../server/services/headhunting/command'

/**
 * @name 寻访一次
 * @description 模拟单次寻访
 */
export default defineSlashCommand(async (pool?: string) => {
  describeCommand({ defer: 'public' })
  describeOption(pool, {
    name: '寻访卡池',
    description: '指定单次寻访的卡池名称。',
    autocomplete: searchGachaPool,
  })

  const interaction = useInteraction()!
  const id = interaction.id ?? randomUUID()
  const pack = await pullGacha(interaction.guildId, interaction.user.id, pool, 1, id)
  return sendRecruitmentPack(id, pack)
})
