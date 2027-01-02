import assert from 'node:assert/strict'
import {test} from 'node:test'
import {dependencies, lab} from './dist/perception-app.mjs'

const zero = {
  seed: 42, noiseStdM: 0, quantizationM: 0, dropoutProbability: 0,
  periodTicks: 24, latencyTicks: 0
}
const delayed = {...zero, periodTicks: 48, latencyTicks: 72}

function checkTimeline(engine) {
  const {config, frame} = engine.load()
  assert.deepEqual(JSON.parse(engine.json()), {config, frame})
  assert.ok(Math.abs(engine.step().frame.time - .1) < 1e-9)
  assert.deepEqual(engine.setSensor(zero).frame, frame)
  engine.step()
  assert.deepEqual(engine.reset().frame, frame)

  let state = engine.setSensor(delayed)
  for (const tick of [0, 24, 48]) {
    assert.equal(state.tick, tick)
    assert.equal(state.sample.captured, tick !== 24)
    assert.equal(state.frame, null)
    assert.throws(() => engine.json(), /Waiting/)
    state = engine.step()
  }
  assert.deepEqual(state.frame, frame)
  assert.deepEqual(JSON.parse(engine.json()), {
    config, settings: {...delayed, maxRange: config.maxRange},
    tick: 72, captureTick: 0, deliveryTick: 72, frame
  })
  assert.deepEqual(engine.step().frame, frame)
  const saved = engine.json()
  for (const bad of [{seed: -1}, {periodTicks: 25}, {latencyTicks: 12},
    {noiseStdM: NaN}, {dropoutProbability: 2}, {quantizationM: .11}]) {
    assert.throws(() => engine.setSensor({...zero, ...bad}))
    assert.equal(engine.json(), saved)
  }
  assert.throws(() => engine.apply({...config, width: 97}))
  assert.equal(engine.json(), saved)
  const next = engine.step()
  assert.equal(next.tick, 120)
  assert.equal(next.sample.delivered.captureTick, 48)
  assert.equal(next.sample.delivered.deliveryTick, 120)
  assert.ok(Math.abs(next.frame.time - .2) < 1e-9)
  const camera = {...config, maxRange: 3}
  const changed = engine.apply(camera)
  assert.equal(changed.tick, 0)
  assert.equal(changed.settings.maxRange, 3)
  assert.equal(changed.frame, null)
  assert.equal(engine.step().frame, null)
  const loaded = engine.load()
  assert.deepEqual(loaded.config, camera)
  assert.equal(loaded.tick, 0)
  assert.equal(loaded.frame, null)
  const ideal = engine.setSensor(null)
  assert.equal(ideal.frame.time, 0)
  assert.deepEqual(JSON.parse(engine.json()), {config: camera, frame: ideal.frame})
}

test('real Perception Lab timing, sensor effects and seeded replay', async () => {
  const engine = lab(await dependencies())
  checkTimeline(engine)
  const ideal = engine.reset().frame
  assert.ok(ideal.hitIds.some(id => id !== null))
  const dropped = engine.setSensor({...zero, dropoutProbability: 1}).frame
  for (const key of ['hitIds', 'depthM', 'rangeM', 'points']) {
    assert.equal(dropped[key].length, ideal.hitIds.length)
    assert.ok(dropped[key].every(value => value === null))
  }
  const quantizationM = .05
  const rounded = engine.setSensor({...zero, quantizationM}).frame
  assert.notDeepEqual(rounded.rangeM, ideal.rangeM)
  // The core owns the choice of axial or slant measurement for quantization.
  assert.ok(['depthM', 'rangeM'].some(key => {
    const hits = rounded[key].filter(v => v !== null)
    return hits.length && hits.every(v =>
      Math.abs(v - Math.round(v / quantizationM) * quantizationM) < 1e-9)
  }))
  const noisy = engine.setSensor({...zero, noiseStdM: .01, dropoutProbability: .2})
  assert.notDeepEqual(noisy.frame.rangeM, ideal.rangeM)
  const replay = engine.step().frame
  assert.deepEqual(engine.reset().frame, noisy.frame)
  assert.deepEqual(engine.step().frame, replay)
})

test('injected world checks pushes, imports and optional sensor factory', () => {
  const api = {
    DT: 1/240,
    demoProject: () => 'pedestal',
    readProject: JSON.parse,
    createSimulation(id) {
      let tick = 0
      const snapshot = () => ({time: tick/240, parts: [{id}]})
      return {snapshot, step(n) {
        assert.equal(n, 24)
        tick += n
        return snapshot()
      }}
    },
    captureDepth({time}, config) {
      if (config.width > 96) throw Error('camera')
      return {time}
    }
  }
  const legacy = lab(api)
  legacy.load()
  assert.equal(legacy.step().frame.time, .1)
  const engine = lab({...api, createDepthSensor(settings) {
    const {periodTicks, latencyTicks} = settings
    const pending = []
    let delivered = null
    return {push(tick, frame) {
      assert.equal(tick, frame.time * 240)
      const captured = tick % periodTicks === 0
      if (captured) pending.push({captureTick: tick, deliveryTick: tick + latencyTicks, frame})
      if (pending[0]?.deliveryTick === tick) delivered = pending.shift()
      return {tick, captured, delivered}
    }}
  }})
  checkTimeline(engine)
  engine.setSensor(delayed)
  engine.step()
  const imported = engine.load('"base"')
  assert.equal(imported.config.part, 'base')
  assert.equal(imported.config.maxRange, 3)
  assert.equal(imported.frame, null)
  assert.equal(imported.tick, 0)
})
