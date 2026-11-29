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

  const pull = await pullGacha(useInteraction()!.user.id, pool, 1)
  if (!pull)
    return '未找到指定的寻访卡池，请检查卡池名称是否正确。'
  if (!pull.formatted)
    return '寻访卡池剩余抽取次数已耗尽'

  return `本次寻访卡池为：${pull.poolName}
已寻访次数：${pull.executor.state.counter}
你抽到了：${pull.formatted}`
})
