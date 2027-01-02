/**
 * Standalone averaged PWM model. All records are exact plain data objects.
 * validateElectricalConfig({battery:{cells,capacityAh,internalResistance,initialSOC,
 * cutoffPerCell}, drives:[{id,resistance,torqueConstant,ratio,efficiency,
 * currentLimit,positionGain,speedGain}]}) returns true or throws. IDs are unique
 * nonblank strings. Gains are reserved for the controller.
 * createElectricalState(config) returns {soc,trip,...ledger} (cumulative).
 * solveElectricalSlice(config,state,[{id,direction,duty,speed,maxTorque}],dt)
 * takes one command per drive, signed midpoint rad/s, Nm cap and positive seconds.
 * Returns {state,trip,attempted,busV,meanOCV,batteryA,...ledger,drives}, with
 * drives sorted by ID: {id,torqueNm,currentA,duty,voltageV,emfV,copperJ,
 * regulatorJ,gearJ,outputJ}. Duty and PWM voltage are effective (zero when
 * disconnected). Output is estimated at prescribed speed, not measured engine
 * work. No mechanical integration. Ledger = chargeC, chemicalJ, internalJ,
 * terminalJ and the four drive energy fields. Top-level ledger is per slice.
 * trip = null | 'empty' | 'insufficient-charge' | 'brownout'. Rejected trials
 * expose attempted {busV,batteryA,chargeC} separately, otherwise null.
 */
function check(ok, field) {
  if (!ok) throw new RangeError('Invalid electrical ' + field)
}

