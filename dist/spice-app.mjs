// Parameter tuples contain default, minimum, maximum and SI unit.
export const devices = {
  R: ['Resistor', {ohms: [10000, 1, 1e9, 'Ω']}],
  C: ['Capacitor', {farads: [1e-6, 1e-12, .01, 'F']}],
  L: ['Inductor', {henries: [.001, 1e-9, 10, 'H']}],
  V: ['Voltage', {volts: [5, -12, 12, 'V']}],
  D: ['Diode', {is: [1e-14, 1e-18, 1e-6, 'A'], n_factor: [1, .5, 4, ''], rs: [1, 0, 1000, 'Ω']}],
  M: ['NMOS', {vto: [1, .1, 10, 'V'], kp: [.001, 1e-7, 1, 'A/V²'], lambda: [.02, 0, 1, 'V⁻¹']}]
}
const pins = type => type === 'M' ? ['d','g','s','b'] : ['p','n']
export function component(type, p = 'out', n = '0') {
  const part = type === 'M' ? {type, d:p, g:'supply', s:n, b:n} : {type,p,n}
  for (const [key,[value]] of Object.entries(devices[type][1])) part[key] = value
  return part
}

const transient = {kind:'tran', step:.00005, stop:.03}
export function example(name) {
  const end = {divider:'R', rc:'C', diode:'D', mos:'M'}[name]
  const node = name === 'divider' ? 'mid' : 'out'
  return {
    analysis: name === 'rc' ? {...transient} : {kind:'op'},
    components: [component('V','supply'), component('R','supply',node), component(end,node)]
  }
}

function check(ok, message = 'Invalid circuit fields') {
  if (!ok) throw Error(message)
}
function fields(obj, keys) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k)))
}
function bounded(value, min, max, key) {
  check(Number.isFinite(value) && value >= min && value <= max, key + ' outside SI bounds')
}
export function serialize(spec) {
  fields(spec, ['analysis','components'])
  const {analysis:a, components} = spec
  if (a?.kind === 'op') fields(a,['kind'])
  else {
    fields(a,['kind','step','stop'])
    check(a.kind === 'tran')
    for (const k of ['step','stop']) bounded(a[k],1e-9,1,k)
    bounded(a.stop/a.step,1,4000,'stop/step')
  }
  check(Array.isArray(components) && components.length >= 1 && components.length <= 64,
    'Use 1–64 components')
  const nodes = new Set()
  for (const part of components) {
    const type = part?.type
    check(typeof type === 'string' && Object.hasOwn(devices,type),'Unsupported component')
    const params = devices[type][1]
    fields(part,['type',...pins(type),...Object.keys(params)])
    const labels = pins(type).map(k => part[k])
    for (const label of labels) {
      check(typeof label === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(label),'Invalid node name')
      nodes.add(label)
    }
    check(new Set(labels).size > 1,'Shorted component')
    for (const [k,[,min,max]] of Object.entries(params)) bounded(part[k],min,max,k)
  }
  check(nodes.has('0') && nodes.size <= 33,'Connect ground 0 and use at most 32 other nodes')
  return JSON.stringify(spec)
}

export function project(data) {
  const wrapped = data && Object.hasOwn(data,'circuit')
  if (wrapped) fields(data,['circuit','labels'])
  const circuit = wrapped ? data.circuit : data
  serialize(circuit)
  const labels = wrapped ? data.labels : circuit.components.map((p,i) => p.type + (i+1))
  check(Array.isArray(labels) && labels.length === circuit.components.length &&
    labels.every(s => typeof s === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(s)) &&
    new Set(labels).size === labels.length,'Use unique labels of 1–32 letters, digits or underscores')
  return {circuit,labels}
}

export function connections({components}, labels) {
  const map = new Map()
  components.forEach((part,i) => {
    for (const pin of pins(part.type)) {
      const node = part[pin]
      if (!map.has(node)) map.set(node,[])
      map.get(node).push(labels[i] + '.' + pin.toUpperCase())
    }
  })
  return map
}

export function plotPoints(seconds, volts) {
  const low = Math.min(...volts), high = Math.max(...volts)
  const duration = seconds.at(-1) - seconds[0]
  return {low, high, points: seconds.map((t,i) => [
    duration ? (t-seconds[0])/duration : .5,
    high === low ? .5 : (high-volts[i])/(high-low)
  ])}
}

const fmt = n => Number(n.toPrecision(7)).toString()
function draw(canvas, seconds, volts) {
  const ctx = canvas.getContext('2d')
  const {low,high,points} = plotPoints(seconds,volts)
  ctx.clearRect(0,0,800,400)
  ctx.font = '20px monospace'
  ctx.fillStyle = '#d6eee8'
  ctx.strokeStyle = '#406467'
  for (let i=0;i<=4;i++) {
    const y = 36+i*76
    ctx.fillRect(160,y,605,1)
    if (low !== high || i === 2)
      ctx.fillText((high-(high-low)*i/4).toPrecision(4)+' V',8,y+6,145)
  }
  ctx.fillText(fmt(seconds[0])+' s',160,380,260)
  ctx.textAlign = 'right'
  ctx.fillText(fmt(seconds.at(-1))+' s',765,380,260)
  ctx.textAlign = 'left'
  ctx.strokeStyle = '#71f3b7'
  ctx.lineWidth = 4
  ctx.beginPath()
  for (const [x,y] of points) ctx.lineTo(160+x*605,36+y*304)
  ctx.stroke()
  if (points.length === 1) ctx.fillRect(459,185,8,8)
}

