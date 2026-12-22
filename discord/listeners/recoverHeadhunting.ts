import type { APIMessage, Client } from 'discord.js'
import { ComponentType, Routes } from 'discord.js'
import { packButtons, readPackButton } from '../../server/services/headhunting/controls'
import { activePackEdits, clearPackEdit, findPack, isPendingPackEdit, lockPackEdit, readPackEdits } from '../../server/services/headhunting/packs'

function matchesWaitingRow(message: APIMessage, expected: ReturnType<typeof packButtons>) {
  const row = message.components?.[0]
  const buttons = expected[0]?.components
  if (message.components?.length !== 1 || row?.type !== ComponentType.ActionRow || !buttons || row.components.length !== buttons.length)
    return false
  return buttons.every((button, index) => {
    const actual = row.components[index]
    return actual?.type === ComponentType.Button && 'custom_id' in actual && actual.disabled === true
      && actual.custom_id === button.custom_id && actual.label === button.label && actual.style === button.style
  })
}

async function restorePackEdit(client: Client<true>, edit: ReturnType<typeof readPackEdits>[number]) {
  const { messageId, channelId, buttonId } = edit
  if (activePackEdits.has(messageId) || !isPendingPackEdit(messageId, buttonId))
    return
  const unlock = lockPackEdit(messageId)
  try {
    const button = readPackButton(buttonId)
    const pack = button && findPack(button.id)
    if (button && pack) {
      const route = Routes.channelMessage(channelId, messageId)
      const message = await client.rest.get(route) as APIMessage
      const waiting = packButtons(button.id, button.view, pack.operators.length, { language: button.language, pending: button.action, helperId: button.helperId })
      if (message.author.id === client.user.id && matchesWaitingRow(message, waiting)) {
        await client.rest.patch(route, {
          body: {
            components: packButtons(button.id, button.view, pack.operators.length, { language: button.language, helperId: button.helperId }),
          },
        })
      }
    }
    clearPackEdit(messageId, buttonId)
  }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error
      ? error.code
      : undefined
    if (code === 10003 || code === 10008) // Unknown Channel or Unknown Message.
      clearPackEdit(messageId, buttonId)
    else
      console.error('Could not restore recruitment buttons', messageId, code)
  }
  finally {
    unlock()
  }
}

const recovering = new WeakSet<Client>()
export async function recoverPackEdits(client: Client) {
  if (!client.isReady() || recovering.has(client))
    return
  recovering.add(client)
  let retry = true
  try {
    for (const edit of readPackEdits())
      await restorePackEdit(client, edit)
    retry = readPackEdits().length > 0
  }
  catch (error) {
    console.error('Could not read pending recruitment edits', error instanceof Error
      ? error.message
      : 'Unknown error')
  }
  finally {
    if (retry && client.isReady()) {
      setTimeout(() => {
        recovering.delete(client)
        void recoverPackEdits(client)
      }, 30_000).unref()
    }
    else {
      recovering.delete(client)
    }
  }
}

export default defineListener('clientReady', recoverPackEdits)
