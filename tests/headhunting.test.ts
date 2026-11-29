import assert from 'node:assert/strict'
import { test } from 'node:test'
import { advancePack, packButtons, readPackButton } from '../server/services/headhunting/controls.ts'

test('opening a single pack ends on its reveal', () => {
  const [open] = packButtons('7', 'drop', 1)[0]!.components
  assert.equal(open!.label, '开包')
  const press = readPackButton(open!.custom_id)!
  assert.deepEqual(press, { id: '7', view: 'drop', action: 'open' })
  const next = advancePack(press.view, press.action, 1)!
  assert.equal(next, 'open')
  assert.deepEqual(packButtons('7', next, 1), [])
})

test('ten-pull steps cover each result once and skip is available at every intermediate position', () => {
  const id = '123456789012345678'
  let view = advancePack('drop', 'open', 10)!
  const ids = new Set<string>()
  for (let index = 0; index < 10; index++) {
    const [next, skip] = packButtons(id, view, 10)[0]!.components
    assert.equal(next!.label, index === 0
      ? '逐一查看'
      : '下一位')
    assert.equal(skip!.label, '跳至寻访结果')
    for (const component of [next!, skip!]) {
      assert.equal(ids.has(component.custom_id), false)
      ids.add(component.custom_id)
      assert.equal(readPackButton(component.custom_id)!.view, view)
    }
    assert.equal(advancePack(view, 'skip', 10), 'summary')
    view = advancePack(view, 'next', 10)!
    assert.equal(view, index)
  }
  assert.deepEqual(packButtons(id, view, 10), [])
  assert.deepEqual(packButtons(id, 'summary', 10), [])
  assert.equal(advancePack('drop', 'skip', 10), undefined)
  assert.equal(advancePack('open', 'next', 1), undefined)
  assert.equal(advancePack(9, 'next', 10), undefined)
  assert.equal(readPackButton('another:button'), undefined)
})
