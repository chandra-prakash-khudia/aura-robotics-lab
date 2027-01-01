export const DT = 1 / 240
const maxTicks = 24

export function assembly() {
  function box(id, mass, dimensions, position) {
    return {id, mass, dimensions, position, rotation:[0,0,0]}
  }
  return {
    gravity:9.81, collisions:true, welds:[],
    parts:[
      box('pedestal', 0, [.18,.18,.12], [0,0,.06]),
      box('arm', 1, [.8,.08,.08], [.4,0,.17]),
      box('cube', .4, [.24,.24,.24], [.52,.36,.12])
    ],
    joints:[{id:'pivot', a:'pedestal', b:'arm', anchor:[0,0,.13],
      axis:[0,0,1], speed:2, maxTorque:4}]
  }
}

export function mount(doc, createWorld, viewport, clock = window) {
  const el = id => doc.getElementById(id)
  const view = viewport(el('scene'))
  const write = (id, value) => { el(id).textContent = value }
  let world, running, frame, last, ticks, enabled, peak

  function draw() {
    const s = world.snapshot()
    const joint = s.joints[0]
    view.draw(s.parts)
    write('time', s.time.toFixed(3)+' s')
    write('angle', joint.angle.toFixed(3)+' rad')
    write('velocity', joint.speed.toFixed(3)+' rad/s')
    write('effort', joint.motorTorque.toFixed(3)+' N·m')
    write('error', (1000*joint.anchorError).toFixed(4)+' mm')
    write('contacts', s.bodyContacts.length+' / '+s.contacts.length)
    write('peak', peak.toFixed(3)+' N·s')
    const energy = s.energy.total ?? s.energy
    write('energy', energy.toFixed(3)+' J')
  }

  function advance() {
    world.step(DT)
    for (const hit of world.snapshot().bodyContacts)
      peak = Math.max(peak, hit.normalImpulse)
  }

  function animate(now) {
    if (!running) return
    ticks += Math.max(0, Math.min(maxTicks, (now-last)/(1000*DT)))
    last = now
    const count = Math.floor(ticks + 1e-9)
    ticks -= count
    for (let i=0; i<count; i++) advance()
    if (count) draw()
    frame = clock.requestAnimationFrame(animate)
  }

  function play(on) {
    if (running) clock.cancelAnimationFrame(frame)
    running = on && !doc.hidden
    write('state', running ? 'Running' : 'Paused')
    write('run', running ? 'Pause' : 'Run')
    el('step').disabled = running
    if (running) {
      last = clock.performance.now()
      frame = clock.requestAnimationFrame(animate)
    }
  }

  function motor() {
    const valid = el('speed').checkValidity() && el('torque').checkValidity()
    const torque = enabled && valid ? el('torque').valueAsNumber : 0
    world.setMotor('pivot', valid ? el('speed').valueAsNumber : 0, torque)
    write('toggle', enabled ? 'Disable motor' : 'Enable motor')
    write('drive', !valid ? 'Drive off. Use −6 to 6 rad/s and 0 to 12 N·m.'
      : torque ? 'Drive enabled' : 'Zero torque · free rotation')
    draw()
  }

  function reset() {
    play(false)
    ticks = peak = 0
    enabled = true
    const spec = assembly()
    el('speed').value = spec.joints[0].speed
    el('torque').value = spec.joints[0].maxTorque
    write('mass', spec.parts.reduce((m,p)=>m+p.mass,0).toFixed(2)+' kg')
    world = createWorld(spec)
    motor()
    view.reset()
  }

  el('run').onclick = () => play(!running)
  el('step').onclick = () => { advance(); draw() }
  el('reset').onclick = reset
  el('speed').oninput = el('torque').oninput = motor
  el('reverse').onclick = () => {
    if (el('speed').checkValidity()) el('speed').value = -el('speed').valueAsNumber
    motor()
  }
  el('toggle').onclick = () => { enabled = !enabled; motor() }
  el('in').onclick = () => view.magnify(1.25)
  el('out').onclick = () => view.magnify(.8)
  el('home').onclick = () => view.reset()
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) play(false) })
  reset()
}
