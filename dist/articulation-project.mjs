const schema = 'aura-articulation-v1'
const maxRate = 240 * Math.PI
const maxTorqueSI = 1e12
const maxParts = 128, maxLinks = 256, maxJoints = 128

function check(ok, message) {
  if (!ok) throw new TypeError(message)
}

function field(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  check(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'), 'Expected data field ' + key)
  return descriptor.value
}

function record(value, keys) {
  check(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === keys.length, 'Expected fields ' + keys.join(', '))
  return Object.fromEntries(keys.map(key => [key, field(value, key)]))
}

function list(value, limit) {
  check(Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    value.length <= limit && Reflect.ownKeys(value).length === value.length + 1,
    'Expected dense array of at most ' + limit)
  return Array.from({length: value.length}, (_, i) => field(value, i))
}

function number(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max, 'Expected number in [' + min + ', ' + max + ']')
  return value === 0 ? 0 : value
}

function vector(value, limit, min = -limit) {
  const entries = list(value, 3)
  check(entries.length === 3, 'Expected XYZ vector')
  return entries.map(n => number(n, min, limit))
}

function unique(id, ids) {
  check(typeof id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(id) && !ids.has(id),
    'Invalid or duplicate ID')
  ids.add(id)
  return id
}

function pair(a, b) {
  return a < b ? a + '|' + b : b + '|' + a
}

// Check editor data only. The engine decides topology and numerical conditioning.
export function validateProject(value) {
  const project = record(value, ['schema','spec','drives'])
  check(project.schema === schema, 'Unknown project schema')
  const spec = record(project.spec, ['gravity','friction','restitution','collisions','parts','links','joints'])
  check(spec.collisions === true, 'Expected collisions enabled')
  const partIds = new Set(), fixed = new Set(), jointIds = new Set(), welds = new Set()
  const parts = list(spec.parts, maxParts).map(entry => {
    const {id,mass,dimensions,position,rotation} = record(entry, ['id','mass','dimensions','position','rotation'])
    unique(id, partIds)
    if (mass === 0) fixed.add(id)
    return {id, mass:mass === 0 ? 0 : number(mass,1e-12,1e5), dimensions:vector(dimensions,100,1e-6),
      position:vector(position,1e4), rotation:vector(rotation,Math.PI)}
  })
  function endpoints(a, b) {
    check(a !== b && partIds.has(a) && partIds.has(b), 'Invalid part endpoints')
  }
  const links = list(spec.links, maxLinks).map(entry => {
    const {a,b} = record(entry, ['a','b'])
    endpoints(a,b)
    check(!fixed.has(a) && !fixed.has(b), 'Cannot weld a static part')
    const key = pair(a,b)
    check(!welds.has(key), 'Duplicate weld')
    welds.add(key)
    return {a,b}
  })
  const joints = list(spec.joints, maxJoints).map(entry => {
    const {id,a,b,anchor,axis,speed,maxTorque} = record(entry, ['id','a','b','anchor','axis','speed','maxTorque'])
    unique(id, jointIds)
    endpoints(a,b)
    const direction = vector(axis,1e6)
    check(Math.hypot(...direction) > 1e-12, 'Joint axis norm must exceed 1e-12')
    return {id,a,b,anchor:vector(anchor,1e4),axis:direction,speed:number(speed,-maxRate,maxRate),
      maxTorque:number(maxTorque,0,maxTorqueSI)}
  })
  const drives = list(project.drives, maxJoints).map(entry => {
    const {id,mode,target,maxTorque,maxSpeed} = record(entry, ['id','mode','target','maxTorque','maxSpeed'])
    check(jointIds.delete(id), 'Unknown or duplicate drive')
    check(['position','velocity','off'].includes(mode), 'Unknown drive mode')
    const limit = mode === 'velocity' ? maxRate : Math.PI
    return {id,mode,target:number(target,-limit,limit),maxTorque:number(maxTorque,0,maxTorqueSI),
      maxSpeed:number(maxSpeed,0,maxRate)}
  })
  check(!jointIds.size, 'Missing drive')
  return {schema,spec:{gravity:vector(spec.gravity,1000),friction:number(spec.friction,0,1),
    restitution:number(spec.restitution,0,1),collisions:true,parts,links,joints},drives}
}

function draft(parts, links, joints = [], drives = []) {
  return validateProject({schema,spec:{gravity:[0,0,-9.80665],friction:.5,restitution:.03,
    collisions:true,parts,links,joints},drives})
}

export function demoProject() {
  const part = (id,mass,dimensions,position) => ({id,mass,dimensions,position,rotation:[0,0,0]})
  const joint = (id,a,b,anchor) => ({id,a,b,anchor,axis:[0,1,0],speed:0,maxTorque:0})
  const drive = (id,maxTorque) => ({id,mode:'position',target:0,maxTorque,maxSpeed:2})
  return draft([
    part('pedestal',0,[.14,.12,1],[0,-.1,.5]),
    part('upper',1,[.4,.07,.08],[.2,0,.95]),
    part('forearm',1,[.4,.07,.08],[.6,.08,.95])
  ], [], [
    joint('shoulder','pedestal','upper',[0,-.0375,.95]),
    joint('elbow','upper','forearm',[.4,.04,.95])
  ], [drive('shoulder',16),drive('elbow',5)])
}

export function fromWorkbench(text, assemblyModule) {
  check(typeof text === 'string', 'Expected JSON text')
  const assembly = assemblyModule.deserializeAssembly(text)
  check(assembly.schema === 'aura-workbench-v1', 'Unknown Workbench schema')
  const catalog = new Map(assemblyModule.CATALOG.map(item => [item.id,item]))
  const instances = new Map()
  const parts = assembly.parts.map(({id,type,x,y,angle}) => {
    const item = catalog.get(type)
    instances.set(id,item)
    return {id,mass:item.mass,dimensions:item.dimensions,
      position:[x,y,.02 + item.dimensions[2]/2],rotation:[0,0,angle]}
  })
  const kind = ref => instances.get(ref.part).ports.find(port => port.id === ref.port).kind
  const links = new Map()
  for (const {a,b} of assembly.connections) {
    if (kind(a) !== 'mechanical' || kind(b) !== 'mechanical') continue
    const key = pair(a.part,b.part)
    if (!links.has(key)) links.set(key,{a:a.part,b:b.part})
  }
  return draft(parts,[...links.values()])
}

export function readProject(text, assemblyModule) {
  check(typeof text === 'string', 'Expected JSON text')
  const value = JSON.parse(text)
  return value?.schema === 'aura-workbench-v1' ? fromWorkbench(text,assemblyModule) : validateProject(value)
}

export function writeProject(project) {
  return JSON.stringify(validateProject(project))
}

export function createSimulation(project, createMechanicalWorld) {
  const {spec,drives} = validateProject(project)
  const world = createMechanicalWorld(spec)
  for (const {id,mode,target,maxTorque,maxSpeed} of drives) {
    if (mode === 'position') world.setServo(id,target,maxTorque,maxSpeed)
    else if (mode === 'velocity') world.setMotor(id,target,maxTorque)
    else world.setMotor(id,0,0)
  }
  return world
}
