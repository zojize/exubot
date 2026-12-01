import { randomUUID } from 'node:crypto'
import { sendRecruitmentPack } from '../../server/services/headhunting/command'

/**
 * @name 寻访十次
 * @description 模拟十连寻访
 */
export default defineSlashCommand(async (pool?: string) => {
  describeCommand({ defer: 'public' })
  describeOption(pool, {
    name: '寻访卡池',
    description: '指定十连寻访的卡池名称。',
    autocomplete: searchGachaPool,
  })

  const interaction = useInteraction()!
  const id = interaction.id ?? randomUUID()
  const pack = await pullGacha(interaction.guildId, interaction.user.id, pool, 10, id)
  return sendRecruitmentPack(id, pack)
})
