import {createMissionStore, limit, parse} from './controller-mission.mjs'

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

export function mount(doc, deps, viewport, host = window, save = download) {
  const store = createMissionStore(deps)
  const el = id => doc.getElementById(id)
  const view = viewport(el('view'))
  const show = (id,text) => {
    const node = el(id)
    if (node.textContent !== text) node.textContent = text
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
    if (fault) show('error',fault)
    view.draw(state.parts,null)
  }
  function install(candidate, source) {
    stop()
    revision++
    active = candidate
    credit = 0
    dirty = failed = false
    if (source) show('source',source)
    show('design',pretty(active.mission.design))
    for (const key of ['sensors','program']) el(key).value = pretty(active.mission[key])
    show('error','')
    show('notice','Mission ready')
    render()
  }
  function attempt(action) {
    try { action() } catch (error) { show('error',error.message) }
  }
  function advance(count) {
    try {
      // The controller can coast after end. Check each tick before advancing again.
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
    control.onclick = () => { if (!control.disabled) attempt(action) }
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
  button('save',() => save(active.json))
  function editor(key) {
    try { return parse(el(key).value) }
    catch (error) { throw new Error(key + ' JSON: ' + error.message) }
  }
  button('build',() => install(store.build({...active.mission,
    sensors:editor('sensors'), program:editor('program')})))
  for (const key of ['sensors','program']) el(key).oninput = () => {
    revision++
    dirty = true
    stop()
    render()
    show('notice','Unbuilt edits. Build to apply or reset to discard.')
    show('error','')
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
    mount(document,{...project,createMechanicalWorld:engine.createMechanicalWorld,
      createSensorRig:sensors.createSensorRig,validateProgram:controller.validateProgram,
      createController:controller.createController}, viewport)
  } catch (error) {
    document.getElementById('error').textContent = 'Controller Lab startup failed: ' + error.message
  }
}
