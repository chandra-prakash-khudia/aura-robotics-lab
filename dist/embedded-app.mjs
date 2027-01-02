const program = (...instructions) => ({schema:'aura-mcu-v1', instructions})
const output = pin => ({op:'pinMode', pin, mode:'output'})
const set = value => ({op:'set', reg:1, value})
const write = () => ({op:'digitalWrite', pin:7, reg:1})
const read = () => ({op:'analogRead', channel:0, reg:0})
const wait = ms => ({op:'wait', ms})
const jump = target => ({op:'jump', target})

export const presets = {
  blink: program(output(7), set(1), write(), wait(250), set(0), write(), wait(250), jump(1)),
  knob: program(output(3), read(), set(32),
    {op:'iflt', reg:0, value:341, target:7}, set(128),
    {op:'iflt', reg:0, value:682, target:7}, set(240),
    {op:'pwmWrite', pin:3, reg:1}, {op:'serial', reg:0}, wait(20), jump(1)),
  hysteresis: program(output(7), read(),
    {op:'iflt', reg:0, value:350, target:5},
    {op:'ifgt', reg:0, value:700, target:7}, jump(8),
    set(0), jump(8), set(1), write(), {op:'serial', reg:1}, wait(20), jump(1))
}

export function adcCode(volts) {
  const lower = Math.floor(volts * 310)
  return volts >= (lower + .5) / 310 ? lower + 1 : lower
}

export function checkInputs(inputs) {
  const valid = (a, n, test) => Array.isArray(a) && a.length === n && Array.from(a).every(test)
  if (!inputs || Object.keys(inputs).length !== 2 ||
      !valid(inputs.digital, 8, x => typeof x === 'boolean') ||
      !valid(inputs.analog, 4, x => Number.isFinite(x) && x >= 0 && x <= 3.3)) {
    throw Error('Expected eight digital switches and four voltages from 0 to 3.3 V.')
  }
  return inputs
}

export const stopped = state => ['fault','halted'].includes(state.status)

export function createLab(createVirtualMcu) {
  let device, state, source, history
  function validate(text) {
    if (typeof text !== 'string') throw TypeError('Program source must be a string.')
    const candidate = createVirtualMcu(JSON.parse(text))
    return {candidate, initial:structuredClone(candidate.snapshot())}
  }
  function apply(text) {
    const {candidate, initial} = validate(text)
    device = candidate
    source = text
    history = []
    state = initial
    return structuredClone(state)
  }
  function advance(inputs, count) {
    if (!Number.isInteger(count) || count < 1 || count > 100) throw Error('Batch must be 1–100 ms.')
    const sample = structuredClone(checkInputs(inputs))
    if (!device) throw Error('Apply a program first.')
    for (let i = 0; i < count && !stopped(state); i++) {
      state = device.step(sample)
      const {serial, ...frame} = state
      history.push(structuredClone({...frame, inputs:sample, serial:serial.filter(e => e.timeMs === state.timeMs - 1)}))
      if (history.length > 500) history.shift()
    }
    return structuredClone(state)
  }
  return {
    validate, apply, advance, reset:() => apply(source),
    trace:() => ({program:JSON.parse(source), frames:structuredClone(history)})
  }
}

function download(name, value) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], {type:'application/json'}))
  link.download = name + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

