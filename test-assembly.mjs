import assert from 'node:assert/strict'
import {CATALOG,EMPTY_ASSEMBLY,validateAssembly,serializeAssembly,deserializeAssembly,
  canConnect,analyzeAssembly} from './dist/assembly.mjs'

const part = (id,type,x=0,y=0,angle=0) => ({id,type,x,y,angle})
const end = (part,port='mount') => ({part,port})
const wire = (id,a,b) => ({id,a,b})
const make = (parts=[],connections=[]) => ({...EMPTY_ASSEMBLY,parts,connections})
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-10)
function frozen(value) {
  if (value && typeof value === 'object') {
    assert.ok(Object.isFrozen(value))
    Object.values(value).forEach(frozen)
  }
}
frozen(CATALOG)
frozen(EMPTY_ASSEMBLY)
assert.ok(CATALOG.length >= 25)
assert.equal(new Set(CATALOG.map(c=>c.id)).size,CATALOG.length)
for (const c of CATALOG) {
  assert.ok(c.mass>0 && c.name && c.category && c.description && c.model)
  assert.equal(c.dimensions.length,3)
  assert.ok(c.dimensions.every(n=>n>0 && Number.isFinite(n)))
  assert.equal(new Set(c.ports.map(p=>p.id)).size,c.ports.length)
  for (const p of c.ports) {
    assert.ok(p.name && p.protocol && ['in','out','io'].includes(p.direction))
    assert.equal(p.p.length,2)
    assert.ok(p.p.every((v,i)=>Math.abs(v)<=c.dimensions[i]/2))
    if (p.kind==='power') assert.ok(p.voltage[0]<=p.voltage[1])
    else assert.equal(p.voltage,null)
  }
}
assert.deepEqual(analyzeAssembly(EMPTY_ASSEMBLY),{
  totalMass:0,centerOfMass:null,components:0,connections:0,warnings:[],powerChains:[]})
const parts = [part('b','pack-2s',1),part('d','driver',0,2),part('m','dc-motor',-1),
  part('u','esp32'),part('i','imu'),part('s','servo'),part('r','regulator'),part('f','chassis')]
const feed = wire('feed',end('b','out'),end('d','power'))
const drive = wire('drive',end('d','out'),end('m','power'))
const mixed = make(parts,[drive,feed,
  wire('tap',end('b','out'),end('r','power')),
  wire('bus',end('u','i2c'),end('i','i2c')),
  wire('cmd',end('u','pwm'),end('d','control')),
  wire('cmd2',end('u','pwm'),end('s','control')),
  wire('base',end('m'),end('f'))])
const text = serializeAssembly(mixed)
assert.deepEqual(deserializeAssembly(text),mixed)
assert.equal(serializeAssembly(deserializeAssembly(text)),text)
const copy = validateAssembly(mixed)
copy.parts[0].x = 5
copy.connections[0].a.port = 'mount'
assert.equal(serializeAssembly(mixed),text)
const report = analyzeAssembly(mixed)
assert.equal(report.components,1)
assert.equal(report.connections,7)
near(report.totalMass,.115+.019+.095+.010+.003+.009+.012+.340)
near(report.centerOfMass[0],.020/report.totalMass)
near(report.centerOfMass[1],.038/report.totalMass)
assert.equal(report.powerChains.length,1)
const [chain] = report.powerChains
assert.deepEqual([chain.battery,chain.driver,chain.motor],['b','d','m'])
assert.equal(chain.config.cells,2)
near(chain.stallCurrent,8.4/2.16)
near(chain.busVoltage,8.4-chain.stallCurrent*.06)
chain.config.cells=99
assert.equal(analyzeAssembly(mixed).powerChains[0].config.cells,2)
assert.equal(analyzeAssembly(make(parts,[drive])).components,7)
assert.deepEqual(analyzeAssembly(make(parts,[feed,wire('shaft',end('d'),end('m'))])).powerChains,[])
assert.deepEqual(analyzeAssembly(make(parts,[wire('direct',end('b','out'),end('m','power'))])).powerChains,[])
assert.deepEqual(canConnect(make(parts),feed.a,feed.b),{ok:true,reason:''})
assert.equal(canConnect(mixed,end('u','gpio'),end('u','uart')).ok,false)
const twin = make([part('b','pack-3s'),part('d','driver'),part('m','dc-motor'),
  part('d2','driver'),part('m2','dc-motor')],[feed,drive,
  wire('feed2',feed.a,end('d2','power')),wire('drive2',end('d2','out'),end('m2','power'))])
