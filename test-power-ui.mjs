import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import * as ui from './dist/power-render.mjs'

const config = {
  cells: 3, capacityAh: 1.5, internalResistance: .08, resistance: .35,
  torqueConstant: .025, inertia: .0001, viscousFriction: .00015,
  loadTorque: .015, initialSOC: 1
}
const bounds = {
  cells: [1, 8], capacityAh: [.1, 20], internalResistance: [0, 1],
  resistance: [.05, 10], torqueConstant: [.001, .2], inertia: [.00001, .05],
  viscousFriction: [0, .02], loadTorque: [0, 2], initialSOC: [0, 1]
}
const { fields, controls, presets, advance, readings, format, record, plot, traces, serialize, parseConfig, track } = ui
assert.equal(fields.length, 9)
assert.deepEqual(Object.fromEntries(fields.map(([key,,, min, max]) => [key, [min, max]])), bounds)
for (const [key, [min, max]] of Object.entries(bounds)) {
  assert.ok(controls().includes(`name="${key}" min="${min}" max="${max}" step="${key === 'cells' ? 1 : 'any'}"`))
  const params = new URLSearchParams(config)
  params.delete(key)
  assert.throws(() => parseConfig(params))
  params.append('cells', '3')
  if (key !== 'cells') assert.throws(() => parseConfig(params))
  for (const value of [min - 1, max + 1, '', ' ', 'NaN', 'Infinity', '1e999', '0x1', '1x']) {
    assert.throws(() => parseConfig(new URLSearchParams({ ...config, [key]: value })))
  }
}
const query = new URLSearchParams(config)
assert.deepEqual(parseConfig(query), config)
assert.equal(parseConfig(new URLSearchParams()), null)
for (const extra of ['cells=3', 'other=1', '__proto__=1']) {
  assert.throws(() => parseConfig(new URLSearchParams(query + '&' + extra)))
}
assert.throws(() => parseConfig(new URLSearchParams({ ...config, cells: 2.5 })))
assert.deepEqual(presets.map(([name]) => name), ['No-load', 'Loaded', 'Stall', 'Low-SOC'])
for (const [, overrides, duty] of presets) {
  assert.ok(duty > 0 && duty <= 1)
  for (const [key, value] of Object.entries(overrides)) {
    assert.ok(value >= bounds[key][0] && value <= bounds[key][1])
  }
}
assert.ok(presets[2][1].loadTorque > .025 * 12.6 / (.35 + .08))

const dt = 1 / 240
for (const fps of [30, 60, 90, 144]) {
  let ticks = 0, carry = 0
  for (let frame = 0; frame < fps; frame++) {
    const next = advance(1000 / fps, dt, carry)
    ticks += next.steps
    carry = next.carry
    assert.ok(carry >= 0 && carry < dt)
  }
  assert.equal(ticks, 240)
}
assert.equal(advance(5000, dt, 0).steps, 24)
assert.equal(advance(-1, dt, 0).steps, 0)

const state = {
  tick: 0, t: 0, soc: .45, omega: Math.PI, duty: .8, ocv: 10.62,
  busVoltage: 10, motorVoltage: 8, motorCurrent: 10, batteryCurrent: 8,
  backEmf: .08, motorTorque: .25, batteryPower: 85, terminalPower: 80,
  motorPower: 80, copperLoss: 35, internalLoss: 5, mechanicalPower: .79,
  loadPower: .05, frictionPower: .0015, energyWh: .000001, depleted: false
}
const values = readings(state)
assert.equal(values.soc, 45)
assert.equal(values.duty, 80)
assert.ok(Math.abs(values.rpm - 30) < 1e-10)
assert.equal(format(.015), '0.015')
assert.ok(Number(format(state.energyWh)) > 0)
assert.deepEqual(JSON.parse(serialize(config, state)), { config, snapshot: state })

