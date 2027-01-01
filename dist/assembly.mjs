// Illustrative envelopes and nominal voltages only. Ports describe logical links,
// not pinouts. Geometry is in metres about the part centre, mass in kilograms.
function freezeTree(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeTree)
    Object.freeze(value)
  }
  return value
}

export const EMPTY_ASSEMBLY = freezeTree({
  schema: 'aura-workbench-v1', parts: [], connections: []
})

const port = (id, name, kind, direction, protocol, voltage = null) =>
  ({id, name, kind, direction, protocol, voltage})
const mount = (id = 'mount', name = 'Mount') => port(id, name, 'mechanical', 'io', 'mount')
const signal = (id, name, protocol, direction = 'io') => port(id, name, 'signal', direction, protocol)
const supply = (min, max, name = 'DC input', protocol = 'DC') =>
  port('power', name, 'power', 'in', protocol, [min, max])
const output = (min, max, name = 'DC output', protocol = 'DC') =>
  port('out', name, 'power', 'out', protocol, [min, max])
const pwm = () => signal('control', 'PWM command', 'PWM', 'in')
const bus = () => signal('i2c', 'Sensor bus', 'I2C')
const uart = () => signal('uart', 'Serial', 'UART')
const usb = () => signal('usb', 'USB host', 'USB')
const logic = () => supply(4.75, 5.25)
const placement = 'Mass and placement only'

function item(id, name, category, description, grams, mm, contacts = [], model = placement) {
  const dimensions = mm.map(n => n / 1000)
  const [w, l] = dimensions
  const ports = [mount(), ...contacts].map((c, i) => ({
    ...c, p: i === 0 ? [0, l / 2] :
      [(i % 2 ? -1 : 1) * w / 2, l * (Math.ceil(i / 2) / (Math.ceil(contacts.length / 2) + 1) - .5)]
  }))
  return {id, name, category, description, mass: grams / 1000, dimensions, model, ports}
}

const batteries = {
  'pack-1s': {cells: 1, capacityAh: .85, internalResistance: .09, initialSOC: 1},
  'pack-2s': {cells: 2, capacityAh: 2.2, internalResistance: .06, initialSOC: 1},
  'pack-3s': {cells: 3, capacityAh: 3, internalResistance: .08, initialSOC: 1}
}
const motor = {
  resistance: 2.1, torqueConstant: .018, inertia: .000012,
  viscousFriction: .00002, loadTorque: .01
}
const stall = 'Mass, placement and illustrative full-on brushed DC stall test only'
function pack(id, grams, mm, max) {
  const {cells, capacityAh} = batteries[id]
  return item(id, cells + 'S lithium pack', 'Power', capacityAh + ' Ah rechargeable pack',
    grams, mm, [output(3 * cells, max, 'Pack terminals')], cells === 1 ? placement : stall)
}
function board(id, name, description, grams, mm) {
  return item(id, name, 'Controller', description, grams, mm,
    [logic(), bus(), uart(), signal('pwm', 'PWM output', 'PWM', 'out'), signal('gpio', 'Digital I/O', 'GPIO')])
}
function sensor(id, name, description, grams, mm, data) {
  return item(id, name, 'Sensor', description, grams, mm, [logic(), data])
}
function structure(id, name, description, grams, mm, ...joints) {
  return item(id, name, 'Structure', description, grams, mm,
    joints.map((name, i) => mount('joint' + i, name)))
}

