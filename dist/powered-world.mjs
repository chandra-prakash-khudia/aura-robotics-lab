import {createElectricalState, solveElectricalSlice} from './electrical-drive.mjs'

const DT = 1 / 240
const RATE = 240 * Math.PI
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x))
function requireValid(ok, field) {
  if (!ok) throw new RangeError('Invalid powered world ' + field)
}

function finite(x) {
  requireValid(Number.isFinite(x), 'number')
  return x
}

// Absolute floor for near-rest work, plus relative roundoff allowance.
function match(a, b) {
  requireValid(Math.abs(finite(a) - finite(b)) <=
    1e-11 + 1e-9 * Math.max(Math.abs(a), Math.abs(b)), 'impulse or energy mismatch')
}

function midpoint(row) {
  return finite((finite(row.speedBefore) + finite(row.speedAfter)) / 2)
}

function audit(result, rows, start, slice, probe) {
  requireValid(Array.isArray(result.joints) && result.joints.length === rows.length, 'response')
  let sum = 0
  rows.forEach(({id, impulseNms}, i) => {
    const joint = result.joints[i]
    requireValid(joint.id === id && joint.impulseNms === impulseNms, 'impulse row')
    match(joint.speedBefore, start[i].speed)
    match(joint.workJ, impulseNms * midpoint(joint))
    sum += joint.workJ
    if (slice) match(joint.workJ, slice.drives[i].outputJ)
    if (probe) {
      for (const key of ['speedBefore', 'speedAfter', 'workJ'])
        match(joint[key], probe.joints[i][key])
    }
  })
  match(result.totalWorkJ, sum)
  match(result.kineticDeltaJ, sum)
  if (slice) match(result.totalWorkJ, slice.outputJ)
  if (probe) {
    match(result.totalWorkJ, probe.totalWorkJ)
    match(result.kineticDeltaJ, probe.kineticDeltaJ)
  }
}

function demand(drive, joint, command) {
  const {id, speed, angle} = joint
  const {maxTorque, maxSpeed, targetAngle} = command
  const r = command.mode === 'velocity' ? command.speed :
    clamp(finite(drive.positionGain * (targetAngle - angle)), -maxSpeed, maxSpeed)
  const direction = Math.sign(r)
  const duty = maxTorque && direction && direction * speed >= 0 ?
    clamp(finite(drive.speedGain * (Math.abs(r) - direction * speed)), 0, 1) : 0
  return {id, speed, direction, duty, maxTorque}
}

