export const DT = 1 / 240
const ids = ['shoulder', 'elbow']
const limits = [16, 5]
export const lift = [-50, 70]
const radians = Math.PI / 180

export function assembly() {
  // Parallel mounting planes leave clearance as the arm folds past the post.
  const box = (id, mass, dimensions, position) =>
    ({id, mass, dimensions, position, rotation:[0,0,0]})
  const hinge = (id, a, b, anchor) =>
    ({id, a, b, anchor, axis:[0,1,0], speed:0, maxTorque:0})
  return {
    gravity:[0,0,-9.80665], friction:.5, restitution:.03, collisions:true, links:[],
    parts:[
      box('pedestal', 0, [.14,.12,1], [0,-.1,.5]),
      box('upper', 1, [.4,.07,.08], [.2,0,.95]),
      box('forearm', 1, [.4,.07,.08], [.6,.08,.95])
    ],
    joints:[
      hinge('shoulder','pedestal','upper',[0,-.0375,.95]),
      hinge('elbow','upper','forearm',[.4,.04,.95])
    ]
  }
}

export function endpoint(snapshot) {
  const part = snapshot.parts.find(p => p.id === 'forearm')
  const [x,y,z,w] = part.orientation
  // First column of the active XYZW rotation maps local +X into world space.
  const direction = [1-2*(y*y+z*z), 2*(x*y+w*z), 2*(x*z-w*y)]
  return part.position.map((v,i) => v + direction[i]*part.dimensions[0]/2)
}

export function mount(doc, createWorld, viewport, clock = window) {
  const get = id => doc.getElementById(id)
  const show = (id,value) => { get(id).textContent = value }
  const camera = viewport(get('scene'))
  let world, frame, last, remainder, running

  function render(s = world.snapshot()) {
    camera.draw(s.parts)
    show('time', s.time.toFixed(4)+' s')
    endpoint(s).forEach((v,i) => show('xyz'[i], v.toFixed(4)))
    for (const j of s.joints) {
      const display = (key,value) => show(j.id+'-'+key,value)
      display('angle',(j.angle/radians).toFixed(2)+'°')
      display('target',j.targetAngle == null ? 'Off' : (j.targetAngle/radians).toFixed(1)+'°')
      display('torque',j.motorTorque.toFixed(3)+' N·m')
      display('error',(j.anchorError*1000).toFixed(4)+' mm')
    }
  }

  function command(id) {
    const angle = get(id+'-goal').valueAsNumber
    const limit = get(id+'-limit').valueAsNumber
    show(id+'-degrees',angle+'°')
    show(id+'-cap',limit+' N·m')
    if (get(id+'-enabled').checked) world.setServo(id,angle*radians,limit,2)
    else world.setMotor(id,0,0)
  }

  function pose(values) {
    ids.forEach((id,i) => {
      get(id+'-goal').value = values[i]
      command(id)
    })
    render()
  }

  function animate(now) {
    if (!running) return
    remainder += Math.min(24,Math.max(0,(now-last)/(DT*1000)))
    last = now
    const count = Math.floor(remainder+1e-9)
    remainder -= count
    if (count) render(world.step(count))
    frame = clock.requestAnimationFrame(animate)
  }

  function play(on) {
    if (running) clock.cancelAnimationFrame(frame)
    running = on && !doc.hidden
    show('run', running ? 'Pause' : 'Run')
    show('state', running ? 'Running' : 'Paused')
    get('step').disabled = running
    if (running) {
      last = clock.performance.now()
      frame = clock.requestAnimationFrame(animate)
    }
  }

  function reset() {
    play(false)
    remainder = 0
    world = createWorld(assembly())
    ids.forEach((id,i) => {
      get(id+'-enabled').checked = true
      get(id+'-limit').value = limits[i]
    })
    pose([0,0])
    camera.reset()
  }

  for (const id of ids) {
    for (const key of ['goal','limit','enabled']) {
      get(id+'-'+key).oninput = () => { command(id); render() }
    }
  }
  get('run').onclick = () => play(!running)
  get('step').onclick = () => render(world.step(1))
  get('reset').onclick = reset
  get('lift').onclick = () => pose(lift)
  get('return').onclick = () => pose([0,0])
  get('near').onclick = () => camera.magnify(1.25)
  get('far').onclick = () => camera.magnify(.8)
  get('home').onclick = () => camera.reset()
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) play(false) })
  reset()
  get('lab').disabled = false
}
