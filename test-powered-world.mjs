import assert from 'node:assert/strict'
import {createPoweredWorld} from './dist/powered-world.mjs'

const config = {
  battery:{cells:3, capacityAh:1, internalResistance:0.08, initialSOC:1, cutoffPerCell:3},
  drives:['b','a'].map(id => ({id, resistance:2, torqueConstant:0.1, ratio:5,
    efficiency:0.8, currentLimit:20, positionGain:4, speedGain:0.1}))
}
function near(a, b) {
  assert.ok(Math.abs(a - b) < 1e-10, a + ' != ' + b)
}

// Each rotor sees its own impulse plus the reaction of a common
// free base. Compute kinetic energy independently in absolute speeds.
function mechanism(inverseInertia = 2) {
  let base = 0, rotor = [0, 0], ticks = 0
  const angle = [0, 0], ids = ['a','b']
  const energy = (v, w) => v*v/2 + (w[0]**2 + w[1]**2)/(2*inverseInertia)
  function response(rows, apply) {
    assert.deepEqual(rows.map(r => r.id), ids)
    assert.equal(world.disarmed.length, 2)
    const nextBase = base - rows[0].impulseNms - rows[1].impulseNms
    const next = rows.map((r,i) => rotor[i] + inverseInertia*r.impulseNms)
    const joints = rows.map(({id, impulseNms}, i) => {
      const speedBefore = rotor[i] - base, speedAfter = next[i] - nextBase
      return {id, impulseNms, speedBefore, speedAfter, workJ:impulseNms*(speedBefore+speedAfter)/2}
    })
    const kineticDeltaJ = energy(nextBase,next) - energy(base,rotor)
    if (apply) {
      world.applies++
      base = nextBase
      rotor = next
    }
    return {joints, kineticDeltaJ, totalWorkJ:joints[0].workJ+joints[1].workJ}
  }
  const world = {
    applies:0, disarmed:[],
    setMotor(...args) { this.disarmed.push(args) },
    snapshot:() => ({ticks, kinetic:energy(base,rotor), joints:ids.map((id,i) =>
      ({id, speed:rotor[i]-base, angle:angle[i]})).reverse()}),
    probeJointImpulses:rows => response(rows,false),
    applyJointImpulses:rows => response(rows,true),
    step(n) {
      assert.equal(n,1)
      ticks++
      rotor.forEach((w,i) => { angle[i] += (w-base)/240 })
    }
  }
  return world
}

function setup(settings = config, world = mechanism()) {
  return createPoweredWorld({world, config:settings})
}
const world = mechanism()
const motor = setup(config,world)
const initial = motor.snapshot()
assert.equal(initial.power.busV, 12.6)
assert.equal(initial.power.batteryA,0)
assert.equal(initial.power.actualWorkJ,0)
initial.power.state.soc = 0
initial.power.drives[0].currentA = 5
initial.joints[0].angle = 20
assert.deepEqual(motor.snapshot(), setup().snapshot())
motor.setMotor('a',30,0.4)
motor.setMotor('b',30,5)
const single = setup()
single.setMotor('a',30,0.4)
let charge = 0, previous = 0
for (let i=1; i<=120; i++) {
  const {joints, power:p, kinetic} = motor.step()
  if (i === 1) assert.ok(p.busV < single.step().power.busV)
  assert.ok(joints[0].speed > previous)
  previous = joints[0].speed
  near(p.drives[0].torqueNm,0.4)
  near(joints[1].motorTorque,0.4)
  near(p.meanOCV-p.busV,0.08*p.batteryA)
  charge += p.batteryA/240
  near(p.state.chargeC,charge)
  near(p.actualWorkJ,kinetic)
  near(p.workResidualJ,0)
  near(p.state.chemicalJ,kinetic+p.state.internalJ+p.state.copperJ+p.state.gearJ+p.state.regulatorJ)
}
assert.equal(world.applies,120)
assert.deepEqual(world.disarmed,[['a',0,0],['b',0,0]])
const batch = setup()
batch.setMotor('a',30,0.4)
batch.setMotor('b',30,5)
assert.deepEqual(batch.step(120),motor.snapshot())

const before = motor.snapshot()
for (const bad of [
  () => motor.setMotor('x',2,1), () => motor.setMotor('a',NaN,1),
  () => motor.setMotor('a',1,-1), () => motor.setMotor('a',1,1e13),
  () => motor.setServo('b',Infinity,1), () => motor.setServo('a',1,1,-1),
  () => motor.step(-1), () => motor.step(0.5)
]) assert.throws(bad)
assert.deepEqual(motor.snapshot(),before)
motor.setMotor('a',-10,3)
motor.setMotor('b',10,0)
assert.deepEqual(motor.step(5).power.state,before.power.state)
assert.equal(motor.snapshot().power.batteryA,0)
const servo = setup()
servo.setServo('a',-1,2)
const s = servo.step()
assert.equal(s.joints[1].mode,'position')
assert.equal(s.joints[1].targetAngle,-1)
near(s.power.drives[0].duty,0.2)
assert.ok(s.joints[1].speed < 0)
assert.equal(s.power.drives[1].outputJ,0)

