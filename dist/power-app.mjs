import { DT, createPowerLab, validateConfig } from './power.mjs'
import { fields, controls, presets, advance, track, traces, plot, readings, format, serialize, parseConfig } from './power-render.mjs'

const byId = id => document.getElementById(id)
const form = byId('setup')
const history = []
const meters = document.querySelectorAll('[data-value]')
let lab, running = false, previous, carry = 0, frame, motion

byId('fields').innerHTML = controls()
const charts = traces.map(([name, unit, read]) => {
  const row = document.createElement('div')
  row.innerHTML = `<div>${name}<small></small></div>
    <svg viewBox="0 0 600 80" preserveAspectRatio="none" aria-hidden="true">
      <polyline vector-effect="non-scaling-stroke"/><circle cx="600" r="3"/>
    </svg><small class="trend"></small>`
  byId('charts').append(row)
  return { read, unit, scale: row.querySelector('small'), trend: row.querySelector('.trend'),
    line: row.querySelector('polyline'), dot: row.querySelector('circle') }
})

function sample() {
  motion = track(history, lab.snapshot())
}

function paint() {
  const s = history.at(-1)
  const values = readings(s)
  for (const el of meters) {
    const key = el.dataset.value
    el.textContent = (key === 'duty' ? Math.round(values[key]) : format(values[key])) + el.dataset.unit
  }
  byId('charge').value = s.soc
  byId('clock').textContent = s.t.toFixed(3) + ' s'
  byId('motion').textContent = motion
  const status = (running ? 'Running' : 'Paused') + (s.depleted ? ' · Depleted' : '')
  if (byId('status').textContent !== status) byId('status').textContent = status
  for (const { read, unit, scale, trend, line, dot } of charts) {
    const { peak, points, tip, summary } = plot(history, read, DT)
    scale.textContent = `0 – ${format(peak)} ${unit}`
    trend.textContent = summary + ' ' + unit
    line.setAttribute('points', points)
    dot.setAttribute('cy', tip)
  }
}

function step(count) {
  for (let i = 0; i < count; i++) {
    lab.step()
    sample()
  }
  if (count) paint()
}

function animate(now) {
  const elapsed = advance(now - previous, DT, carry)
  previous = now
  carry = elapsed.carry
  step(elapsed.steps)
  frame = requestAnimationFrame(animate)
}

function playback(active) {
  cancelAnimationFrame(frame)
  running = active
  byId('run').textContent = active ? 'Pause' : 'Run'
  if (active) {
    previous = performance.now()
    frame = requestAnimationFrame(animate)
  }
}

function restart(duty = 0) {
  playback(false)
  carry = history.length = 0
  lab.reset()
  lab.setDuty(duty)
  byId('duty').value = duty * 100
  const config = lab.config()
  for (const [key] of fields) form.elements.namedItem(key).value = config[key]
  byId('load').textContent = config.loadTorque + ' N·m'
  byId('error').textContent = byId('import').textContent = ''
  sample()
  paint()
}

function configure(partial, duty) {
  lab = createPowerLab(validateConfig(partial))
  restart(duty)
}

for (const [name, config, duty] of presets) {
  const button = document.createElement('button')
  button.textContent = name
  button.onclick = () => configure(config, duty)
  byId('presets').append(button)
}
form.onsubmit = event => {
  event.preventDefault()
  try {
    configure(Object.fromEntries(fields.map(([key]) => [key, form.elements.namedItem(key).valueAsNumber])))
  } catch (error) {
    byId('error').textContent = error.message
  }
}
byId('run').onclick = () => { playback(!running); paint() }
byId('step').onclick = () => { playback(false); step(1) }
byId('reset').onclick = () => restart()
byId('duty').oninput = event => { lab.setDuty(event.target.valueAsNumber / 100); sample(); paint() }
byId('export').onclick = () => {
  const data = new Blob([serialize(lab.config(), lab.snapshot())], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(data)
  link.download = 'aura-power.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

if (location.search) {
  try {
    const config = parseConfig(new URLSearchParams(location.search))
    if (!config) throw new Error('Empty setup')
    configure(config, .8)
    byId('import').textContent = 'Builder setup applied.'
  } catch {
    configure({}, .8)
    byId('import').textContent = 'Invalid builder setup. Using defaults.'
  }
} else configure({}, .8)
for (const id of ['run', 'step', 'reset', 'duty', 'export']) byId(id).disabled = false