export const CATALOG = freezeTree([
  board('arduino', 'Arduino-compatible board', '8-bit prototyping controller', 25, [53,69,15]),
  board('esp32', 'ESP32-class board', 'Wireless MCU module', 10, [28,52,12]),
  board('rp2040', 'RP2040 board', 'Dual-core MCU breakout', 4, [21,51,4]),
  board('stm32', 'STM32 board', 'Compact control board', 7, [23,54,10]),
  item('sbc', 'Single-board computer', 'Controller', 'USB host and sensor hub', 48, [56,85,19],
    [logic(), usb(), bus(), uart()]),
  sensor('rgb', 'RGB camera', 'Colour imaging module', 14, [32,32,22], signal('data','Video','USB')),
  sensor('depth', 'Depth camera', 'Stereo depth module', 72, [90,25,28], signal('data','Depth stream','USB')),
  sensor('imu', 'IMU', 'Six-axis inertial breakout', 3, [16,21,4], bus()),
  sensor('lidar', 'Scanning LiDAR', 'Planar laser scanner', 165, [76,76,41], uart()),
  sensor('range', 'Range sensor', 'Time-of-flight module', 2, [13,18,5], bus()),
  sensor('gps', 'GPS receiver', 'Serial positioning module', 18, [36,36,12], signal('fix','Position','UART','out')),
  item('dc-motor', 'Brushed DC motor', 'Actuator', 'Small permanent magnet motor', 95, [28,53,28],
    [supply(0,13,'Armature'), mount('shaft','Output shaft')], stall),
  item('bldc', 'BLDC motor', 'Actuator', 'Three-phase outrunner', 57, [29,33,29],
    [supply(0,16,'Phase bundle','THREE_PHASE'), mount('shaft','Rotor')]),
  item('stepper', 'Stepper motor', 'Actuator', 'Bipolar positioning motor', 285, [42,48,42],
    [supply(0,24,'Windings','BIPOLAR'), mount('shaft','Shaft')]),
  item('servo', 'Micro servo', 'Actuator', 'Geared rotary servo', 9, [12,23,29],
    [supply(4.5,6), pwm(), mount('horn','Servo horn')]),
  item('driver', 'Brushed motor driver', 'Drive', 'Single H-bridge', 19, [32,44,14],
    [supply(6,13), output(0,13,'Motor terminals'), pwm()], stall),
  item('esc', 'Brushless ESC', 'Drive', 'Three-phase speed controller', 31, [25,55,11],
    [supply(6,16), output(0,16,'Phase bundle','THREE_PHASE'), pwm()]),
  item('step-drive', 'Stepper driver', 'Drive', 'Bipolar current controller', 6, [16,21,11],
    [supply(8,24), output(0,24,'Windings','BIPOLAR'), signal('step','Step pulses','GPIO','in')]),
  pack('pack-1s', 21, [28,48,7], 4.2),
  pack('pack-2s', 115, [35,105,17], 8.4),
  pack('pack-3s', 235, [36,135,26], 12.6),
  item('regulator','5 V regulator','Power','Step-down converter',12,[22,43,13],
    [supply(6,24), output(4.9,5.1)]),
  item('led','Indicator LED','Electronics','Logic indicator module',1,[8,12,8],
    [signal('enable','Enable','GPIO','in')]),
  item('resistor','Resistor','Electronics','Axial 330 ohm resistor',.3,[3,16,3],
    [signal('a','Lead A','GPIO'), signal('b','Lead B','GPIO')]),
  item('breadboard','Breadboard','Electronics','Solderless prototype base',82,[55,166,9],
    [logic(), signal('row','Terminal row','GPIO')]),
  structure('wheel','Wheel','Rubber tyre and hub',39,[65,26,65],'Axle'),
  structure('chassis','Chassis','Flat mobile base',340,[180,260,5],'Left rail','Right rail','Deck'),
  structure('short-link','Short arm link','Light arm segment',44,[20,100,15],'Base','Tip'),
  structure('long-link','Long arm link','Extended arm segment',86,[24,210,16],'Base','Tip'),
  structure('joint','Revolute joint','Single-axis pivot',62,[38,45,38],'Pivot'),
  structure('gripper','Gripper','Parallel jaw tool',128,[89,110,32],'Wrist'),
  structure('bracket','Angle bracket','Right-angle support',16,[25,32,25],'Flange'),
  structure('clamp','Motor bracket','Split motor clamp',28,[41,36,35],'Clamp')
])

const byType = new Map(CATALOG.map(part => [part.id, part]))
function check(ok, reason) {
  if (!ok) throw new TypeError(reason)
}
function exact(value, keys) {
  check(value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === keys.length &&
    keys.every(k => Object.getOwnPropertyDescriptor(value, k)?.enumerable &&
      Object.hasOwn(Object.getOwnPropertyDescriptor(value, k), 'value')), 'Expected fields ' + keys.join(', '))
}
function list(value, max) {
  check(Array.isArray(value) && value.length <= max &&
    Reflect.ownKeys(value).length === value.length + 1, 'Expected dense array of at most ' + max)
  return Array.from({length: value.length}, (_, i) => {
    const field = Object.getOwnPropertyDescriptor(value, i)
    check(field?.enumerable && Object.hasOwn(field, 'value'), 'Invalid array entry')
    return field.value
  })
}
function identifier(id) {
  check(typeof id === 'string' && /^[A-Za-z0-9_-]{1,32}$/.test(id), 'Invalid identifier')
  return id
}
function bounded(n, limit) {
  check(Number.isFinite(n) && Math.abs(n) <= limit, 'Invalid position or angle')
  return n
}

