export const fields = [
  ['cells', 'Series cells', '', 1, 8],
  ['capacityAh', 'Capacity', 'Ah', .1, 20],
  ['internalResistance', 'Pack resistance', 'Ω', 0, 1],
  ['initialSOC', 'Initial SOC', 'fraction', 0, 1],
  ['resistance', 'Winding resistance', 'Ω', .05, 10],
  ['torqueConstant', 'Torque constant K', 'N·m/A', .001, .2],
  ['inertia', 'Inertia', 'kg·m²', .00001, .05],
  ['viscousFriction', 'Viscous friction', 'N·m·s/rad', 0, .02],
  ['loadTorque', 'Load torque', 'N·m', 0, 2]
]

export function parseConfig(params) {
  if (!params.size) return null
  const config = {}
  if (params.size !== fields.length) throw new Error('Expected nine settings')
  for (const [key,,, min, max] of fields) {
    const raw = params.get(key)
    const value = Number(raw)
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ||
        !Number.isFinite(value) || value < min || value > max ||
        (key === 'cells' && !Number.isInteger(value))) {
      throw new Error('Invalid ' + key)
    }
    config[key] = value
  }
  return config
}

export function controls() {
  return fields.map(([key, label, unit, min, max], i) =>
    (i === 0 ? '<h3>Battery</h3>' : i === 4 ? '<h3>Motor &amp; load</h3>' : '') +
    `<label>${label} <small>${unit}</small>
      <input required type="number" name="${key}" min="${min}" max="${max}" step="${key === 'cells' ? 1 : 'any'}">
    </label>`).join('')
}

export const presets = [
  ['No-load', { loadTorque: 0 }, .8],
  ['Loaded', {}, .8],
  ['Stall', { loadTorque: 1 }, 1],
  ['Low-SOC', { initialSOC: .005, capacityAh: .1 }, .8]
]

export function advance(elapsedMs, dt, carry) {
  const total = carry + Math.min(100, Math.max(0, elapsedMs)) / 1000
  const steps = Math.floor(total / dt + 1e-10)
  return { steps, carry: Math.max(0, total - steps * dt) }
}

export const rpm = s => s.omega * 30 / Math.PI
export const traces = [
  ['Speed', 'RPM', rpm],
  ['Motor current', 'A', s => s.motorCurrent],
  ['Bus voltage', 'V', s => s.busVoltage]
]

const windowTicks = 8 * 240
export function record(history, snapshot) {
  const last = history.at(-1)
  if (last && (last.tick === snapshot.tick || last.tick % 4)) history.pop()
  history.push(snapshot)
  while (history[0].tick < snapshot.tick - windowTicks) history.shift()
}

// Observe every tick and duty edit, even between paints.
export function track(history, s) {
  const stopped = !s.omega && s.motorTorque > 0
  const since = stopped ? history.at(-1)?.since ?? s.tick : null
  record(history, { ...s, since })
  if (s.omega > 0) return s.motorTorque ? 'Driving' : 'Coasting'
  if (!stopped) return 'At rest'
  return s.tick - since >= 60 ? 'Stalled' : 'Starting'
}

export function plot(history, read, dt) {
  const end = history.at(-1)?.tick ?? 0
  const visible = history.filter(s => (end - s.tick) * dt <= 8)
  const values = visible.map(read)
  const high = Math.max(...values, 0)
  const peak = high || 1
  const points = visible.map(({ tick }, i) => {
    const x = 600 * (1 - (end - tick) * dt / 8)
    return `${x.toFixed(2)},${(76 - 72 * values[i] / peak).toFixed(2)}`
  })
  const first = values[0], last = values.at(-1)
  const trend = last > first ? 'Up' : last < first ? 'Down' : 'Unchanged overall'
  const summary = values.length ? `${trend} from ${format(first)} to ${format(last)}, low ${format(Math.min(...values))}, high ${format(high)}` : 'No samples'
  return { peak, points: points.join(' '), tip: points.at(-1)?.split(',')[1], summary }
}

export function format(n) {
  return n !== 0 && Math.abs(n) < .01 ? n.toPrecision(3) :
    n.toFixed(Math.abs(n) >= 100 ? 1 : Math.abs(n) < 1 ? 3 : 2)
}

export function readings(s) {
  return { ...s, rpm: rpm(s), soc: 100 * s.soc, duty: 100 * s.duty }
}

export function serialize(config, snapshot) {
  return JSON.stringify({ config, snapshot }, null, 2)
}