function record(value, keys) {
  check(value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every(k => Object.getOwnPropertyDescriptor(value, k)?.enumerable &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value')), 'record')
}

function list(items, count) {
  check(Array.isArray(items) && items.length === count && count >= 1 && count <= 8 &&
    Reflect.ownKeys(items).length === count + 1, 'list')
  return Array.from({length: count}, (_, i) => {
    const item = Object.getOwnPropertyDescriptor(items, i)
    check(item && Object.hasOwn(item, 'value'), 'list entry')
    return item.value
  })
}

function range(n, min, max, name) {
  check(Number.isFinite(n) && n >= min && n <= max, name)
}

function fields(obj, bounds, extra = []) {
  record(obj, [...extra, ...Object.keys(bounds)])
  for (const [key, [min, max]] of Object.entries(bounds)) range(obj[key], min, max, key)
}

export function validateElectricalConfig(config) {
  record(config, ['battery', 'drives'])
  const {battery, drives} = config
  fields(battery, {
    cells: [1, 8], capacityAh: [0.1, 20], internalResistance: [0, 1],
    initialSOC: [0, 1], cutoffPerCell: [2.5, 3.5]
  })
  check(Number.isInteger(battery.cells), 'cell count')
  check(!battery.initialSOC || battery.initialSOC >= 1e-12, 'initialSOC')
  const ids = new Set()
  check(Array.isArray(drives), 'drives')
  for (const drive of list(drives, drives.length)) {
    fields(drive, {
      resistance: [0.05, 10], torqueConstant: [0.001, 0.2], ratio: [1, 100],
      efficiency: [0.5, 1], currentLimit: [0.1, 50],
      positionGain: [0.1, 50], speedGain: [0.001, 10]
    }, ['id'])
    check(typeof drive.id === 'string' && drive.id.trim() && !ids.has(drive.id), 'id')
    ids.add(drive.id)
  }
  return true
}

const losses = ['copperJ', 'regulatorJ', 'gearJ', 'outputJ']
const ledger = ['chargeC', 'chemicalJ', 'internalJ', 'terminalJ', ...losses]

function audit(x, battery) {
  for (const key of ledger) range(x[key], 0, Infinity, key)
  const tolerance = 1e-9 + 1e-8 * x.chemicalJ
  const mean = battery.cells * (3 + 1.2 * battery.initialSOC -
    0.6 * x.chargeC / (3600 * battery.capacityAh))
  check(Math.abs(x.chemicalJ - x.internalJ - x.terminalJ) <= tolerance &&
    Math.abs(x.terminalJ - x.copperJ - x.regulatorJ - x.gearJ - x.outputJ) <= tolerance &&
    Math.abs(x.chemicalJ - mean * x.chargeC) <= tolerance, 'energy balance')
}

export function createElectricalState(config) {
  validateElectricalConfig(config)
  return {soc: config.battery.initialSOC, trip: null,
    ...Object.fromEntries(ledger.map(k => [k, 0]))}
}

function channel(drive, command) {
  const {direction, speed, duty, maxTorque} = command
  const {ratio, torqueConstant, efficiency, currentLimit, resistance} = drive
  const k = ratio * torqueConstant
  const limit = Math.min(currentLimit, maxTorque / (efficiency * k))
  const enabled = direction !== 0 && direction * speed >= 0 && duty > 0 && limit > 0
  const emfV = enabled ? k * Math.abs(speed) : 0
  range(emfV, 0, Infinity, 'EMF')
  return {
    drive, direction, duty, emfV, k,
    current: v => enabled ? Math.max(0, Math.min(limit, (duty * v - emfV) / resistance)) : 0
  }
}

function reading(c, busV, dt, disconnected) {
  const {drive, direction, k, emfV} = c
  const {id, efficiency, resistance} = drive
  const i = disconnected ? 0 : c.current(busV)
  const duty = i ? c.duty : 0
  const voltageV = duty * busV
  const converted = emfV * i * dt
  const regulator = i * (voltageV - emfV - resistance * i) * dt
  check(regulator >= -(1e-9 + 1e-8 * voltageV * i * dt), 'regulator loss')
  return {id, torqueNm: i ? direction * efficiency * k * i : 0, currentA: i,
    duty, voltageV, emfV: disconnected ? 0 : emfV,
    copperJ: i * i * resistance * dt, regulatorJ: Math.max(0, regulator),
    gearJ: (1 - efficiency) * converted, outputJ: efficiency * converted}
}

export function solveElectricalSlice(config, state, commands, dt) {
  validateElectricalConfig(config)
  range(dt, Number.MIN_VALUE, Infinity, 'dt')
  const {battery, drives} = config
  const {cells, capacityAh, initialSOC, internalResistance: rs, cutoffPerCell} = battery
  const Q = 3600 * capacityAh
  record(state, ['soc', 'trip', ...ledger])
  range(state.soc, 0, initialSOC, 'soc')
  check([null, 'empty', 'brownout', 'insufficient-charge'].includes(state.trip), 'trip')
  audit(state, battery)
  const remaining = Q * initialSOC - state.chargeC
  check(remaining >= 0 && Math.abs(state.soc - remaining / Q) <= 1e-14 &&
    (state.trip !== 'empty' || !state.soc), 'charge balance')

  const byId = new Map()
  for (const cmd of list(commands, drives.length)) {
    fields(cmd, {duty: [0, 1], speed: [-Infinity, Infinity], maxTorque: [0, 1e12]},
      ['id', 'direction'])
    check([-1, 0, 1].includes(cmd.direction), 'direction')
    check(!byId.has(cmd.id), 'duplicate command')
    byId.set(cmd.id, cmd)
  }
  const channels = list(drives, drives.length).sort((a,b) => a.id < b.id ? -1 : 1)
    .map(d => {
      check(byId.has(d.id), 'missing command')
      return channel(d, byId.get(d.id))
    })

  const U = 3 * cells + 1.2 * cells * state.soc
  const draw = v => channels.reduce((sum, c) => sum + c.duty * c.current(v), 0)
  let trip = state.trip || (state.soc === 0 ? 'empty' : null)
  let attempted = null
  let busV = U, batteryA = 0, meanOCV = U
  if (!trip) {
    // V + (Rs + depletion slope) B(V) - U is strictly increasing.
    const slope = rs + 0.6 * cells * (dt / Q)
    let lo = 0, hi = U
    for (let n = 0; n < 64; n++) {
      const v = (lo + hi) / 2
      if (v + slope * draw(v) < U) lo = v
      else hi = v
    }
    busV = hi
    batteryA = draw(busV)
    const chargeC = batteryA * dt
    range(chargeC, 0, Infinity, 'trial charge')
    meanOCV = U - 0.6 * cells * (chargeC / Q)
    // Fail closed if an extreme dt exhausts voltage resolution.
    check(Math.abs(busV + rs * batteryA - meanOCV) <= 1e-10 * U, 'bus residual')
    if (chargeC > remaining) trip = 'insufficient-charge'
    else if (busV < cells * cutoffPerCell) trip = 'brownout'
    if (trip) {
      attempted = {busV, batteryA, chargeC}
      busV = meanOCV = U
      batteryA = 0
    }
  }
  const readings = channels.map(c => reading(c, busV, dt, !!trip))
  const chargeC = batteryA * dt
  const delta = {chargeC, chemicalJ: meanOCV * chargeC,
    internalJ: rs * batteryA * chargeC, terminalJ: busV * chargeC}
  for (const key of losses) delta[key] = readings.reduce((sum, r) => sum + r[key], 0)
  audit(delta, {...battery, initialSOC: state.soc})
  const next = {...state}
  for (const key of ledger) next[key] += delta[key]
  if (chargeC) {
    next.chargeC = Math.min(next.chargeC, Q * initialSOC)
    next.soc = Math.min(initialSOC, (Q * initialSOC - next.chargeC) / Q)
    if (!next.soc) trip = 'empty'
  }
  next.trip = trip
  audit(next, battery)
  return {state: next, trip, attempted, busV, meanOCV, batteryA, ...delta, drives: readings}
}
