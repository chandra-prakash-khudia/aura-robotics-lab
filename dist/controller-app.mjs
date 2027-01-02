import {createMissionStore, limit, parse, schema, poweredSchema, defaultPower} from './controller-mission.mjs'

const transferKey = 'aura:controller:transfer:v1'
const pretty = value => JSON.stringify(value,null,2)

function download(json) {
  const url = URL.createObjectURL(new Blob([json], {type:'application/json'}))
  const link = document.createElement('a')
  link.href = url
  link.download = 'mission.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

const fields = {
  angle:['Angle','rad'], speed:['Speed','rad/s'], distance:['Distance','m'],
  gyro:['Angular velocity','rad/s'], angularVelocity:['Angular velocity','rad/s'],
  angularRate:['Angular rate','rad/s'], specificForce:['Specific force','m/s²'],
  acceleration:['Acceleration','m/s²'], accel:['Acceleration','m/s²'],
  hit:['Hit',''], hitId:['Hit ID',''], hitPart:['Hit part','']
}

function measurement(value) {
  if (value === null) return 'null (no measurement)'
  if (typeof value === 'number') return String(Number(value.toPrecision(6)))
  if (Array.isArray(value)) return '[' + value.map(measurement).join(', ') + ']'
  if (typeof value === 'object')
    return Object.entries(value).map(([k,v]) => k + ' ' + measurement(v)).join(', ')
  return String(value)
}

export function formatReading({id,type,...values}) {
  const lines = Object.entries(values).map(([key,value]) => {
    const [label,unit] = fields[key] ?? [key,'']
    return '  ' + label + (unit ? ' (' + unit + ')' : '') + ': ' + measurement(value)
  })
  return [[id,type].filter(Boolean).join(' · '),...lines].join('\n')
}

function unit(value,suffix) {
  return Number.isFinite(value) ? measurement(value) + ' ' + suffix : 'unavailable'
}

function tripText(power) {
  if (!power) return ''
  const label = 'Trip: ' + (power.trip ?? 'none')
  const trial = power.attempted
  if (!trial) return label
  return label + ' · Rejected attempt (not delivered): bus ' + unit(trial.busV,'V') +
    ', battery ' + unit(trial.batteryA,'A') + ', charge ' + unit(trial.chargeC,'C')
}

function telemetry(power) {
  const state = power.state
  const energy = ['chemical','internal','terminal','copper','regulator','gear','output']
  return [
    'Bus ' + unit(power.busV,'V') + ' · Battery ' + unit(power.batteryA,'A') +
      ' · SOC ' + unit(Number.isFinite(state.soc) ? state.soc * 100 : undefined,'%'),
    ...power.drives.map(d => d.id + '  ' + unit(d.torqueNm,'N·m') + '  ' + unit(d.currentA,'A')),
    '', 'Cumulative charge drawn  ' + unit(state.chargeC,'C'), 'Cumulative energy',
    ...energy.map(key => key + '  ' + unit(state[key + 'J'],'J')),
    'Actual mechanical work  ' + unit(power.actualWorkJ,'J'),
    'Work residual  ' + unit(power.workResidualJ,'J')
  ].join('\n')
}

export function mount(doc, deps, viewport, host = window, save = download) {
  const store = createMissionStore(deps)
  const el = id => doc.getElementById(id)
  const view = viewport(el('view'))
  const show = (id,text) => {
    const node = el(id)
    if (node && node.textContent !== text) node.textContent = text
  }
  let active, running = false, dirty = false, failed = false
  let request, previous, credit = 0, revision = 0
  const finished = () => ['completed','fault'].includes(active.frame.status)
  function controls() {
    el('pause').disabled = !running
    el('run').disabled = el('step').disabled = running || dirty || failed || finished()
    el('save').disabled = dirty
  }
  function stop() {
    if (request != null) host.cancelAnimationFrame(request)
    request = undefined
    running = false
  }
  function render() {
    const {state,readings,pc,status,fault} = active.frame
    if (finished()) stop()
    controls()
    show('status', status === 'running' && !running ? 'paused' : status)
    show('time',state.time.toFixed(6))
    show('pc',String(pc))
    show('angles', state.joints.map(j => j.id + '  ' + j.angle.toFixed(5)).join('\n') || 'No joints')
    show('readings',readings.map(formatReading).join('\n\n') || 'No sensors')
    show('trip',tripText(state.power))
    show('telemetry', state.power ? telemetry(state.power) : 'Not powered')
    if (fault) show('error',fault)
    view.draw(state.parts,null)
  }
  const mode = el('mode')
  const battery = () => mode?.value === 'battery'
  function notice() {
    if (el('power-panel')) el('power-panel').hidden = !battery()
    const applied = active.mission.power ? 'Battery' : 'Ideal'
    show('notice', (dirty ? 'Unbuilt edits. Build to apply or reset to discard.' : 'Mission ready') +
      ' Applied mode: ' + applied + '.')
  }
  function install(candidate, source, draft = '') {
    stop()
    revision++
    active = candidate
    credit = 0
    dirty = failed = false
    if (source) show('source',source)
    show('design',pretty(active.mission.design))
    for (const key of ['sensors','program']) el(key).value = pretty(active.mission[key])
    if (mode) {
      mode.value = active.mission.power ? 'battery' : 'ideal'
      el('power').value = active.mission.power ? pretty(active.mission.power) : draft
    }
    show('error','')
    notice()
    render()
  }
  function attempt(action) {
    try { action() } catch (error) { show('error',error.message) }
  }
  function advance(count) {
    try {
      for (let i=0; i<count && !finished(); i++) active.frame = active.controller.step(1)
      render()
    } catch (error) {
      stop()
      failed = true
      controls()
      show('status','stopped')
      show('error',error.message)
    }
  }
  function animate(now) {
    request = undefined
    if (!running) return
    credit += Math.min(100, Math.max(0,now-previous)) * 240
    previous = now
    const count = Math.floor(credit/1000)
    credit -= count*1000
    if (count) advance(count)
    if (running) request = host.requestAnimationFrame(animate)
  }
  function button(id,action) {
    const control = el(id)
    if (control) control.onclick = () => { if (!control.disabled) attempt(action) }
  }
  button('fit',() => view.reset())
  button('zoom-in',() => view.magnify(1.25))
  button('zoom-out',() => view.magnify(.8))
  const hidden = () => doc.hidden || doc.visibilityState === 'hidden'
  button('run',() => {
    if (hidden()) return
    previous = host.performance.now()
    running = true
    controls()
    show('status','running')
    request = host.requestAnimationFrame(animate)
  })
  function pause() {
    stop()
    controls()
    show('status','paused')
  }
  doc.addEventListener?.('visibilitychange',() => {
    if (running && hidden()) pause()
  })
  button('pause',pause)
  button('step',() => advance(1))
  button('reset',() => install(store.open(active.json)))
  button('demo',() => install(store.demo(),'Demo · Two-link arm'))
  button('powered-demo',() => install(store.poweredDemo(),'Demo · Battery arm'))
  button('save',() => save(active.json))
  function editor(key) {
    try { return parse(el(key).value) }
    catch (error) { throw new Error(key + ' JSON: ' + error.message) }
  }
  button('build',() => {
    const value = {schema:battery() ? poweredSchema : schema, design:active.mission.design,
      sensors:editor('sensors'), program:editor('program')}
    if (battery()) value.power = editor('power')
    install(store.build(value), null, el('power')?.value)
  })
  function edit() {
    revision++
    dirty = true
    stop()
    render()
    notice()
    show('error','')
  }
  for (const key of ['sensors','program','power']) if (el(key)) el(key).oninput = edit
  function defaults() {
    el('power').value = pretty(defaultPower(active.mission.design))
    edit()
  }
  button('defaults',defaults)
  if (mode) mode.onchange = () => {
    edit()
    if (battery() && !el('power').value) attempt(defaults)
  }
  el('file').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    const token = ++revision
    try {
      if (file.size > limit) throw new Error('File exceeds 512 KiB')
      const text = await file.text()
      if (token === revision) install(store.open(text),'Imported · ' + file.name)
    } catch (error) {
      if (token === revision) show('error',error.message)
    }
  }
  install(store.demo(),'Demo · Two-link arm')
  attempt(() => {
    const text = host.sessionStorage?.getItem(transferKey)
    if (text != null) {
      install(store.open(text,true),'Imported · Articulation transfer')
      host.sessionStorage.removeItem(transferKey)
    }
  })
}

if (typeof document !== 'undefined') {
  try {
    const [project,engine,sensors,controller,{viewport}] = await Promise.all([
      import('./articulation-project.mjs'), import('./mechanism3d.mjs'),
      import('./robot-sensors.mjs'), import('./robot-controller.mjs'), import('./hinge-render.mjs')
    ])
    const deps = {...project,createMechanicalWorld:engine.createMechanicalWorld,
      createSensorRig:sensors.createSensorRig,validateProgram:controller.validateProgram,
      createController:controller.createController}
    try {
      const [wrapper,electrical] = await Promise.all([
        import('./powered-world.mjs'), import('./electrical-drive.mjs')
      ])
      deps.createPoweredWorld = wrapper.createPoweredWorld
      deps.validateElectricalConfig = electrical.validateElectricalConfig
    } catch (error) {
      deps.validateElectricalConfig = () => { throw new Error('Battery mode unavailable: ' + error.message) }
    }
    mount(document,deps,viewport)
  } catch (error) {
    document.getElementById('error').textContent = 'Controller Lab startup failed: ' + error.message
  }
}
