import test from 'node:test'
import assert from 'node:assert/strict'
import {demoProject, validateProject, fromWorkbench, readProject, writeProject, createSimulation}
  from './dist/articulation-project.mjs'

const assemblyURL = new URL('./dist/assembly.mjs', import.meta.url)
const assembly = await import(assemblyURL).catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== assemblyURL.href) throw error
})

test('demo round trips without shared state', () => {
  const project = demoProject()
  assert.equal(project.schema, 'aura-articulation-v1')
  assert.deepEqual(project.spec.joints.map(j => j.anchor), [[0,-.0375,.95],[.4,.04,.95]])
  assert.deepEqual(readProject(writeProject(project)), project)
  const copy = validateProject(project)
  copy.spec.parts[1].dimensions[0] = 9
  copy.spec.joints[0].axis[1] = 8
  copy.drives[1].target = 1
  copy.spec.gravity[0] = 3
  assert.deepEqual(project, demoProject())
  assert.equal(project.spec.parts[1].dimensions[0], .4)
})

test('empty draft and strict JSON dispatch', () => {
  const draft = demoProject()
  draft.spec.parts = []
  draft.spec.joints = []
  draft.drives = []
  assert.deepEqual(readProject(writeProject(draft)), draft)
  for (const text of [draft, 'null', '{', '{"schema":"aura-articulation-v2"}',
    writeProject(draft).replace('{','{"__proto__":{},')]) {
    assert.throws(() => readProject(text))
  }
})

test('reject malformed structures before creating a world', () => {
  for (const mutate of [
    p => p.extra = undefined,
    p => Object.setPrototypeOf(p.spec, {hidden:true}),
    p => Object.defineProperty(p.spec,'gravity',{get(){ throw Error('getter executed') }}),
    p => Object.setPrototypeOf(p.spec.gravity, []),
    p => delete p.spec.parts[0].rotation[1],
    p => p.spec.parts[Symbol()] = true,
    p => p.spec.parts[1].mass = undefined,
    p => p.spec.parts[1].id = 'upper.',
    p => p.spec.parts[1].id = 'forearm',
    p => p.spec.parts[1].dimensions[0] = 0,
    p => p.spec.parts[1].position[0] = Infinity,
    p => p.spec.gravity = [0,0],
    p => p.spec.friction = -1,
    p => p.spec.restitution = 1.1,
    p => p.spec.collisions = false,
    p => p.spec.links.push({a:'pedestal',b:'upper'}),
    p => p.spec.links.push({a:'upper',b:'forearm'},{b:'upper',a:'forearm'}),
    p => p.spec.joints[0].axis = [0,0,0],
    p => p.spec.joints[0].speed = 241*Math.PI,
    p => p.spec.joints[0].a = 'missing',
    p => p.spec.joints[0].id = 'elbow',
    p => p.drives.pop(),
    p => p.drives[1].id = 'shoulder',
    p => p.drives[1].id = 'missing',
    p => p.drives[0].mode = 'motor',
    p => p.drives[0].target = Math.PI + .01,
    p => Object.assign(p.drives[0],{mode:'velocity',target:-241*Math.PI}),
    p => p.drives[0].maxTorque = 1e12 + 1,
    p => p.drives[0].maxSpeed = NaN,
    p => Object.assign(p.drives[0],{mode:'off',maxSpeed:800}),
    p => p.spec.parts = Array.from({length:129},(_,i) => ({...p.spec.parts[1],id:String(i)}))
  ]) {
    const p = demoProject()
    mutate(p)
    assert.throws(() => createSimulation(p, () => assert.fail('factory called')), TypeError, String(mutate))
  }
})

test('mock factory receives isolated spec and exact drive commands', () => {
  const project = demoProject()
  const calls = []
  const world = {
    setServo(...args) { calls.push(['servo',...args]) },
    setMotor(...args) { calls.push(['motor',...args]) }
  }
  function factory(spec) {
    assert.deepEqual(spec, project.spec)
    spec.parts[0].position[0] = 9
    return world
  }
  assert.equal(createSimulation(project,factory), world)
  assert.deepEqual(project, demoProject())
  assert.deepEqual(calls.splice(0), [['servo','shoulder',0,16,2],['servo','elbow',0,5,2]])
  Object.assign(project.drives[0],{mode:'velocity',target:-240*Math.PI})
  project.drives[1].mode = 'off'
  createSimulation(project,factory)
  assert.deepEqual(calls, [['motor','shoulder',-240*Math.PI,16],['motor','elbow',0,0]])
  assert.throws(() => createSimulation(project, () => { throw Error('conditioning') }), /conditioning/)
})