function build(assembly) {
  exact(assembly, ['schema','parts','connections'])
  check(assembly.schema === EMPTY_ASSEMBLY.schema, 'Invalid schema')
  const types = new Map()
  const parts = list(assembly.parts, 128).map(part => {
    exact(part, ['id','type','x','y','angle'])
    const {id,type,x,y,angle} = part
    check(!types.has(identifier(id)), 'Duplicate part ID')
    check(byType.has(type), 'Unknown part type')
    types.set(id, byType.get(type))
    return {id,type,x: bounded(x,10),y: bounded(y,10),angle: bounded(angle,Math.PI)}
  })
  const links = new Set(), inputs = new Set(), ids = new Set()
  function endpoint(ref) {
    exact(ref, ['part','port'])
    const {part,port} = ref
    const contact = types.get(identifier(part))?.ports.find(c => c.id === port)
    check(contact, 'Unknown part or port')
    return {ref: {part,port}, contact, key: part + '.' + port}
  }
  function connect(a,b) {
    const left = endpoint(a), right = endpoint(b)
    const x = left.contact, y = right.contact
    check(a.part !== b.part, 'Self connection')
    const key = [left.key,right.key].sort().join('|')
    check(!links.has(key), 'Duplicate connection')
    check(x.kind === y.kind, 'Different port kinds')
    if (x.kind === 'power') {
      check(x.direction === 'out' && y.direction === 'in', 'Power must run from output to input')
      check(x.protocol === y.protocol, 'Different power protocols')
      check(x.voltage[0] >= y.voltage[0] && x.voltage[1] <= y.voltage[1], 'Incompatible voltage range')
    } else if (x.kind === 'signal') {
      check(x.protocol === y.protocol, 'Different signal protocols')
      check(x.direction === 'io' || y.direction === 'io' || x.direction !== y.direction, 'Incompatible signal directions')
    }
    for (const end of [left,right]) {
      if (end.contact.direction === 'in') {
        check(!inputs.has(end.key), 'Input already connected')
        inputs.add(end.key)
      }
    }
    links.add(key)
    return {a:left.ref,b:right.ref}
  }
  const connections = list(assembly.connections,256).map(link => {
    exact(link, ['id','a','b'])
    const id = identifier(link.id)
    check(!ids.has(id), 'Duplicate connection ID')
    ids.add(id)
    return {id,...connect(link.a,link.b)}
  })
  return {copy:{schema:assembly.schema,parts,connections},connect}
}

export function validateAssembly(assembly) { return build(assembly).copy }
export function serializeAssembly(assembly) { return JSON.stringify(validateAssembly(assembly)) }
export function deserializeAssembly(text) {
  check(typeof text === 'string', 'Expected JSON text')
  return validateAssembly(JSON.parse(text))
}
export function canConnect(assembly,a,b) {
  try {
    const {copy,connect} = build(assembly)
    check(copy.connections.length < 256, 'Connection limit reached')
    connect(a,b)
    return {ok:true,reason:''}
  } catch (error) {
    return {ok:false,reason:error.message}
  }
}

// Count connected groups ignoring direction. Only explicit power links enter
// the independent stall estimates. No shared-load, driver-loss or motion model.
export function analyzeAssembly(assembly) {
  const {parts,connections} = validateAssembly(assembly)
  let totalMass = 0, mx = 0, my = 0, components = 0
  const types = new Map(), neighbors = new Map(), source = new Map()
  for (const {id,type,x,y} of parts) {
    const {mass} = byType.get(type)
    totalMass += mass
    mx += mass*x
    my += mass*y
    types.set(id,type)
    neighbors.set(id,[])
  }
  for (const {a,b} of connections) {
    neighbors.get(a.part).push(b.part)
    neighbors.get(b.part).push(a.part)
    if (b.port === 'power') source.set(b.part,a.part)
  }
  const seen = new Set()
  function visit(id) {
    if (seen.has(id)) return
    seen.add(id)
    neighbors.get(id).forEach(visit)
  }
  const powerChains = []
  for (const {id,type} of parts) {
    if (!seen.has(id)) {
      components++
      visit(id)
    }
    if (type !== 'dc-motor') continue
    const driver = source.get(id)
    if (types.get(driver) !== 'driver') continue
    const battery = source.get(driver)
    const packType = types.get(battery)
    if (!Object.hasOwn(batteries,packType)) continue
    const config = {...batteries[packType], ...motor}
    // All packs start fully charged, at the upper modeled pack voltage.
    const ocv = byType.get(packType).ports.find(p => p.id === 'out').voltage[1]
    const stallCurrent = ocv / (config.resistance + config.internalResistance)
    powerChains.push({battery,driver,motor:id,config,stallCurrent,
      busVoltage:ocv - stallCurrent * config.internalResistance})
  }
  const warnings = []
  if (components > 1) warnings.push('Assembly contains disconnected groups.')
  if (parts.length) warnings.push('Illustrative mass and placement only outside explicit brushed DC stall tests. No circuit, motion, code or camera simulation.')
  if (powerChains.length) warnings.push('Independent full-on stall estimates ignore shared loads and driver losses.')
  return {totalMass, centerOfMass:totalMass ? [mx/totalMass,my/totalMass] : null,
    components, connections:connections.length, warnings, powerChains}
}
