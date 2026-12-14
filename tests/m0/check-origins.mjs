import {strict as assert} from 'node:assert'
import {verifyOrigin} from '../../packages/protocol/src/origin.mts'
let text = ''
for await (const chunk of process.stdin) text += chunk
const samples = JSON.parse(text)
const details = new Map(samples.map(({detail}) => [detail.id, detail]))
for (const {label, detail, expected} of samples) {
  const actual = await verifyOrigin(detail.id, async id => details.get(id))
  assert.equal(actual, expected, label)
  if (detail.forkedFromId) {
    assert.equal(await verifyOrigin(detail.id, async id => id === detail.id ? detail : null), null)
  }
  console.log('OK', label, actual ?? 'excluded')
}
