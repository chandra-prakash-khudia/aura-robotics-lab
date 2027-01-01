export const DT = 1 / 240
const maxTicks = 24

export function assembly() {
  function box(id, mass, dimensions, position) {
    return {id, mass, dimensions, position, rotation:[0,0,0]}
  }
  return {
    gravity:[0,0,-9.81], friction:.3, restitution:.05, collisions:true, links:[],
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

  function draw(s = world.snapshot()) {
    const joint = s.joints[0]
    view.draw(s.parts)
    write('time', s.time.toFixed(3)+' s')
    write('angle', joint.angle.toFixed(3)+' rad')
    write('velocity', joint.speed.toFixed(3)+' rad/s')
    write('effort', joint.motorTorque.toFixed(3)+' N·m')
    write('error', (1000*joint.anchorError).toFixed(4)+' mm')
    write('contacts', s.bodyContacts.length+' / '+s.contacts)
    write('peak', peak.toFixed(3)+' N·s')
    write('energy', s.energy.total.toFixed(3)+' J')
  }

  function advance(count) {
    let s
    for (let i=0; i<count; i++) {
      s = world.step(1)
      for (const {a,b,normalImpulse} of s.bodyContacts) {
        if ((a==='arm' && b==='cube') || (a==='cube' && b==='arm'))
          peak = Math.max(peak, normalImpulse)
      }
    }
    draw(s)
  }

  function animate(now) {
    if (!running) return
    ticks += Math.max(0, Math.min(maxTicks, (now-last)/(1000*DT)))
    last = now
    const count = Math.floor(ticks + 1e-9)
    ticks -= count
    if (count) advance(count)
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
    const speed = el('speed').valueAsNumber
    const limit = el('torque').valueAsNumber
    const valid = Number.isFinite(speed) && Number.isFinite(limit) &&
      el('speed').checkValidity() && el('torque').checkValidity()
    const torque = enabled && valid ? limit : 0
    world.setMotor('pivot', valid ? speed : 0, torque)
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
  el('step').onclick = () => advance(1)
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
