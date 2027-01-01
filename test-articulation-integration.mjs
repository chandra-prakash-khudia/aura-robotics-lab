import assert from 'node:assert/strict'
import {createMechanicalWorld} from './dist/mechanism3d.mjs'
import * as model from './dist/articulation-project.mjs'
import * as assembly from './dist/assembly.mjs'
import {controller} from './dist/articulation-app.mjs'

const create = () => controller(model,createMechanicalWorld,assembly)
const app=create()
app.empty()
const base=app.add(2), upper=app.add(1), tip=app.add(1)
app.edit(s => {
  const [post,arm,end]=s.parts
  post.position=[0,-.1,.5]
  arm.position=[.21,0,.95]
  arm.dimensions[0]=.42
  end.position=[.61,.08,.95]
  end.dimensions[0]=.38
  end.mass=.85
})
const shoulder=app.revolute(base,upper)
const elbow=app.convert(app.weld(upper,tip))
app.joint(shoulder,[0,-.0375,.95],[0,1,0],
  {mode:'position',target:-.45,maxTorque:16,maxSpeed:2})
app.joint(elbow,[.42,.04,.95],[0,1,0],
  {mode:'velocity',target:1,maxTorque:5,maxSpeed:2})
const saved=app.save()
const copy=create()
copy.read(saved)
assert.deepEqual(copy.project,app.project)
assert.equal(copy.save(),saved)
const {parts,links,joints}=copy.project.spec
assert.equal(parts[0].mass,0)
assert.deepEqual(links,[])
assert.deepEqual(joints.map(({id,a,b,anchor}) => [id,a,b,anchor]),[
  [shoulder,base,upper,[0,-.0375,.95]],
  [elbow,upper,tip,[.42,.04,.95]]
])
assert.deepEqual(copy.reset(),app.reset())
assert.throws(()=>app.edit(s => {s.parts[1].mass=-1}))
assert.throws(()=>app.read('{"schema":"invalid"}'))
assert.equal(app.save(),saved)
const peak=[0,0]
let state
for (let i=0;i<120;i++) {
  state=app.step(1)
  assert.deepEqual(state,copy.step(1))
  assert.equal(state.joints.length,2)
  state.joints.forEach((j,k) => {
    assert.ok(Math.abs(j.anchorError)<.001)
    peak[k]=Math.max(peak[k],Math.abs(j.motorTorque))
  })
}
assert.ok(Math.abs(state.time-.5)<1e-9)
assert.ok(peak.every(n => n>0))
assert.ok(state.joints.find(j => j.id===shoulder).angle<-.01)
assert.ok(state.joints.find(j => j.id===elbow).angle>.01)
assert.equal(app.save(),saved)
assert.throws(()=>app.edit(s => {s.links.push({a:tip,b:base})}))
assert.equal(app.save(),saved)
app.revolute(tip,base)
assert.equal(app.project.spec.joints.length,3)
assert.throws(app.reset)
console.log('Articulation solver integration passed')