export function createPoweredWorld({world, config}) {
  for (const method of ['snapshot', 'step', 'setMotor', 'probeJointImpulses', 'applyJointImpulses'])
    requireValid(typeof world?.[method] === 'function', method)

  const state = createElectricalState(config)
  config = structuredClone(config)
  const drives = config.drives.sort((a, b) => a.id < b.id ? -1 : 1)
  const commands = new Map(drives.map(({id}) =>
    [id, {mode:'velocity', speed:0, maxTorque:0, targetAngle:null}]))

  function joints(data) {
    requireValid(Array.isArray(data.joints) && data.joints.length === drives.length, 'joint count')
    const byId = new Map(data.joints.map(j => [j.id, j]))
    return drives.map(({id}) => {
      const joint = byId.get(id)
      requireValid(joint, 'joint id')
      finite(joint.speed)
      finite(joint.angle)
      return joint
    })
  }

  joints(world.snapshot())
  for (const {id} of drives) world.setMotor(id, 0, 0)

  const openVoltage = soc => 3 * config.battery.cells + 1.2 * config.battery.cells * soc
  const busV = openVoltage(state.soc)
  let power = {state, trip:null, busV, meanOCV:busV, batteryA:0, attempted:null,
    actualWorkJ:0, workResidualJ:0, drives:drives.map(({id}) => ({
      id, torqueNm:0, currentA:0, duty:0, voltageV:0, emfV:0,
      copperJ:0, regulatorJ:0, gearJ:0, outputJ:0
    }))}

  const disconnected = power.drives

  function snapshot() {
    const data = structuredClone(world.snapshot())
    joints(data).forEach((joint, i) => {
      const {mode, targetAngle} = commands.get(joint.id)
      Object.assign(joint, {mode, targetAngle, motorTorque:power.drives[i].torqueNm})
    })
    data.power = structuredClone(power)
    return data
  }

  function setCommand(id, command) {
    requireValid(commands.has(id), 'joint id')
    requireValid(finite(command.maxTorque) >= 0 && command.maxTorque <= 1e12, 'maxTorque')
    commands.set(id, command)
  }

  function tick() {
    if (!power.trip) {
      const start = joints(world.snapshot())
      const inputs = drives.map((d, i) => demand(d, start[i], commands.get(d.id)))
      const solve = () => solveElectricalSlice(config, power.state, inputs, DT)
      // Start-speed predictor, then at most 80 half-relaxed fixed-point
      // updates. Every solve reads the same pre-tick charge and ledger.
      let slice = solve()
      let torque = slice.drives.map(d => d.torqueNm)
      const rowsFor = values => values.map((t, i) =>
        ({id:drives[i].id, impulseNms:finite(t * DT)}))
      for (let n = 0; !slice.trip; n++) {
        if (n === 80) throw new Error('Powered midpoint did not converge')
        const rows = rowsFor(torque)
        const trial = world.probeJointImpulses(rows)
        audit(trial, rows, start)
        inputs.forEach((cmd, i) => { cmd.speed = midpoint(trial.joints[i]) })
        slice = solve()
        // Residual in Nm, absolute near zero and relative above 1 Nm.
        if (slice.drives.every(({torqueNm:t}, i) =>
          Math.abs(t - torque[i]) <= 1e-11 * Math.max(1, Math.abs(t)))) break
        torque = torque.map((t, i) => (t + slice.drives[i].torqueNm) / 2)
      }

      // Any trial trip shuts down conservatively, even exact exhaustion
      // (the electrical solver can otherwise return a charged final slice).
      if (slice.trip) {
        // An 'empty' ledger requires zero SOC. With the draw rejected
        // and charge still present, latch insufficient-charge instead.
        const trip = slice.chargeC ? 'insufficient-charge' : slice.trip
        const attempted = slice.chargeC ? {busV:slice.busV, batteryA:slice.batteryA,
          chargeC:slice.chargeC} : slice.attempted
        const busV = openVoltage(power.state.soc)
        power = {...power, state:{...power.state, trip}, trip, attempted,
          busV, meanOCV:busV, batteryA:0, drives:disconnected}
      } else {
        const rows = rowsFor(slice.drives.map(d => d.torqueNm))
        const probe = world.probeJointImpulses(rows)
        audit(probe, rows, start, slice)
        finite(power.actualWorkJ + probe.totalWorkJ)
        const applied = world.applyJointImpulses(rows)
        audit(applied, rows, start, slice, probe)
        const actualWorkJ = finite(power.actualWorkJ + applied.totalWorkJ)
        const {state, trip, attempted, busV, meanOCV, batteryA, drives:readings} = slice
        power = {state, trip, attempted, busV, meanOCV, batteryA, drives:readings,
          actualWorkJ, workResidualJ:finite(actualWorkJ - state.outputJ)}
      }
    }
    world.step(1)
  }

  return {
    snapshot,
    step(count = 1) {
      requireValid(Number.isSafeInteger(count) && count >= 0 && count <= 1e6, 'step count')
      for (let i = 0; i < count; i++) tick()
      return snapshot()
    },
    setMotor(id, speed, maxTorque) {
      requireValid(Math.abs(finite(speed)) <= RATE, "speed")
      setCommand(id, {mode:'velocity', speed, maxTorque, targetAngle:null})
    },
    setServo(id, targetAngle, maxTorque, maxSpeed = 2) {
      requireValid(Math.abs(finite(targetAngle)) <= Math.PI, "targetAngle")
      requireValid(finite(maxSpeed) >= 0 && maxSpeed <= RATE, 'maxSpeed')
      setCommand(id, {mode:'position', targetAngle, maxTorque, maxSpeed})
    }
  }
}
