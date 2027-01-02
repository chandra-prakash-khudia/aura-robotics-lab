import {mountDepthSensorPanel, validateSettings} from './depth-sensor-panel.mjs'

export const initial = {
  offset: [0, .18, .45], forward: [1, -.12, 0], up: [0, 0, 1],
  width: 80, height: 60, verticalFovDeg: 52, maxRange: 2
}

export async function dependencies() {
  const assemblyModule = await import('./assembly.mjs')
  const {demoProject, readProject, createSimulation} = await import('./articulation-project.mjs')
  const {createMechanicalWorld, DT} = await import('./mechanism3d.mjs')
  const {captureDepth} = await import('./perception.mjs')
  const {createDepthSensor} = await import('./depth-sensor.mjs')
  return {assemblyModule, demoProject, readProject, createSimulation, createMechanicalWorld, DT, captureDepth, createDepthSensor}
}

export function lab(api) {
  const {assemblyModule, demoProject, readProject, createSimulation, createMechanicalWorld, captureDepth, createDepthSensor} = api
  let current
  function observe(session, snapshot, tick) {
    const ideal = captureDepth(snapshot, session.config)
    const sample = session.rig?.push(tick, ideal)
    const frame = sample ? sample.delivered?.frame ?? null : ideal
    return {...session, tick, sample, frame}
  }

  // Commit only after both the camera and the new sensor accept tick zero.
  function start(project, config, params) {
    const simulation = createSimulation(project, createMechanicalWorld)
    const world = simulation.world ?? simulation
    const snapshot = world.snapshot()
    const parts = snapshot.parts.map(p => p.id)
    const part = parts.includes('pedestal') ? 'pedestal' : parts[0]
    if (!config) {
      // Ideal imports retain the original default-camera workflow.
      const previous = params ? current.config : null
      config = {...(previous ?? initial), part: parts.includes(previous?.part) ? previous.part : part}
    }
    const settings = params == null ? null : {...validateSettings(params), maxRange:config.maxRange}
    const rig = settings && createDepthSensor(settings)
    return current = observe({project, world, parts, config, settings, rig}, snapshot, 0)
  }
  return {
    load(text) {
      return start(text === undefined ? demoProject() : readProject(text, assemblyModule), null, current?.settings)
    },
    reset() { return start(current.project, current.config, current.settings) },
    setSensor(params) { return start(current.project, current.config, params) },
    apply(config) {
      if (current.settings) return start(current.project, config, current.settings)
      const frame = captureDepth(current.world.snapshot(), config)
      return current = {...current, config, frame}
    },
    step() {
      return current = observe(current, current.world.step(24), current.tick + 24)
    },
    json() {
      const {config, frame, settings, sample, tick} = current
      if (!frame) throw Error('Waiting for first delivery')
      if (!settings) return JSON.stringify({config, frame})
      const {captureTick, deliveryTick} = sample.delivered
      return JSON.stringify({config, settings, tick, captureTick, deliveryTick, frame})
    }
  }
}

const stops = [[255,240,153],[54,223,187],[48,117,219],[83,40,142]]
const blank = '#101520'
export function paint(depth, mask, frame, maxRange, parts) {
  const colors = new Map([[null, blank]])
  for (const [i,id] of frame.hitIds.entries()) {
    const x = i % frame.width, y = Math.floor(i / frame.width)
    if (!colors.has(id)) {
      colors.set(id, id === '@ground' ? '#8695aa' :
        `hsl(${parts.indexOf(id) * 137.508 % 360} 78% 64%)`)
    }
    mask.fillStyle = colors.get(id)
    depth.fillStyle = blank
    if (id !== null) {
      const t = 3 * Math.min(1, frame.depthM[i] / maxRange)
      const j = Math.min(2, Math.floor(t))
      const rgb = stops[j].map((v,k) => Math.round(v + (stops[j+1][k]-v)*(t-j)))
      depth.fillStyle = `rgb(${rgb.join(',')})`
    }
    depth.fillRect(x,y,1,1)
    mask.fillRect(x,y,1,1)
  }
  return colors
}

// Account for the centered object-fit:contain image inside each canvas.
export function pixel(frame, rect, x, y) {
  const {width,height} = frame
  const scale = Math.min(rect.width/width, rect.height/height)
  const col = Math.floor((x-rect.left-rect.width/2)/scale + width/2)
  const row = Math.floor((y-rect.top-rect.height/2)/scale + height/2)
  return col >= 0 && col < width && row >= 0 && row < height ? row*width+col : null
}

export function inspect(frame, i) {
  const xy = `(${i%frame.width}, ${Math.floor(i/frame.width)})`
  return xy + (frame.hitIds[i] === null ? '   No hit' :
    `   Range ${frame.rangeM[i].toFixed(4)} m   Depth ${frame.depthM[i].toFixed(4)} m   Object ${frame.hitIds[i]}`)
}

