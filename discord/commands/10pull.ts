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

  const pull = await pullGacha(useInteraction()!.user.id, pool, 10)
  if (!pull)
    return '未找到指定的寻访卡池，请检查卡池名称是否正确。'
  if (!pull.formatted)
    return '寻访卡池剩余抽取次数已耗尽'

  return `本次寻访卡池为：${pull.poolName}
已寻访次数：${pull.executor.state.counter}
${pull.formatted}`
})
