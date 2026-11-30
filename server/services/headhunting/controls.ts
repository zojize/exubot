import type { APIActionRowComponent, APIButtonComponentWithCustomId } from 'discord.js'
import { ButtonStyle, ComponentType } from 'discord.js'

export type PackView = 'drop' | 'open' | 'summary' | number
export type PackAction = 'open' | 'next' | 'skip'

function controls(view: PackView, count: number): { action: PackAction, label: string }[] {
  if (view === 'drop') {
    return [
      { action: 'open', label: '开包' },
    ]
  }
  if (count === 10 && (view === 'open' || (typeof view === 'number' && view >= 0 && view < 9))) {
    return [
      { action: 'next', label: '→' },
      { action: 'skip', label: 'SKIP' },
    ]
  }
  return []
}

export function packButtons(id: string, view: PackView, count: number, pending?: PackAction): APIActionRowComponent<APIButtonComponentWithCustomId>[] {
  const buttons = controls(view, count).map(({ action, label }): APIButtonComponentWithCustomId => ({
    type: ComponentType.Button,
    style: action === 'skip'
      ? ButtonStyle.Secondary
      : ButtonStyle.Primary,
    custom_id: `hh1:${id}:${view}:${action}`,
    label: action === pending
      ? action === 'open'
        ? '开包中…'
        : '载入中…'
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
  const match = /^hh1:([\w-]{1,40}):(drop|open|[0-8]):(open|next|skip)$/.exec(customId)
  if (!match)
    return
  const [, id, step, action] = match
  const view: PackView = step === 'drop' || step === 'open'
    ? step
    : Number(step)
  return { id: id!, view, action: action as PackAction }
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