export function mount(api) {
  const byId = id => document.getElementById(id)
  const form = byId('camera'), fields = form.elements
  const engine = lab(api)
  const views = [byId('depth'),byId('mask')]
  const vectors = {offset:'Local offset · m', forward:'Local forward', up:'Local up'}
  for (const [key,title] of Object.entries(vectors)) {
    const group = document.createElement('fieldset')
    const legend = document.createElement('legend')
    legend.textContent = title
    group.append(legend)
    for (const axis of 'XYZ') {
      const input = document.createElement('input')
      Object.assign(input,{type:'number', step:'any', required:true, name:key+axis})
      const label = document.createElement('label')
      label.append(axis,input)
      group.append(label)
    }
    byId('vectors').append(group)
  }
  function config(read, applied) {
    const result = {part:fields.part.value}
    function number(name,value) {
      if (!read) fields[name].value = value
      return fields[name].valueAsNumber
    }
    for (const [key,value] of Object.entries(applied)) {
      if (key === 'part') continue
      result[key] = Array.isArray(value)
        ? value.map((v,i) => number(key+'XYZ'[i],v)) : number(key,value)
    }
    return result
  }

  let state, timer, index = null, destroyed = false
  function pause() {
    clearInterval(timer)
    timer = undefined
    byId('run').textContent = '▶ Run'
  }
  function attempt(action) {
    if (destroyed) return false
    byId('error').textContent = ''
    try { return action() } catch (error) {
      pause()
      byId('error').textContent = error.message || String(error)
      return false
    }
  }
  const toggle = byId('sampled')
  const container = byId('sensor')
  const panel = mountDepthSensorPanel(container, params => attempt(() => {
    const next = engine.setSensor(params)
    render(next)
    return next.sample
  }))
  toggle.checked = false
  toggle.onchange = () => {
    const previous = state?.settings
    const params = toggle.checked ? panel.read() : null
    if (params !== undefined) attempt(() => render(engine.setSensor(params)))
    toggle.checked = !!state?.settings
    container.hidden = !toggle.checked
    if (container.hidden && previous) panel.restore(previous)
  }
  function probe() {
    byId('probe').textContent = index === null ? 'Select a pixel' : inspect(state.frame,index)
  }
  function render(next) {
    const renderedWorld = state?.world
    state = next
    const {frame,config,parts,sample,tick} = next
    if (next.world !== renderedWorld) {
      pause()
      index = null
      if (sample) panel.reset(next.settings.periodTicks)
    }
    if (sample) panel.update(sample)
    const {width,height} = config
    const contexts = views.map(canvas => {
      canvas.width = width
      canvas.height = height
      canvas.setAttribute('aria-disabled',String(!frame))
      return canvas.getContext('2d')
    })
    const legend = byId('legend')
    legend.replaceChildren()
    byId('far').textContent = config.maxRange + ' m'
    byId('export').disabled = !frame
    const clock = `Simulation ${(tick/240).toFixed(3)} s · ${width} × ${height}`
    if (!frame) {
      byId('time').textContent = clock + ' · Waiting for first delivery'
      byId('probe').textContent = 'No frame delivered yet'
      byId('calibration').textContent = ''
      return
    }
    const {fx,fy,cx,cy,time} = frame
    byId('time').textContent = clock + (sample
      ? ` · Captured ${time.toFixed(3)} s · Delivered at tick ${sample.delivered.deliveryTick}`
      : ' · Ideal')
    const colors = paint(...contexts,frame,config.maxRange,parts)
    for (const [id,color] of colors) {
      const label = document.createElement('span')
      const swatch = document.createElement('i')
      swatch.style.background = color
      label.append(swatch,id ?? 'No hit')
      legend.append(label)
    }
    byId('calibration').textContent = `${config.part} · ${config.verticalFovDeg}° vertical\nfx ${fx.toFixed(3)}   fy ${fy.toFixed(3)}   cx ${cx}   cy ${cy} px`
    probe()
  }
  for (const canvas of views) {
    function select(event) {
      if (!state?.frame || destroyed) return
      index = pixel(state.frame,canvas.getBoundingClientRect(),event.clientX,event.clientY)
      probe()
    }
    canvas.onpointermove = canvas.onpointerdown = select
  }
  const clean = () => byId('dirty').textContent = 'Views and export use the applied camera.'
  function load(text,name) {
    const next = engine.load(text)
    fields.part.replaceChildren(...next.parts.map(id => new Option(id,id)))
    fields.part.value = next.config.part
    config(false,next.config)
    byId('source').textContent = name
    clean()
    render(next)
  }
  form.oninput = () => byId('dirty').textContent = 'Unapplied changes · export uses previous settings.'
  form.onsubmit = event => {
    event.preventDefault()
    attempt(() => {
      const next = engine.apply(config(true,state.config))
      index = null
      render(next)
      clean()
    })
  }
  const demo = () => attempt(() => load(undefined,'Articulation demo'))
  byId('demo').onclick = demo
  const file = byId('file')
  byId('import').onclick = () => file.click()
  file.onchange = async () => {
    const chosen = file.files[0]
    if (!chosen) return
    file.value = ''
    try {
      const text = await chosen.text()
      attempt(() => load(text,chosen.name))
    } catch (error) { byId('error').textContent = error.message }
  }
  const step = () => attempt(() => render(engine.step()))
  byId('run').onclick = () => {
    if (destroyed || !state) return
    if (timer !== undefined) return pause()
    timer = setInterval(step,100)
    byId('run').textContent = 'Ⅱ Pause'
  }
  byId('step').onclick = () => { pause(); step() }
  byId('reset').onclick = () => { pause(); attempt(() => render(engine.reset())) }
  byId('export').onclick = () => attempt(() => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([engine.json()],{type:'application/json'}))
    link.download = 'aura-perception.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),1000)
  })
  demo()
  window.addEventListener('pagehide',pause)
  return {pause, destroy() {
    destroyed = true
    pause()
    window.removeEventListener('pagehide',pause)
  }}
}

if (typeof document !== 'undefined') {
  dependencies().then(mount).catch(error => {
    document.getElementById('error').textContent = 'Camera unavailable · '+error.message
    document.getElementById('time').textContent = 'Offline'
  })
}
