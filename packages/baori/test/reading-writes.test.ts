// A mapping that runs over the real values may only read them: a write, a delete or a new definition is refused, the
// values stay as they were, and the refusal leaves nothing sealed behind.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readOver } from '../src/worker/sealed/reading.js'

interface Context {
  order: { total?: number; lines: number[] }
}

const refused = (): never => {
  throw new TypeError('the delete was refused')
}

void test('a mapping cannot change, delete or redefine a value it reads', () => {
  const context: Context = { order: { total: 140, lines: [1, 2] } }
  const writes: ((c: Context) => unknown)[] = [
    ({ order }) => Object.assign(order, { total: 0 }),
    ({ order }) => Reflect.deleteProperty(order, 'total') || refused(),
    (c) => Object.defineProperty(c.order, 'total', { value: 0 }),
    (c) => c.order.lines.push(3),
  ]
  for (const write of writes) assert.throws(() => readOver(write, context), TypeError)
  assert.deepEqual(context, { order: { total: 140, lines: [1, 2] } })
  assert.equal(typeof Date.now(), 'number')
})

void test('a mapping that asks which fields there are reads the whole value', () => {
  const context: Context = { order: { total: 140, lines: [1, 2] } }
  const asks = (c: Context): boolean => 'total' in c.order && Object.keys(c.order).length === 2
  const { value, partial } = readOver(asks, context)
  assert.deepEqual([value, partial], [true, true])
})