const history = []
for (let tick = 0; tick <= 2400; tick++) record(history, { ...state, tick })
assert.equal(history.length, 481)
assert.equal(history[0].tick, 480)
record(history, { ...state, tick: 2400, motorCurrent: 20 })
assert.equal(history.length, 481)
for (const [name,, read] of traces) {
  const chart = plot(history, read, dt)
  assert.match(chart.points, /^0\.00,/)
  assert.match(chart.points, /600\.00,4\.00$/)
  assert.equal(chart.tip, '4.00')
  if (name === 'Motor current') {
    assert.equal(chart.peak, 20)
    assert.match(chart.summary, /Up from 10.00 to 20.00/)
  }
}
for (const tick of [2401, 2402]) record(history, { ...state, tick })
assert.equal(history.length, 481)
assert.equal(history.at(-2).tick, 2400)
assert.equal(plot(history, () => 0, dt).tip, '76.00')
const stopped = []
for (let tick = 0; tick <= 60; tick++) {
  assert.equal(track(stopped, { ...state, tick, omega: 0 }), tick < 60 ? 'Starting' : 'Stalled')
}
assert.equal(track(stopped, { ...state, tick: 60, omega: 0, motorTorque: 0 }), 'At rest')
assert.equal(track(stopped, { ...state, tick: 60, omega: 0 }), 'Starting')
assert.equal(track(stopped, { ...state, tick: 61 }), 'Driving')
assert.equal(track(stopped, { ...state, tick: 120, omega: 0 }), 'Starting')

const source = file => readFileSync(new URL('./dist/' + file, import.meta.url), 'utf8')
const html = source('power.html')
const app = source('power-app.mjs')
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])
assert.equal(ids.length, new Set(ids).size)
for (const [, id] of app.matchAll(/byId\('([^']+)'\)/g)) assert.ok(ids.includes(id), id)
for (const [, key] of html.matchAll(/data-value="([^"]+)"/g)) assert.ok(Number.isFinite(values[key]), key)
for (const page of ['index', 'quad', 'builder', 'world']) assert.ok(html.includes(`href="./${page}.html"`))
assert.match(html, /<label for="duty">/)
assert.match(html, /type="module" src=".\/power-app.mjs"/)
assert.match(app, /from '.\/power.mjs'/)
assert.doesNotMatch(source('power-render.mjs'), /power\.mjs/)
assert.doesNotMatch(html + app + source('power.css') + source('power-render.mjs'), /https?:\/\/|fetch\(/)

// Run the actual handlers with a deterministic clock and an engine double.
function boot(search, reject = false) {
  let frame, applied, tick
  const rows = []
  const nodes = Object.fromEntries(ids.map(id => [id, {}]))
  nodes.setup.elements = { namedItem: () => ({}) }
  nodes.presets.append = () => {}
  nodes.charts.append = row => rows.push(row)
  const document = {
    getElementById: id => nodes[id],
    querySelectorAll: () => [],
    createElement: () => ({
      querySelector(key) { return this[key] ??= { setAttribute(k, v) { this[k] = v } } }
    })
  }
  runInNewContext(app.replace(/^import .*$/gm, ''), {
    ...ui, document, DT: dt, URLSearchParams, location: { search },
    performance: { now: () => 0 },
    requestAnimationFrame(callback) { frame = callback },
    cancelAnimationFrame() {},
    validateConfig(input) {
      if (reject && input.cells) throw new Error('Rejected')
      return { ...config, ...input }
    },
    createPowerLab(input) {
      applied = input
      return {
        config: () => input, reset() { tick = 0 }, setDuty() {}, step() { tick++ },
        snapshot: () => ({ ...state, tick, t: tick * dt, motorCurrent: tick <= 1920 ? 100 : 2 })
      }
    }
  })
  return { nodes, applied, rows, animate: now => frame(now) }
}
const custom = { ...config, cells: 5, initialSOC: 0 }
const valid = '?' + new URLSearchParams(custom)
assert.deepEqual(boot(valid).applied, custom)
for (const search of ['?cells=5', valid + '&cells=5', valid]) {
  const result = boot(search, search === valid)
  assert.deepEqual(result.applied, config)
  assert.match(result.nodes.import.textContent, /Invalid.*defaults/)
}
for (const offset of [0, 1]) {
  const { nodes, rows, animate } = boot('')
  if (offset) nodes.step.onclick()
  nodes.run.onclick()
  for (let i = 1; i <= 480; i++) animate(i * 1000 / 30)
  const points = rows[1].polyline.points.split(' ')
  assert.equal(points.length, 481)
  assert.equal(points[0].split(',')[0], offset ? '0.94' : '0.00')
  assert.equal(points.at(-1).split(',')[0], '600.00')
  assert.match(rows[1]['.trend'].textContent, offset ? /high 2.00 A/ : /Down.*high 100.0 A/)
  animate(481 * 1000 / 30)
  assert.equal(rows[1].small.textContent, '0 – 2.00 A')
}
console.log('Power UI tests passed')