test('Workbench catalog SI values, mechanical pairs only and atomic import',
  {skip:assembly ? false : 'dist/assembly.mjs unavailable'}, () => {
    const convert = value => fromWorkbench(JSON.stringify(value),assembly)
    const empty = convert(assembly.EMPTY_ASSEMBLY)
    assert.deepEqual(empty.spec.parts, [])
    const part = (id,type) => ({id,type,x:.3,y:-.2,angle:.75})
    const link = (id,a,left,b,right) => ({id,a:{part:a,port:left},b:{part:b,port:right}})
    const input = {...assembly.EMPTY_ASSEMBLY,
      parts:[part('A','arduino'),part('B','servo'),part('C','chassis'),part('D','regulator')],
      connections:[link('1','A','pwm','B','control'),link('2','D','out','B','power'),
        link('3','B','horn','C','joint0'),link('4','C','mount','B','mount')]}
    const project = convert(input)
    assert.deepEqual(readProject(JSON.stringify(input),assembly),project)
    assert.deepEqual(project.spec.links,[{a:'B',b:'C'}])
    assert.deepEqual(project.spec.joints,[])
    assert.deepEqual(project.drives,[])
    assert.deepEqual(project.spec.parts[1],{id:'B',mass:.009,dimensions:[.012,.023,.029],
      position:[.3,-.2,.02+.029/2],rotation:[0,0,.75]})
    project.spec.parts[1].dimensions[0] = 1
    assert.equal(convert(input).spec.parts[1].dimensions[0],.012)
    const before = writeProject(project)
    input.connections[0].a.port = 'mount'
    assert.throws(() => convert(input))
    assert.equal(writeProject(project),before)
  })

test('scalar endpoints round trip even with floor overlap and no joints', () => {
  const p = demoProject()
  const {parts,joints} = p.spec
  const rate = 240*Math.PI
  p.spec.gravity = [-1000,1000,0]
  Object.assign(parts[1], {mass:1e-12,dimensions:[1e-6,100,1],
    position:[-1e4,1e4,-1e4],rotation:[-Math.PI,0,Math.PI]})
  parts[2].mass = 1e5
  Object.assign(joints[0], {axis:[-1e6,1e6,0],anchor:[1e4,-1e4,0],speed:-rate,maxTorque:1e12})
  Object.assign(joints[1], {axis:[8e-13,0,8e-13],speed:rate})
  Object.assign(p.drives[0], {mode:'velocity',target:rate,maxSpeed:rate,maxTorque:1e12})
  assert.deepEqual(readProject(writeProject(p)), p)
  p.spec.joints = []
  p.drives = []
  assert.deepEqual(readProject(writeProject(p)), p)
})

test('invalid scalars fail validation, JSON import and export', () => {
  const tiny = Number.MIN_VALUE
  const rate = 240*Math.PI
  for (const [set,values] of [
    [(p,n) => p.spec.parts[1].mass = n, [-1,tiny,9.99e-13,100001]],
    [(p,n) => p.spec.parts[1].dimensions[2] = n, [tiny,9.99e-7,100.001]],
    [(p,n) => p.spec.parts[1].position[1] = n, [-10001,10001]],
    [(p,n) => p.spec.parts[1].rotation[0] = n, [-3.142,3.142]],
    [(p,n) => p.spec.gravity[2] = n, [-1001,1001]],
    [(p,n) => p.spec.joints[0].anchor[0] = n, [-10001,10001]],
    [(p,n) => p.spec.joints[0].axis = [0,n,0], [tiny,9e-13,1e-12,-1000001,1000001]],
    [(p,n) => p.spec.joints[0].speed = n, [-rate-.01,rate+.01]],
    [(p,n) => p.spec.joints[0].maxTorque = n, [-1,1e12+1]],
    [(p,n) => p.drives[0].maxTorque = n, [-1,1e12+1]],
    [(p,n) => p.drives[0].maxSpeed = n, [-1,rate+.01]]
  ]) {
    for (const n of [...values,NaN,Infinity,-Infinity,null,'1']) {
      const p = demoProject()
      set(p,n)
      const label = String(set) + ' with ' + n
      assert.throws(() => validateProject(p), TypeError, label)
      assert.throws(() => readProject(JSON.stringify(p)), TypeError, label)
      assert.throws(() => writeProject(p), TypeError, label)
    }
  }
})
