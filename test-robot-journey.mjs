import assert from 'node:assert/strict'
import { createArmAssembly } from './dist/robot-journey.mjs'
import * as assembly from './dist/assembly.mjs'
import * as model from './dist/articulation-project.mjs'
import { createMechanicalWorld } from './dist/mechanism3d.mjs'
import { controller, programRobot } from './dist/articulation-app.mjs'

const starter = createArmAssembly()
const invalid = createArmAssembly()
invalid.connections[0].b.part = 'missing'
assert.equal(starter.connections[0].b.part, 'arm')
assert.throws(() => assembly.deserializeAssembly(JSON.stringify(invalid)))
const text = assembly.serializeAssembly(starter)
assert.deepEqual(assembly.deserializeAssembly(text), starter)

const imported = model.fromWorkbench(text, assembly)
assert.deepEqual(imported.spec.links, [{ a: 'base', b: 'arm' }])
assert.deepEqual(imported.spec.parts, [
  { id: 'base', mass: .34, dimensions: [.18, .26, .005],
    position: [0, 0, .02 + .005 / 2], rotation: [0, 0, 0] },
  { id: 'arm', mass: .086, dimensions: [.024, .21, .016],
    position: [0, .235, .02 + .016 / 2], rotation: [0, 0, 0] }
])

const editor = controller(model, createMechanicalWorld, assembly)
editor.read(text)
assert.deepEqual(editor.project, imported)
const id = editor.convert(0)
editor.edit(spec => {
  spec.parts.find(p => p.id === 'base').mass = 0
  // Shorten the arm and lift it clear of the chassis throughout the sweep.
  Object.assign(spec.parts.find(p => p.id === 'arm'), {
    mass: .08, dimensions: [.024, .2, .016], position: [0, .23, .04]
  })
  spec.gravity = [0, 0, 0]
})
editor.joint(id, [0, .13, .04], [0, 0, 1],
  { mode: 'off', target: 0, maxTorque: 0, maxSpeed: 2 })
editor.reset()
const design = model.readProject(editor.save(), assembly)
assert.deepEqual(design, editor.project)
assert.deepEqual(design.spec.links, [])
assert.equal(design.spec.joints.length, 1)
assert.equal(design.spec.joints[0].id, id)
const broken = structuredClone(design)
broken.spec.joints[0].b = 'missing'
assert.throws(() => model.validateProject(broken))

const { instrumentation } = await import('./dist/articulation-instrumentation.mjs')
const { createSensorRig } = await import('./dist/robot-sensors.mjs')
const panel = instrumentation(createSensorRig)
panel.setDesign(design.spec)
panel.add({ id: 'pivot-angle', type: 'encoder', joint: id, angleNoiseStd: 0, speedNoiseStd: 0 })
panel.add({ id: 'arm-imu', type: 'imu', part: 'arm', offset: [0, 0, 0],
  gyroNoiseStd: 0, accelNoiseStd: 0 })
assert.deepEqual(panel.sensors.map(sensor => sensor.id), ['pivot-angle', 'arm-imu'])

const entries = new Map()
const storage = {
  setItem(key, value) { entries.set(key, String(value)) },
  getItem(key) { return entries.get(key) ?? null }
}
const visits = []
programRobot(editor.project, panel.sensors, storage, url => visits.push(url))
assert.deepEqual(visits, ['./controller.html'])
const transfer = storage.getItem('aura:controller:transfer:v1')
assert.equal(typeof transfer, 'string')
const payload = JSON.parse(transfer)
assert.equal(payload.schema, 'aura-controller-transfer-v1')
assert.deepEqual(payload.design, design)
assert.deepEqual(payload.sensors, panel.sensors)

const { createMissionStore, defaultPower } = await import('./dist/controller-mission.mjs')
const { createPoweredWorld } = await import('./dist/powered-world.mjs')
const { validateElectricalConfig } = await import('./dist/electrical-drive.mjs')
const { createController, validateProgram } = await import('./dist/robot-controller.mjs')
const store = createMissionStore({
  validateProject: model.validateProject, demoProject: model.demoProject,
  createSimulation: model.createSimulation, createMechanicalWorld, createSensorRig,
  createController, validateProgram, createPoweredWorld, validateElectricalConfig
})
const candidate = store.open(transfer, true)
assert.deepEqual(candidate.mission.design, design)
assert.deepEqual(candidate.mission.sensors, panel.sensors)
const result = store.build({
  ...candidate.mission,
  schema: 'aura-powered-robot-v1',
  power: defaultPower(design),
  program: { schema: 'aura-controller-v1', steps: [
    { op: 'velocity', joint: id, target: 1, maxTorque: .01 },
    { op: 'until', sensor: 'pivot-angle', field: 'angle', comparison: '>=',
      threshold: .15, timeoutCycles: 240 },
    { op: 'off', joint: id },
    { op: 'wait', cycles: 10 },
    { op: 'end' }
  ] }
})
const saved = JSON.parse(result.json)
assert.deepEqual(saved, result.mission)

