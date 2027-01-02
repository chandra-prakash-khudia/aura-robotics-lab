import assert from 'node:assert/strict'
import {validateElectricalConfig, createElectricalState, solveElectricalSlice} from './dist/electrical-drive.mjs'

// Exact config and command fixtures. Speed is prescribed signed joint rad/s.
const battery = {cells: 3, capacityAh: 1.5, internalResistance: 0,
  initialSOC: 1, cutoffPerCell: 2.5}
const drive = {id: 'a', resistance: 0.5, torqueConstant: 0.025, ratio: 10,
  efficiency: 0.8, currentLimit: 40, positionGain: 1, speedGain: 1}
const command = {id: 'a', direction: 1, duty: 1, speed: 0, maxTorque: 1e12}
const config = {battery, drives: [drive]}
const H = 1 / 480
const solve = (cfg = config, cmds = [command], state = createElectricalState(cfg)) =>
  solveElectricalSlice(cfg, state, cmds, H)
const close = (a,b,tol = 1e-9) => assert.ok(Math.abs(a-b) <= tol, `${a} vs ${b}`)
const energies = ['copperJ','regulatorJ','gearJ','outputJ']
const ledger = ['chargeC','chemicalJ','internalJ','terminalJ',...energies]
function balance(x) {
  for (const k of ledger) assert.ok(Number.isFinite(x[k]) && x[k] >= 0)
  const tol = 1e-9 + 1e-8 * x.chemicalJ
  close(x.chemicalJ, x.internalJ + x.terminalJ, tol)
  close(x.terminalJ, energies.reduce((s,k) => s + x[k], 0), tol)
}
function off(x) {
  for (const key of ledger) assert.equal(x[key], 0)
  for (const d of x.drives) {
    assert.equal(d.torqueNm, 0)
    assert.equal(d.currentA, 0)
  }
}

assert.equal(validateElectricalConfig(config), true)
const initial = createElectricalState(config)
assert.notEqual(initial, createElectricalState(config))
const keys = (obj, names) => assert.deepEqual(Object.keys(obj).sort(), names.sort())
keys(initial, ['soc','trip',...ledger])
const stall = solve()
keys(stall, ['state','trip','attempted','busV','meanOCV','batteryA','drives',...ledger])
keys(stall.drives[0], ['id','torqueNm','currentA','duty','voltageV','emfV',...energies])
close(stall.busV, 12.6, 0.0001)
close(stall.batteryA, 25.2, 0.0001)
close(stall.drives[0].torqueNm, 5.04, 0.0001)
assert.equal(stall.outputJ, 0)
balance(stall)
for (const capped of [
  solve({...config, drives: [{...drive, currentLimit: 5}]}),
  solve(config, [{...command, maxTorque: 1}])
]) {
  close(capped.batteryA, 5)
  close(capped.drives[0].torqueNm, 1)
  close(capped.regulatorJ / H, 50.5, 0.001)
  balance(capped)
}
for (const change of [{speed: 50.4}, {speed: 51}, {speed: -1}, {direction: 0},
  {direction: -1, speed: 1}, {maxTorque: 0}, {duty: 0}]) {
  off(solve(config, [{...command, ...change}]))
}
for (const direction of [-1, 1]) {
  const r = solve(config, [{...command, direction, speed: direction * 10, duty: 0.5}])
  const d = r.drives[0]
  close(d.emfV, 2.5)
  close(d.voltageV, r.busV / 2)
  close(r.batteryA, d.currentA / 2)
  assert.ok(direction * d.torqueNm > 0)
  close(r.outputJ, direction * 10 * d.torqueNm * H)
  balance(r)
}

