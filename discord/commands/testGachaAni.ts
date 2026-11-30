import { randomUUID } from 'node:crypto'
import { packButtons } from '../../server/services/headhunting/controls'
import { animationBanner, drawPack } from '../../server/services/headhunting/packs'
import { dropMedia, pullMedia } from '../../shared/headhunting/media'

/**
 * @name 测试寻访动画
 * @description 模拟开包与干员报到
 */
export default defineSlashCommand(async (count?: string) => {
  describeCommand({ defer: 'public' })
  describeOption(count, {
    name: '次数',
    description: '选择寻访一次或十次',
    choices: [
      { name: '寻访一次', value: '1' },
      { name: '寻访十次', value: '10' },
    ],
  })
  const size = count === '10'
    ? 10
    : 1
  const interaction = useInteraction()!
  const id = interaction.id ?? randomUUID()
  const operators = drawPack(id, interaction.user.id, size)
  pullMedia.warm(id, operators)
  try {
    return await reply.file({ attachment: await dropMedia(operators), name: 'headhunting-drop.gif' })
      .send(`${animationBanner} · ${size === 1
        ? '寻访一次'
        : '寻访十次'}`, {
        components: packButtons(id, 'drop', size),
      })
  }
  catch (error) {
    pullMedia.release(id)
    throw error
  }
})