function checkInvalidMissions() {
  const before = structuredClone(result.controller.snapshot())
  for (const [edit, error] of [
    [m => { m.design.spec.joints[0].b = 'missing' }, /Design:/],
    [m => { m.power.drives[0].id = 'missing' }, /Power:/],
    [m => { m.sensors[0].joint = 'missing' }, /Sensors:/],
    [m => { m.sensors[1].part = 'missing' }, /Sensors:/],
    [m => { m.program.steps[0].joint = 'missing' }, /Program:/],
    [m => { m.program.steps[1].sensor = 'missing' }, /Program:/],
    [m => { m.program.steps[3].cycles = 0 }, /Program:/]
  ]) {
    const bad = structuredClone(saved)
    edit(bad)
    assert.throws(() => store.open(JSON.stringify(bad)), error)
    assert.deepEqual(result.controller.snapshot(), before)
    assert.deepEqual(result.mission, saved)
  }
}

function encoder(frame) {
  const reading = frame.readings.find(r => r.id === 'pivot-angle')
  const joint = frame.state.joints.find(j => j.id === id)
  for (const field of ['angle', 'speed']) {
    assert.ok(Number.isFinite(joint[field]))
    assert.equal(reading[field], joint[field], field + ' at tick ' + frame.ticks)
  }
  return reading.angle
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= 1e-10, actual + ' differs from ' + expected)
}

const period = 4
const checkpoints = []
let frame = result.frame
assert.equal(frame.ticks, 0)
assert.equal(frame.status, 'ready')
assert.ok(encoder(frame) < .15)
const armPosition = f => f.state.parts.find(p => p.id === 'arm').position
const origin = armPosition(frame)
let waitStart, peakA = 0, sagV = 0, peakTorqueNm = 0, chargeC = 0
for (let tick = 1; tick <= (240 + 10) * period; tick++) {
  const previous = frame
  frame = result.controller.step(1)
  assert.equal(frame.ticks, tick)
  assert.equal(frame.fault, null)
  const power = frame.state.power
  const drive = power.drives.find(d => d.id === id)
  assert.equal(power.trip, null)
  assert.ok(Math.abs(drive.torqueNm) <= .01 + 1e-11)
  chargeC += power.batteryA / 240
  if (waitStart !== undefined) {
    assert.equal(drive.torqueNm, 0)
    assert.equal(drive.currentA, 0)
  } else if (power.batteryA > 0 && drive.currentA > 0 && drive.torqueNm > 0) {
    assert.ok(power.busV > 0 && power.busV < power.meanOCV)
    peakA = Math.max(peakA, power.batteryA)
    sagV = Math.max(sagV, power.meanOCV - power.busV)
    peakTorqueNm = Math.max(peakTorqueNm, drive.torqueNm)
  }
  if (tick % period === 0) {
    const angle = encoder(frame)
    if (waitStart === undefined && angle >= .15) waitStart = tick
  } else {
    assert.deepEqual(frame.readings, previous.readings)
  }
  assert.ok(waitStart !== undefined || tick < 240 * period, 'Encoder timeout')
  const done = tick === waitStart + 10 * period
  assert.equal(frame.pc, done ? 4 : waitStart === undefined ? 1 : 3)
  assert.equal(frame.status, done ? 'completed' : 'running')
  if (tick === period) checkInvalidMissions()
  if (tick % 23 === 0 || frame.pc !== previous.pc) checkpoints.push(frame)
  if (done) break
}
assert.equal(frame.status, 'completed')
assert.equal(frame.ticks, waitStart + 10 * period)
const displacementM = Math.hypot(...armPosition(frame).map((x, i) => x - origin[i]))
assert.ok(displacementM > .01)
assert.ok(peakA > 0 && sagV > 0 && peakTorqueNm > 0)

const { state: ledger, actualWorkJ, workResidualJ } = frame.state.power
const { chemicalJ, internalJ, terminalJ, copperJ, regulatorJ, gearJ, outputJ, soc } = ledger
const { initialSOC, capacityAh } = saved.power.battery
assert.ok(chargeC > 0 && soc > 0 && soc < initialSOC)
close(ledger.chargeC, chargeC)
close(soc, initialSOC - chargeC / (3600 * capacityAh))
assert.ok(internalJ > 0 && copperJ > 0 && regulatorJ >= 0 && gearJ >= 0)
assert.ok(outputJ > 0 && actualWorkJ > 0)
close(chemicalJ, internalJ + terminalJ)
close(terminalJ, copperJ + regulatorJ + gearJ + outputJ)
assert.equal(workResidualJ, actualWorkJ - outputJ)
close(workResidualJ, 0)

const replay = store.open(result.json)
assert.deepEqual(replay.mission, saved)
assert.deepEqual(replay.frame, result.frame)
const batches = [7, 1, 26, 3, 11, 42]
let index = 0
let current = replay.frame
for (const expected of checkpoints) {
  while (current.ticks < expected.ticks) {
    const count = Math.min(batches[index++ % batches.length], expected.ticks - current.ticks)
    const nextTick = current.ticks + count
    current = replay.controller.step(count)
    assert.equal(current.ticks, nextTick)
  }
  assert.deepEqual(current, expected)
}
console.log('Powered robot journey passed', {
  ticks: frame.ticks, thresholdCycle: waitStart / period, angleRad: encoder(frame),
  displacementM, peakA, sagV, peakTorqueNm, chemicalJ, actualWorkJ, workResidualJ,
  checkpoints: checkpoints.length
})
