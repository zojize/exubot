import type { APIActionRowComponent, APIButtonComponentWithCustomId } from 'discord.js'
import type { Language } from '../../../shared/headhunting/language'
import { ButtonStyle, ComponentType } from 'discord.js'

export type PackView = 'drop' | 'open' | 'summary' | number
export type PackAction = 'open' | 'next' | 'skip'

function controls(view: PackView, count: number, language: Language = 'zh'): { action: PackAction, label: string }[] {
  if (view === 'drop') {
    return [
      {
        action: 'open',
        label: language === 'en'
          ? 'Open pack'
          : '开包',
      },
    ]
  }
  if (count === 10 && (view === 'open' || (typeof view === 'number' && view >= 0 && view < 9))) {
    return [
      { action: 'next', label: '→' },
      {
        action: 'skip',
        label: language === 'en'
          ? 'Skip'
          : 'SKIP',
      },
    ]
  }
  return []
}

interface PackButtonOptions {
  language?: Language
  pending?: PackAction
  helperId?: string
}

export function packButtons(id: string, view: PackView, count: number, { pending, helperId, language = 'zh' }: PackButtonOptions = {}): APIActionRowComponent<APIButtonComponentWithCustomId>[] {
  // Discord persists the opener with the new controls in the same edit as the reveal.
  const helperSuffix = helperId
    ? `:${helperId}`
    : ''
  // The message keeps the original player's language across helpers and restarts.
  const prefix = language === 'en'
    ? 'hh1-en'
    : 'hh1'
  const waiting = language === 'en'
    ? { open: 'Opening…', load: 'Loading…' }
    : { open: '开包中…', load: '载入中…' }
  const buttons = controls(view, count, language).map(({ action, label }): APIButtonComponentWithCustomId => ({
    type: ComponentType.Button,
    style: action === 'skip'
      ? ButtonStyle.Secondary
      : ButtonStyle.Primary,
    custom_id: `${prefix}:${id}:${view}:${action}${helperSuffix}`,
    label: action === pending
      ? action === 'open'
        ? waiting.open
        : waiting.load
      : label,
    disabled: pending !== undefined,
  }))
  return buttons.length
    ? [
        { type: ComponentType.ActionRow, components: buttons },
      ]
    : []
}

export function readPackButton(customId: string) {
  const match = /^hh1(-en)?:([\w-]{1,40}):(drop|open|[0-8]):(open|next|skip)(?::(\d{1,20}))?$/.exec(customId)
  if (!match)
    return
  const [, english, id, step, action, helperId] = match
  if (step === 'drop' && helperId)
    return
  const view: PackView = step === 'drop' || step === 'open'
    ? step
    : Number(step)
  return {
    id: id!,
    language: english ? 'en' as const : 'zh' as const,
    view,
    action: action as PackAction,
    helperId,
  }
}

export function advancePack(view: PackView, action: PackAction, count: number): PackView | undefined {
  if (!controls(view, count).some(button => button.action === action))
    return
  if (action === 'open')
    return 'open'
  if (action === 'skip')
    return 'summary'
  return typeof view === 'number'
    ? view + 1
    : 0
}
