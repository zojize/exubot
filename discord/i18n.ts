export default defineDiscordI18n({
  fallbackLocale: 'zh',
  messages: {
    zh: {
      dice: '投掷了 {count} 个骰子，结果是：{result}',
      diceFailed: '骰子动画生成失败，请重试。',
      unavailable: '这个卡池选项不可用，请重新选择寻访卡池。',
      missing: '未找到指定的寻访卡池，请检查卡池名称是否正确。',
      exhausted: '这个卡池的寻访次数已用完。',
      history: {
        emptyBanner: '你在这个卡池还没有寻访记录。',
        emptyServer: '你在此服务器还没有寻访记录。',
        emptyDM: '你在私信中还没有寻访记录。',
      },
    },
    en: {
      dice: 'Rolled one die and got {result}. | Rolled {count} dice and got {result}.',
      diceFailed: 'Couldn’t animate the dice roll. Please try again.',
      unavailable: 'This banner is no longer available. Choose another banner.',
      missing: 'Banner not found. Check the name or choose a suggestion.',
      exhausted: 'You’ve used all the pulls on this banner.',
      history: {
        emptyBanner: 'You haven’t pulled on this banner yet.',
        emptyServer: 'You haven’t made any pulls in this server yet.',
        emptyDM: 'You haven’t made any pulls in direct messages yet.',
      },
    },
  },
})
