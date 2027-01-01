import assert from 'node:assert/strict'
import { createMechanicalWorld } from './dist/mechanism3d.mjs'
import { createMissionStore } from './dist/controller-mission.mjs'
import { createController, validateProgram } from './dist/robot-controller.mjs'
import { createSimulation, demoProject, validateProject, writeProject } from './dist/articulation-project.mjs'
import { createSensorRig } from './dist/robot-sensors.mjs'

const store = createMissionStore({
  createMechanicalWorld, createSimulation, demoProject, validateProject,
  createSensorRig, createController, validateProgram
})
const period = 4
const empty = {schema:'aura-controller-v1', steps:[{op:'end'}]}

function byId(items, id) {
  const item = items.find(x => x.id === id)
  assert.ok(item, 'Missing ' + id)
  return item
}

function encoder(frame, sensor, joint) {
  const reading = byId(frame.readings, sensor)
  const actual = byId(frame.state.joints, joint)
  for (const field of ['angle', 'speed']) {
    assert.ok(Number.isFinite(actual[field]))
    assert.equal(reading[field], actual[field], sensor + ' ' + field + ' at tick ' + frame.ticks)
  }
  return reading
}

function displacement(start, end, id) {
  const position = frame => byId(frame.state.parts, id).position
  const origin = position(start)
  return Math.hypot(...position(end).map((v,i) => v - origin[i]))
}

function checkFrame(frame, ticks, status, pc) {
  assert.equal(frame.fault, null, 'Tick ' + ticks + ': ' + frame.fault)
  assert.equal(frame.ticks, ticks)
  assert.equal(frame.status, status)
  assert.equal(frame.pc, pc)
}

function replay(candidate, checkpoints) {
  const saved = JSON.parse(candidate.json)
  assert.deepEqual(saved, candidate.mission)
  const reopened = store.open(candidate.json)
  assert.deepEqual(reopened.mission, saved)
  checkFrame(reopened.frame, 0, 'ready', 0)
  assert.equal(reopened.frame.state.time, 0)
  assert.deepEqual(reopened.controller.snapshot(), candidate.frame)
  const batches = [7, 1, 26, 3, 11, 42]
  let frame = reopened.frame
  let index = 0
  for (const expected of checkpoints) {
    while (frame.ticks < expected.ticks) {
      const count = Math.min(batches[index++ % batches.length], expected.ticks - frame.ticks)
      const ticks = frame.ticks + count
      frame = reopened.controller.step(count)
      assert.equal(frame.ticks, ticks, frame.fault ?? 'Replay stalled')
    }
    assert.deepEqual(frame, expected)
  }
}

function testDemo() {
  const candidate = store.demo()
  const checkpoints = []
  let frame = candidate.frame
  checkFrame(frame, 0, 'ready', 0)
  assert.equal(frame.state.time, 0)
  let elbowStart, waitStart
  // Both conditions get 240 cycles each, followed by exactly 60 cycles of dwell.
  for (let tick = 1; tick <= (240 + 240 + 60) * period; tick++) {
    const previous = frame
    frame = candidate.controller.step()
    let pc = tick === 1 ? 2 : previous.pc
    if (tick % period) {
      assert.deepEqual(frame.readings, previous.readings)
    } else {
      const shoulder = encoder(frame, 'shoulder_enc', 'shoulder')
      const elbow = encoder(frame, 'elbow_enc', 'elbow')
      if (pc === 2 && shoulder.angle <= -.45) {
        assert.ok(tick <= 240 * period && shoulder.angle > -1)
        assert.ok(elbow.angle < .8)
        elbowStart = tick
        pc = 4
      } else if (pc === 4 && elbow.angle >= .8) {
        assert.ok(elbow.angle < 1.5)
        assert.ok(tick - elbowStart <= 240 * period)
        waitStart = tick
        pc = 5
      } else if (pc === 5 && tick === waitStart + 60 * period) {
        pc = 6
      }
    }
    checkFrame(frame, tick, pc === 6 ? 'completed' : 'running', pc)
    if (tick % 53 === 0 || previous.pc !== pc) checkpoints.push(frame)
    if (pc === 6) break
  }
  assert.equal(frame.status, "completed", "Demo exceeded its cycle budget")
  checkFrame(frame, waitStart + 60 * period, 'completed', 6)
  assert.ok(displacement(candidate.frame, frame, 'upper') > .08)
  replay(candidate, checkpoints)
}