function start() {
  const $ = id => document.getElementById(id)
  const status = message => $('status').textContent = message
  const element = (tag,text='') => {
    const el = document.createElement(tag)
    el.textContent = text
    return el
  }
  let circuit, labels, revision = 0, pending
  function clear() {
    revision++
    pending?.abort()
    $('output').hidden = true
    $('trace').onchange = null
    document.querySelector('table').replaceChildren()
    $('engine').textContent = 'ngspice · version unavailable'
    status('Run to calculate node voltages relative to ground.')
  }
  function update() {
    clear()
    const tran = $('kind').value === 'tran'
    $('timing').hidden = $('timing').disabled = !tran
    circuit.analysis = tran ? {kind:'tran',step:$('step').valueAsNumber,stop:$('stop').valueAsNumber} : {kind:'op'}
    $('nodes').replaceChildren()
    for (const [node, ends] of connections(circuit,labels)) {
      const row = element('div')
      row.append(element('b', node === '0' ? '⏚ 0' : '● '+node), ...ends.map(e => element('span',e)))
      $('nodes').append(row)
    }
  }
  function render() {
    $('parts').replaceChildren()
    circuit.components.forEach((part,i) => {
      const row = element('article')
      row.append(element('strong',part.type))
      function field(key,value,set,bounds) {
        const label = element('label',key)
        const input = element('input')
        input.required = true
        if (bounds) {
          const [,min,max,unit] = bounds
          Object.assign(input,{type:'number',min,max,step:'any'})
          label.append(element('small',min+' … '+max+' '+unit))
        } else {
          input.maxLength = 32
          input.pattern = '[A-Za-z0-9_]{1,32}'
        }
        input.value = Number.isNaN(value) ? '' : value
        input.oninput = () => set(bounds ? input.valueAsNumber : input.value)
        label.append(input)
        row.append(label)
      }
      field('Label',labels[i],v => labels[i]=v)
      for (const pin of pins(part.type)) field(pin.toUpperCase(),part[pin],v => part[pin]=v)
      for (const [k,bounds] of Object.entries(devices[part.type][1]))
        field(k,part[k],v => part[k]=v,bounds)
      const remove = element('button','Remove')
      remove.type = 'button'
      remove.onclick = () => {
        circuit.components.splice(i,1)
        labels.splice(i,1)
        render()
      }
      row.append(remove)
      $('parts').append(row)
    })
    update()
  }
  function open(data) {
    const next = project(data)
    circuit = next.circuit
    labels = next.labels
    $('kind').value = circuit.analysis.kind
    for (const k of ['step','stop']) $(k).value = circuit.analysis[k] ?? transient[k]
    render()
  }
  for (const [type,[name]] of Object.entries(devices)) {
    const button = element('button','+ '+name)
    button.type = 'button'
    button.onclick = () => {
      if (labels.length >= 64) return status('64 component limit')
      let n = 1
      while (labels.includes(type+n)) n++
      labels.push(type+n)
      circuit.components.push(component(type))
      render()
    }
    $('palette').append(button)
  }
  $('bench').oninput = event => {
    if (event.target !== $('trace')) update()
  }
  $('example').onchange = event => {
    if (event.target.value) open(example(event.target.value))
    event.target.value = ''
  }
  $('load').onclick = () => $('file').click()
  $('file').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    clear()
    const id = revision
    try {
      check(file.size <= 65536,'File exceeds 65536 bytes')
      const text = await file.text()
      if (id === revision) open(JSON.parse(text))
    } catch (e) { if (id === revision) status(e.message) }
  }
  $('save').onclick = () => {
    try {
      const data = JSON.stringify(project({circuit,labels}),null,2)
      const link = element('a')
      link.download = 'circuit.json'
      link.href = URL.createObjectURL(new Blob([data],{type:'application/json'}))
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href),1000)
    } catch (e) { status(e.message) }
  }
  function show({version,seconds,volts}) {
    const names = Object.keys(volts)
    const table = document.querySelector('table')
    const header = table.createTHead().insertRow()
    if (seconds) header.append(element('th','Time (s)'))
    for (const name of names) header.append(element('th',name+' (V)'))
    const body = table.createTBody()
    const count = seconds?.length ?? 1
    for (let i=0;i<count;i++) {
      const row = body.insertRow()
      if (seconds) row.insertCell().textContent = fmt(seconds[i])
      for (const name of names) row.insertCell().textContent = fmt(volts[name][i])
    }
    const canvas = document.querySelector('canvas')
    canvas.hidden = $('traceLabel').hidden = !seconds
    if (seconds) {
      const trace = $('trace')
      trace.replaceChildren(...names.map(n => new Option(n,n)))
      trace.value = names.find(n => Math.min(...volts[n]) !== Math.max(...volts[n])) ?? names[0]
      trace.onchange = () => draw(canvas,seconds,volts[trace.value])
      trace.onchange()
    }
    $('engine').textContent = 'ngspice · '+(version ?? 'version unavailable')
    status(seconds ? count+' adaptive samples' : 'DC operating point · ground = 0 V')
    $('output').hidden = false
  }
  $('bench').onsubmit = async event => {
    event.preventDefault()
    clear()
    const id = revision
    try {
      const body = serialize(project({circuit,labels}).circuit)
      pending = new AbortController()
      status('Running ngspice…')
      const response = await fetch('/api/spice',{method:'POST',headers:{'Content-Type':'application/json'},
        body,signal:pending.signal,mode:'same-origin',redirect:'error',credentials:'omit'})
      const result = await response.json()
      if (id !== revision) return
      check(response.ok && !result.error && result.engine === 'ngspice',result.error || 'Invalid backend response')
      show(result)
    } catch (e) {
      if (id === revision) status(e instanceof TypeError || e instanceof SyntaxError ? 'Local ngspice service unavailable' : e.message)
    }
  }
  open(example('divider'))
}
if (typeof document !== 'undefined') start()