const weak = structuredClone(config)
weak.battery.internalResistance = 1
const coast = mechanism()
const safety = setup(weak,coast)
safety.setMotor('a',20,0.1)
const running = safety.step()
safety.setMotor('a',20,10)
const stopped = safety.step()
assert.equal(stopped.power.trip,'brownout')
assert.ok(stopped.power.attempted.batteryA > 0)
assert.equal(stopped.power.state.chargeC,running.power.state.chargeC)
assert.equal(stopped.power.batteryA,0)
assert.equal(stopped.joints[1].motorTorque,0)
safety.setServo('b',1,1)
assert.deepEqual(safety.step(5).power,stopped.power)
assert.equal(coast.applies,1)
assert.equal(coast.snapshot().ticks,7)

for (const id of ['x','a','']) {
  const bad = structuredClone(config)
  bad.drives[0].id = id
  const m = mechanism()
  assert.throws(() => setup(bad,m))
  assert.equal(m.disarmed.length,0)
}
for (const fault of ['speed','work','stiff']) {
  const m = mechanism(fault === 'stiff' ? 1e6 : 2)
  const w = setup(config,m)
  w.setMotor('a',20,5)
  const saved = w.snapshot()
  const probe = m.probeJointImpulses
  m.probeJointImpulses = rows => {
    const result = probe(rows)
    if (fault === 'speed') result.joints[0].speedAfter = NaN
    if (fault === 'work') {
      result.joints[0].workJ += 1
      result.joints[1].workJ -= 1
    }
    return result
  }
  assert.throws(() => w.step(),fault === 'stiff' ? /converge/ : /Invalid/)
  assert.equal(m.applies,0)
  assert.deepEqual(w.snapshot(),saved)
}
// With a capped torque the predictor is already exact. Corrupt only
// the final probe while keeping its mechanical work internally consistent.
{
  const m = mechanism()
  const w = setup(config,m)
  w.setMotor('a',20,0.4)
  const probe = m.probeJointImpulses
  let calls = 0
  m.probeJointImpulses = rows => {
    const result = probe(rows)
    if (++calls === 2) {
      const j = result.joints[0]
      j.speedAfter += 2
      j.workJ += j.impulseNms
      result.totalWorkJ = result.kineticDeltaJ = j.workJ
    }
    return result
  }
  assert.throws(() => w.step(),/mismatch/)
  assert.equal(m.applies,0)
  assert.equal(w.snapshot().power.state.chargeC,0)
}
{
  const m = mechanism()
  const w = setup(config,m)
  w.setMotor('a',20,0.4)
  const apply = m.applyJointImpulses
  m.applyJointImpulses = rows => {
    const result = apply(rows)
    result.joints[1].speedAfter += 1 // zero impulse, unchanged work
    return result
  }
  assert.throws(() => w.step(),/mismatch/)
  assert.equal(m.applies,1)
  assert.equal(m.snapshot().ticks,0)
}
for (const initialSOC of [0,1e-12,1/240/3600]) {
  const low = structuredClone(config)
  Object.assign(low.battery,{initialSOC,cutoffPerCell:2.5})
  const w = setup(low)
  w.setMotor('a',20,0.4)
  const {power} = w.step()
  assert.equal(power.trip,initialSOC ? 'insufficient-charge' : 'empty')
  assert.equal(power.state.soc,initialSOC)
  assert.equal(power.actualWorkJ,0)
}

const rate = 240 * Math.PI
for (const sign of [-1,1]) {
  const w = setup()
  w.setMotor('a',sign*rate,1e12)
  w.setServo('b',sign*Math.PI,1e12,rate)
  const saved = w.snapshot()
  assert.deepEqual(w.step(0),saved)
  for (const bad of [
    () => w.setMotor('a',sign*(rate+1e-10),0),
    () => w.setServo('b',sign*(Math.PI+1e-12),0),
    () => w.setServo('b',0,0,rate+1e-10),
    () => w.setServo('b',0,0,NaN),
    () => w.setServo('b',0,1e12+1),
    () => w.step(1000001), () => w.step(2**53), () => w.step('1')
  ]) {
    assert.throws(bad,RangeError)
    assert.deepEqual(w.snapshot(),saved)
  }
  // Velocity commands are hidden in snapshots. Compare the next response too.
  const control = setup()
  control.setMotor('a',sign*rate,1e12)
  control.setServo('b',sign*Math.PI,1e12,rate)
  assert.deepEqual(w.step(),control.step())
  const ledger = w.snapshot().power.state
  w.setServo('a',sign*Math.PI,1,0)
  w.setMotor('b',0,0)
  assert.deepEqual(w.step(3).power.state,ledger)
}
console.log('Powered world tests passed')