function testCustom() {
  const design = demoProject()
  const {spec, drives} = design
  spec.gravity = [0,0,0]
  const arm = byId(spec.parts, 'upper')
  arm.id = 'boom'
  arm.mass = .75
  byId(spec.joints, 'elbow').a = arm.id
  Object.assign(byId(spec.joints, 'shoulder'), {id:'lift', b:arm.id})
  byId(drives, 'shoulder').id = 'lift'

  const plain = store.open(writeProject(design))
  assert.deepEqual(plain.mission, {schema:'aura-controlled-robot-v1', design, sensors:[], program:empty})
  const clean = {type:'encoder', id:'shaft', joint:'lift', angleNoiseStd:0, speedNoiseStd:0}
  // From (0.2,-0.1,0.95) along +Y to the boom face at y=-0.035.
  const ray = {type:'range', id:'across', part:'pedestal', offset:[.2,0,.45],
    axis:[0,1,0], maxRange:1, noiseStd:0}
  const sensors = [clean, {...clean, id:'noisy', angleNoiseStd:.01, speedNoiseStd:.02},
    ray, {...ray, id:'away', axis:[0,-1,0]}]
  const transfer = store.open(JSON.stringify({schema:'aura-controller-transfer-v1', design, sensors}), true)
  assert.deepEqual(transfer.mission, {...plain.mission, sensors})
  const program = {schema:'aura-controller-v1', steps:[
    {op:'velocity', joint:'lift', target:-.5, maxTorque:12},
    {op:'wait', cycles:60}, {op:'off', joint:'lift'}, {op:'end'}
  ]}
  const expected = {...transfer.mission, program}
  const candidate = store.build(expected)
  assert.deepEqual(candidate.mission, expected)
  const initial = candidate.frame
  const hit = byId(initial.readings, 'across')
  assert.equal(hit.hitKind, 'part')
  assert.equal(hit.hit, 'boom')
  assert.ok(Math.abs(hit.distance - .065) < 1e-10)
  assert.deepEqual(byId(initial.readings, 'away'),
    {type:'range', id:'away', distance:null, hit:null, hitKind:null})

  const rig = createSensorRig({gravity:spec.gravity, sensors, seed:1})
  const checkpoints = []
  let frame = initial
  for (let tick = 0; tick <= 60 * period; tick++) {
    if (tick) {
      frame = candidate.controller.step()
      const done = tick === 60 * period
      checkFrame(frame, tick, done ? 'completed' : 'running', done ? 3 : 1)
      if (tick % 31 === 0 || done) checkpoints.push(frame)
    }
    if (tick % period === 0) {
      const measured = encoder(frame, 'shaft', 'lift')
      assert.deepEqual(frame.readings, rig.sample(frame.state).readings)
      const noisy = byId(frame.readings, 'noisy')
      assert.notEqual(noisy.angle, measured.angle)
      assert.ok(Math.abs(noisy.angle - measured.angle) < .018)
      assert.ok(Math.abs(noisy.speed - measured.speed) < .035)
      if (tick === 120) {
        assert.ok(Math.abs(measured.speed + .5) < .05)
        const before = candidate.controller.snapshot()
        for (const [edit, error] of [
          [m => { m.sensors[0].joint = 'shoulder' }, /Sensors: .*reference shaft/],
          [m => { m.program.steps[0].joint = 'shoulder' }, /Program: Unknown joint/],
          [m => { m.program.steps[1].cycles = 0 }, /Program: Invalid cycles/]
        ]) {
          const invalid = structuredClone(expected)
          edit(invalid)
          assert.throws(() => store.open(JSON.stringify(invalid)), error)
          assert.deepEqual(candidate.controller.snapshot(), before)
          assert.deepEqual(candidate.mission, expected)
        }
      }
    }
  }
  const {angle} = encoder(frame, 'shaft', 'lift')
  assert.ok(angle < -.1 && angle > -1.1, 'Final lift angle ' + angle)
  assert.ok(Math.abs(angle + .5 * frame.state.time) < .05)
  assert.ok(displacement(initial, frame, 'boom') > .018)
  replay(candidate, checkpoints)
}

testDemo()
testCustom()
