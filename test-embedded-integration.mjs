import assert from 'node:assert/strict'
import {createVirtualMcu} from './dist/virtual-mcu.mjs'
import {createLab, presets} from './dist/embedded-app.mjs'

const lab = createLab(createVirtualMcu)
const inputs = (code = 0) => ({
  digital: Array.from({length: 8}, (_, i) => Boolean(code & (1 << i))),
  analog: [code / 310, 0, 1.65, 3.3]
})

function apply(program) {
  const text = JSON.stringify(program, null, 2)
  const initial = lab.apply(text)
  assert.equal(initial.timeMs, 0)
  assert.deepEqual(lab.trace(), {program, frames: []})
  return initial
}

function checkDigital(state, expected) {
  const pin = state.pins[7]
  assert.equal(pin.mode, 'output')
  assert.equal(pin.duty, null)
  assert.ok([0, 1, false, true].includes(pin.level))
  assert.equal(Number(pin.level), expected, 'D7 at ' + state.timeMs + ' ms')
  assert.equal(state.registers[1], expected)
}

const blink = apply(presets.blink)
for (let t = 1; t <= 501; t++) {
  const state = lab.advance(inputs(t), 1)
  assert.equal(state.timeMs, t)
  checkDigital(state, t <= 250 || t === 501 ? 1 : 0)
}
const retained = lab.trace().frames
assert.equal(retained.length, 500)
retained.forEach(({timeMs, inputs: actual}, i) => {
  assert.equal(timeMs, i + 2)
  assert.deepEqual(actual, inputs(i + 2))
})
assert.deepEqual(lab.reset(), blink)
assert.deepEqual(lab.trace().frames, [])
console.log('Blink PASS — D7 high 1–250 ms, low 251–500, high 501. Trace retained ticks 2–501.')

function checkSamples(name, cases) {
  const initial = apply(presets[name])
  const serial = []
  let state
  for (const [code, output] of cases) {
    const timeMs = serial.length * 20
    const event = {timeMs, value: name === 'knob' ? code : output}
    serial.push(event)
    // Change the input immediately after sampling. It must wait for the next read.
    for (let offset = 0; offset < 20; offset++) {
      state = lab.advance(inputs(offset ? 1023 - code : code), 1)
      assert.equal(state.timeMs, timeMs + offset + 1)
      assert.deepEqual(state.registers.slice(0, 2), [code, output])
      assert.deepEqual(state.serial, serial)
      assert.deepEqual(lab.trace().frames.at(-1).serial, offset ? [] : [event])
      if (name === 'knob') {
        assert.equal(state.pins[3].mode, 'output')
        assert.equal(state.pins[3].duty, output)
      } else {
        checkDigital(state, output)
      }
    }
  }

  const saved = structuredClone(lab.trace())
  if (name === 'knob') {
    const highCounts = cases.map((_, i) => {
      const levels = saved.frames.slice(i * 20, i * 20 + 20).map(f => f.pins[3].level)
      assert.ok(levels.every(x => [0, 1, false, true].includes(x)))
      assert.deepEqual(levels.slice(0, 10), levels.slice(10))
      return levels.filter(Boolean).length
    })
    const [low, middle, high] = [highCounts[0], highCounts[2], highCounts[4]]
    assert.ok(low > 0 && low < middle && middle < high && high <= 20)
    console.log('D3 PWM PASS — high samples per 20 ms for duties 32/128/240:', low, middle, high)
  }

  // Follow the editor's validate/save path and replay each constant-input span.
  const source = JSON.stringify(saved.program, null, 2)
  lab.validate(source)
  assert.deepEqual(lab.trace(), saved)
  assert.deepEqual(lab.apply(JSON.stringify(JSON.parse(source))), initial)
  let replay
  for (let start = 0; start < saved.frames.length; start += 20) {
    for (const [offset, count] of [[0, 1], [1, 7], [8, 12]]) {
      const frame = saved.frames[start + offset]
      replay = lab.advance(frame.inputs, count)
    }
  }
  assert.deepEqual(replay, state)
  assert.deepEqual(lab.trace(), saved)
  console.log(name, 'PASS —', cases.length, 'samples at 20 ms intervals,', state.timeMs,
    'identical ticks after JSON round trip and 1/7/12 ms replay')
}

checkSamples('knob', [[0, 32], [340, 32], [341, 128], [681, 128], [682, 240], [1023, 240]])
checkSamples('hysteresis', [
  [349, 0], [500, 0], [700, 0], [701, 1], [700, 1], [500, 1], [350, 1], [349, 0]
])

const initial = apply(presets.knob)
const sample = inputs(341)
lab.advance(sample, 20)
sample.analog[0] = 0
assert.deepEqual(lab.trace().frames[0].inputs, inputs(341))
const before = structuredClone(lab.trace())
const invalid = [
  () => lab.apply('{'),
  () => lab.apply(JSON.stringify({schema: 'aura-mcu-v1', instructions: [{op: 'unknown'}]})),
  ...[0, 101, 1.5].map(n => () => lab.advance(inputs(), n)),
  ...[NaN, Infinity, -0.01, 3.31].map(v =>
    () => lab.advance({...inputs(), analog: [v, 0, 0, 0]}, 1)),
  () => lab.advance({...inputs(), analog: [0, 0, 0]}, 1),
  () => lab.advance({...inputs(), digital: Array(8).fill(0)}, 1),
  () => lab.advance({...inputs(), digital: Array(7).fill(false)}, 1)
]
for (const attempt of invalid) {
  assert.throws(attempt)
  assert.deepEqual(lab.trace(), before)
}
const control = createLab(createVirtualMcu)
control.apply(JSON.stringify(presets.knob))
control.advance(inputs(341), 20)
assert.deepEqual(lab.advance(inputs(682), 100), control.advance(inputs(682), 100))
assert.deepEqual(lab.trace(), control.trace())
assert.deepEqual(lab.reset(), initial)
console.log('Validation PASS —', invalid.length, 'rejections preserved program, trace and next 100 ticks')

apply({schema: 'aura-mcu-v1', instructions: [{op: 'jump', target: 0}]})
const fault = structuredClone(lab.advance(inputs(), 100))
assert.equal(fault.status, 'fault')
assert.ok(fault.fault)
const stopped = structuredClone(lab.trace())
assert.equal(stopped.frames.length, 1)
assert.deepEqual(lab.advance(inputs(700), 100), fault)
assert.deepEqual(lab.trace(), stopped)
console.log('Budget fault PASS — 1 frame, 0 additional ticks on retry')