const sag = {...battery, internalResistance: 0.1}
const pair = {battery: sag, drives: [drive, {...drive, id: 'B'}]}
const cmds = [command, {...command, id: 'B'}]
close(solve({...config, battery: sag}).busV, 10.5, 0.001)
close(solve(pair, cmds).busV, 9, 0.001)
const protectedPair = {...pair, battery: {...sag, cutoffPerCell: 3.2}}
const one = [command, {...cmds[1], duty: 0}]
const rejected = solve(protectedPair, cmds)
assert.equal(rejected.trip, 'brownout')
close(rejected.attempted.busV, 9, 0.001)
assert.deepEqual(rejected.state, {...initial, trip: 'brownout'})
off(rejected)
const latched = solve(protectedPair, one, rejected.state)
off(latched)
assert.equal(latched.attempted, null)
assert.deepEqual(latched.state, rejected.state)
assert.equal(solve(protectedPair, one).trip, null)
for (const initialSOC of [0, 1e-12]) {
  const tiny = {...config, battery: {...battery, initialSOC}}
  const result = solve(tiny)
  off(result)
  assert.equal(result.trip, initialSOC ? 'insufficient-charge' : 'empty')
  assert.equal(result.state.soc, initialSOC)
  off(solve(tiny, [command], result.state))
}

const eight = {battery: sag, drives: Array.from({length: 8}, (_,i) =>
  ({...drive, id: String(i), resistance: 0.05, currentLimit: 50}))}
const mixed = eight.drives.map(({id},i) => ({...command, id, duty: (8-i)/8, speed:i}))
const reversed = {...eight, drives: [...eight.drives].reverse()}
const copy = structuredClone([eight, mixed, initial])
const baseline = solve(eight, mixed, initial)
assert.deepEqual(baseline, solve(reversed, [...mixed].reverse()))
assert.deepEqual(baseline, solve(eight, mixed))
assert.deepEqual([eight, mixed, initial], copy)

let state = initial
for (let n = 0; n < 4800; n++) {
  const result = solve(pair, [{...command, duty: (n % 19)/18, speed: 5},
    {...cmds[1], direction: -1, speed: -12, maxTorque: 0.7}], state)
  assert.equal(result.trip, null)
  balance(result)
  state = result.state
}
balance(state)
const z = state.soc
close(state.chemicalJ, 5400 * 3 * (3*(1-z) + 0.6*(1-z*z)), 1e-6 + 1e-7*state.chemicalJ)

for (const bad of [{cells: 1.5}, {cells: 9}, {capacityAh: 0}, {initialSOC: 1e-13},
  {internalResistance: -1}, {cutoffPerCell: 4}, {other: 0}]) {
  assert.throws(() => createElectricalState({...config, battery: {...battery,...bad}}))
}
for (const bad of [{id: ''}, {ratio: 101}, {speedGain: NaN}, {positionGain: 0},
  {efficiency: 0.49}, {currentLimit: Infinity}, {torqueConstant: 0}, {resistance: 0}]) {
  assert.throws(() => validateElectricalConfig({...config, drives: [{...drive,...bad}]}))
}
for (const drives of [[], [drive, drive], Array(1), Array(9).fill(drive)]) {
  assert.throws(() => validateElectricalConfig({battery, drives}))
}
for (const bad of [{id: 'b'}, {direction: 0.5}, {duty: 2}, {speed: Infinity},
  {maxTorque: -1}, {maxTorque: 1e13}, {extra: 0}]) {
  assert.throws(() => solve(config, [{...command,...bad}]))
}
assert.throws(() => solve(pair, [command, command]))
assert.throws(() => solve(pair, [command]))
for (const bad of [{soc: 0.5}, {trip: true}, {chargeC: 1}, {internalJ: -1},
  {terminalJ: NaN}, {outputJ: 1}, {other: 1}]) {
  assert.throws(() => solve(config, [command], {...initial,...bad}))
}
for (const dt of [0, -1, NaN, Infinity]) {
  assert.throws(() => solveElectricalSlice(config, initial, [command], dt))
}
assert.throws(() => solveElectricalSlice(config, initial, [command], 1e30), /bus residual/)
console.log('Electrical drive tests passed')
