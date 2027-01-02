export const initial = {
  offset: [0, .18, .45], forward: [1, -.12, 0], up: [0, 0, 1],
  width: 80, height: 60, verticalFovDeg: 52, maxRange: 2
}

export async function dependencies() {
  const assemblyModule = await import('./assembly.mjs')
  const {demoProject, readProject, createSimulation} = await import('./articulation-project.mjs')
  const {createMechanicalWorld, DT} = await import('./mechanism3d.mjs')
  const {captureDepth} = await import('./perception.mjs')
  return {assemblyModule, demoProject, readProject, createSimulation, createMechanicalWorld, DT, captureDepth}
}

export function lab(api) {
  const {assemblyModule, demoProject, readProject, createSimulation, createMechanicalWorld, DT, captureDepth} = api
  const ticks = Math.min(24, Math.max(1, Math.round(.1 / DT)))
  let current
  function start(project, config) {
    const simulation = createSimulation(project, createMechanicalWorld)
    const world = simulation.world ?? simulation
    const snapshot = world.snapshot()
    const parts = snapshot.parts.map(p => p.id)
    config ??= {...initial, part: parts.includes('pedestal') ? 'pedestal' : parts[0]}
    const frame = captureDepth(snapshot, config)
    return current = {project, world, parts, config, frame}
  }
  return {
    load(text) {
      return start(text === undefined ? demoProject() : readProject(text, assemblyModule))
    },
    reset() { return start(current.project, current.config) },
    apply(config) {
      const frame = captureDepth(current.world.snapshot(), config)
      return current = {...current, config, frame}
    },
    step() {
      const frame = captureDepth(current.world.step(ticks), current.config)
      return current = {...current, frame}
    },
    json() {
      return JSON.stringify({config: current.config, frame: current.frame})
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

function mount(api) {
  const byId = id => document.getElementById(id)
  const form = byId('camera'), fields = form.elements
  const engine = lab(api)
  const views = [byId('depth'), byId('mask')]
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

  let state, timer, index = null
  function pause() {
    clearInterval(timer)
    timer = undefined
    byId('run').textContent = '▶ Run'
  }
  function attempt(action) {
    byId('error').textContent = ''
    try { action() } catch (error) {
      pause()
      byId('error').textContent = error.message || String(error)
    }
  }
  function probe() {
    byId('probe').textContent = index === null ? 'Select a pixel' : inspect(state.frame,index)
  }
  function render(next) {
    state = next
    const {frame,config,parts} = next
    const {width,height,fx,fy,cx,cy,time} = frame
    const contexts = views.map(canvas => {
      canvas.width = width
      canvas.height = height
      return canvas.getContext('2d')
    })
    const colors = paint(...contexts,frame,config.maxRange,parts)
    const legend = byId('legend')
    legend.replaceChildren()
    for (const [id,color] of colors) {
      const label = document.createElement('span')
      const swatch = document.createElement('i')
      swatch.style.background = color
      label.append(swatch,id ?? 'No hit')
      legend.append(label)
    }
    byId('far').textContent = config.maxRange + ' m'
    byId('time').textContent = time.toFixed(3)+' s  ·  '+width+' × '+height
    byId('calibration').textContent = `${config.part} · ${config.verticalFovDeg}° vertical\nfx ${fx.toFixed(3)}   fy ${fy.toFixed(3)}   cx ${cx}   cy ${cy} px`
    probe()
  }
  for (const canvas of views) {
    function select(event) {
      if (!state) return
      index = pixel(state.frame,canvas.getBoundingClientRect(),event.clientX,event.clientY)
      probe()
    }
    canvas.onpointermove = canvas.onpointerdown = select
  }
  const clean = () => byId('dirty').textContent = 'Views and export use the applied camera.'
  function load(text,name) {
    const next = engine.load(text)
    pause()
    fields.part.replaceChildren(...next.parts.map(id => new Option(id,id)))
    fields.part.value = next.config.part
    config(false,next.config)
    byId('source').textContent = name
    index = null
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
}

if (typeof document !== 'undefined') {
  dependencies().then(mount).catch(error => {
    document.getElementById('error').textContent = 'Camera unavailable · '+error.message
    document.getElementById('time').textContent = 'Offline'
  })
}