async function mount() {
  const el = id => document.getElementById(id)
  const source = el('source')
  const list = (n, fn) => Array.from({length:n}, (_, i) => fn(i))
  el('pins').innerHTML = list(8, i => `<tr><td>D${i}</td>
    <td><input type="checkbox" id="d${i}" aria-label="D${i} high"></td>
    <td>—</td><td>—</td><td>—</td><td><i role="img" aria-label="off"></i></td></tr>`).join('')
  el('analog').innerHTML = list(4, i => `<div class="slider"><label for="a${i}">A${i}</label>
    <input type="range" min="0" max="3.3" value="0" step="0.01" id="a${i}">
    <output for="a${i}" id="v${i}"></output></div>`).join('')
  el('registers').innerHTML = list(8, i => `<div><span>r${i}</span><output>—</output></div>`).join('')
  const digital = list(8, i => el('d'+i))
  const analog = list(4, i => el('a'+i))
  const inputs = () => checkInputs({
    digital:digital.map(x => x.checked), analog:analog.map(x => x.valueAsNumber)
  })
  function voltages() {
    inputs().analog.forEach((v,i) => {
      el('v'+i).textContent = v.toFixed(2)+' V · '+adcCode(v)
    })
  }
  let lab, state, applied, timer = null
  function controls() {
    const dirty = source.value !== applied
    el('dirty').textContent = dirty ? 'Unapplied' : 'Applied'
    for (const id of ['run','step','batch']) {
      el(id).disabled = !state || dirty || stopped(state) || timer !== null
    }
    el('pause').disabled = timer === null
    el('reset').disabled = el('trace').disabled = !state
    el('load').disabled = el('save').disabled = el('apply').disabled = !lab
    el('status').textContent = state ? (timer !== null ? 'Running · ' : '') + state.status : 'Offline'
  }
  function pause() {
    clearInterval(timer)
    timer = null
    controls()
  }
  window.addEventListener('pagehide', pause)
  function fail(error) {
    pause()
    el('error').textContent = error.message || String(error)
  }
  function guard(fn) {
    return async () => {
      el('error').textContent = ''
      el('notice').textContent = ''
      try { await fn() } catch (error) { fail(error) }
    }
  }
  function render() {
    if (stopped(state)) pause()
    controls()
    el('time').textContent = state.timeMs+' ms'
    el('pc').textContent = 'PC '+state.pc
    el('fault').textContent = state.fault ? 'MCU fault · '+state.fault : ''
    state.pins.forEach(({mode,level,duty}, i) => {
      const cells = el('pins').rows[i].cells
      digital[i].disabled = mode === 'output'
      cells[2].textContent = mode
      cells[3].textContent = level ?? '—'
      cells[4].textContent = duty === null ? '—' : duty+'/255'
      const led = cells[5].firstElementChild
      led.className = level ? 'on' : ''
      led.setAttribute('aria-label', level ? 'on' : 'off')
    })
    state.registers.forEach((v,i) => el('registers').children[i].lastElementChild.textContent = v)
    const log = el('serial')
    const text = state.serial.map(e => e.timeMs+' ms    '+e.value).join('\n') || 'Awaiting serial data…'
    if (log.textContent !== text) {
      log.textContent = text
      log.scrollTop = log.scrollHeight
    }
  }
  function edit(text) {
    source.value = text
    pause()
    el('notice').textContent = 'Validate and apply to start this program.'
  }
  function apply() {
    pause()
    state = lab.apply(source.value)
    applied = source.value
    render()
    el('notice').textContent = 'Program validated and applied.'
  }
  function advance(n) {
    state = lab.advance(inputs(), n)
    render()
  }
  source.oninput = guard(pause)
  analog.forEach(x => x.oninput = guard(voltages))
  el('insert').onclick = guard(() => edit(JSON.stringify(presets[el('preset').value], null, 2)))
  el('apply').onclick = guard(apply)
  el('reset').onclick = guard(() => {
    pause()
    state = lab.reset()
    digital.forEach(x => x.checked = false)
    analog.forEach(x => x.value = '0')
    voltages()
    render()
  })
  el('step').onclick = guard(() => advance(1))
  el('batch').onclick = guard(() => advance(100))
  el('run').onclick = guard(() => {
    pause()
    inputs()
    timer = setInterval(guard(() => advance(17)), 17)
    controls()
  })
  el('pause').onclick = pause
  el('trace').onclick = guard(() => download('embedded-trace', lab.trace()))
  el('save').onclick = guard(() => {
    lab.validate(source.value)
    download('embedded-program', JSON.parse(source.value))
  })
  const file = el('file')
  el('load').onclick = () => { pause(); file.click() }
  file.onchange = guard(async () => {
    const selected = file.files[0]
    file.value = ''
    if (!selected) return
    if (selected.size > 1048576) throw Error('Program exceeds 1 MiB.')
    const text = await selected.text()
    lab.validate(text)
    edit(text)
  })
  voltages()
  edit(JSON.stringify(presets.blink, null, 2))
  try {
    const {createVirtualMcu} = await import('./virtual-mcu.mjs')
    lab = createLab(createVirtualMcu)
    if (source.value === JSON.stringify(presets.blink, null, 2)) apply()
    else controls()
  } catch (error) {
    if (!lab) el('offline').textContent = 'MCU unavailable · '+error.message
    else fail(error)
  }
}
if (typeof document !== 'undefined') mount()