const twins = analyzeAssembly(twin).powerChains
assert.deepEqual(twins.map(c=>c.motor),['m','m2'])
near(twins[1].stallCurrent,12.6/2.18)
assert.notEqual(twins[0].config,twins[1].config)
// These mismatches fit the voltage range, so only the protocol rules them out.
for (const [source,target] of [
  ['pack-2s','bldc'], ['driver','bldc'], ['esc','stepper'], ['pack-3s','stepper']
]) {
  const pair = [part('d',source),part('m',target)]
  const result = canConnect(make(pair),drive.a,drive.b)
  assert.equal(result.ok,false)
  assert.match(result.reason,/protocol/)
  assert.throws(()=>validateAssembly(make(pair,[drive])),/protocol/)
}
for (const [pack,controller,motor] of [
  ['pack-2s','driver','dc-motor'], ['pack-2s','esc','bldc'], ['pack-3s','step-drive','stepper']
]) {
  const trio = [part('b',pack),part('d',controller),part('m',motor)]
  assert.ok(canConnect(make(trio),feed.a,feed.b).ok)
  assert.ok(canConnect(make(trio,[feed]),drive.a,drive.b).ok)
  assert.equal(canConnect(make(trio),drive.b,drive.a).ok,false)
  const connected = make(trio,[feed,drive])
  assert.deepEqual(validateAssembly(connected),connected)
}
// 2S reaches 8.4 V but drops below the stepper driver's 8 V minimum.
const step = make([parts[0],part('step','step-drive')])
assert.match(canConnect(step,feed.a,end('step','power')).reason,/voltage/)
assert.equal(canConnect(make([parts[3],part('v','rp2040')]),
  end('u','pwm'),end('v','pwm')).ok,false)
assert.ok(canConnect(mixed,end('u','uart'),end('f')).reason)
for (const [a,b] of [
  [feed.b,feed.a], [feed.a,end('s','power')], [feed.a,end('u','power')],
  [end('i','i2c'),end('u','uart')], [end('d','control'),end('s','control')],
  [end('u','pwm'),end('i','i2c')], [end('u'),end('u')],
  [end('z'),end('m')], [end('u','missing'),end('i')], [end('m'),end('d','out')],
  [{...end('m'),extra:true},end('d')], [null,end('m')]
]) {
  const result = canConnect(make(parts),a,b)
  assert.ok(!result.ok && result.reason)
  assert.throws(()=>validateAssembly(make(parts,[wire('w',a,b)])))
}
assert.throws(()=>validateAssembly(make(parts,[drive,wire('other',feed.a,drive.b)])),/Input/)
assert.throws(()=>validateAssembly(make(parts,[feed,{...drive,id:'feed'}])),/Duplicate/)
assert.throws(()=>validateAssembly(make(parts,[wire('x',end('u'),end('i')),wire('y',end('i'),end('u'))])),/Duplicate/)
assert.throws(()=>validateAssembly(make(parts,[{...drive,extra:1}])))
assert.throws(()=>validateAssembly(make(parts,[{...drive,id:'!'}])))
assert.throws(()=>deserializeAssembly('{'))
assert.throws(()=>deserializeAssembly(null))
for (const bad of [null,[],{}, {...mixed,schema:'v2'}, {...mixed,extra:0},make({}),
  make(new Array(2)),make([parts[0],parts[0]]),make([],{}),make([],[null])]) {
  assert.throws(()=>validateAssembly(bad))
}
for (const change of [{id:''},{id:'a'.repeat(33)},{id:'a b'},{id:3},{type:'constructor'},
  {x:NaN},{x:10.1},{y:-11},{y:Infinity},{angle:'0'},{angle:-Math.PI-.01},{extra:0}]) {
  assert.throws(()=>serializeAssembly(make([{...parts[0],...change}])))
}
const full = Array.from({length:128},(_,i)=>part('p'+i,'wheel',10,-10,Math.PI))
const links = Array.from({length:256},(_,i)=>wire('w'+i,end('p'+(i%128)),end('p'+((i+1+Math.floor(i/128))%128))))
assert.deepEqual(validateAssembly(make(full,links)),make(full,links))
assert.equal(canConnect(make(full,links),end('p0'),end('p3')).ok,false)
assert.throws(()=>validateAssembly(make([...full,parts[0]])))
assert.throws(()=>validateAssembly(make(full,[...links,wire('last',end('p0'),end('p3'))])))
console.log('Assembly catalog, schema, connectivity, mass and stall tests PASS')
