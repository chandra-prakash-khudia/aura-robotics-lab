import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,energy,prepare,preset,withBody} from './dist/world3d-app.mjs'
import {fit,projection,render} from './dist/world3d-render.mjs'

test('presets are fresh and describe distinct experiments',()=>{
  const scene=preset('drop')
  scene.spheres[0].p[2]=0
  assert.equal(preset('drop').spheres[0].p[2],5)
  assert.ok(preset('slide').spheres[0].v[0]>0)
  const [left,right]=preset('collision').spheres
  assert.ok(left.p[0]<right.p[0] && left.v[0]>0 && right.v[0]<0)
  assert.throws(()=>preset('missing'),TypeError)
})

test('energy matches snapshot IDs even when order differs',()=>{
  const scene=preset('collision')
  scene.spheres[1].m=2
  const snapshot={spheres:[
    {id:2,p:[0,0,3],v:[3,0,-4]},
    {id:1,p:[0,0,1],v:[0,2,0]}
  ]}
  assert.deepEqual(energy(scene,snapshot),{kinetic:27,potential:7*9.81})
})

test('validation precedes construction and failed replacement preserves state',()=>{
  let builds=0
  const engine={
    validateScene(input){
      if(input.version!==1) throw new TypeError('Invalid version')
      return structuredClone(input)
    },
    createWorld(){
      builds++
      return {snapshot:()=>({tick:0,contacts:[],spheres:[]})}
    }
  }
  const input=preset('drop')
  let current=prepare(engine,input)
  const original=current
  assert.notEqual(current.scene,input)
  assert.throws(()=>current=prepare(engine,{version:2}),/Invalid version/)
  assert.equal(current,original)
  assert.equal(builds,1)
})

test('adding bodies avoids occupied positions, respects limits and leaves input intact',()=>{
  let scene=preset('drop')
  const original=structuredClone(scene)
  const result=withBody(scene,'boxes')
  assert.deepEqual(scene,original)
  assert.equal(result.id,3)
  scene=result.scene
  while(scene.spheres.length<32){
    const next=withBody(scene,'spheres')
    const added=next.scene.spheres.at(-1)
    for(const b of [...scene.boxes,...scene.spheres]){
      assert.notEqual(added.id,b.id)
      assert.ok(b.p.some((x,i)=>Math.abs(x-added.p[i])>=(b.h?.[i]??b.r)+added.r))
    }
    scene=next.scene
  }
  assert.throws(()=>withBody(scene,'spheres'),/32/)
})

test('frame fractions accumulate, suspended frames are capped',()=>{
  let ticks=0
  const world={step(){ ticks++ }}
  const dt=1/240
  let remainder=advance(world,0,dt/2,dt)
  assert.equal(ticks,0)
  remainder=advance(world,remainder,dt/2,dt)
  assert.equal(ticks,1)
  assert.equal(remainder,0)
  advance(world,0,1/60,dt)
  assert.equal(ticks,5)
  advance(world,0,60,dt)
  assert.equal(ticks,29)
})

test('Z projects upward and framing tracks current positions',()=>{
  const scene=preset('collision')
  const snapshot={spheres:scene.spheres.map(s=>({...s,p:[25,0,1]}))}
  const camera={...fit(scene,snapshot),yaw:0,pitch:.5}
  const {project}=projection(camera,400,300)
  assert.deepEqual(project(camera.center),[200,150,0])
  assert.equal(camera.center[0],25)
  assert.ok(project([25,0,2])[1]<150)
  assert.ok(project([26,0,1])[0]>200)
  assert.deepEqual(fit({boxes:[],spheres:[]},{spheres:[]}).center,[0,0,0])
})

test('render draws finite geometry and contact marker without mutating snapshot',()=>{
  const scene=preset('drop')
  const snapshot={tick:1,t:1/240,spheres:[{id:2,p:[0,0,1.5],v:[0,0,0]}],
    contacts:[{a:2,b:1,n:[0,0,1],jn:3,jt:0}]}
  const before=structuredClone(snapshot)
  const calls=[]
  const ctx=new Proxy({}, {get(_,key){
    return (...args)=>{
      assert.ok(args.every(x=>typeof x!=='number'||Number.isFinite(x)))
      calls.push([key,...args])
      if(key==='createRadialGradient') return {addColorStop(){}}
    }
  }})
  render(ctx,600,400,{...fit(scene,snapshot),yaw:.5,pitch:.5},scene,snapshot)
  assert.equal(calls.filter(([name])=>name==='arc').length,2)
  assert.ok(calls.some(([name,text])=>name==='fillText' && text==='#1'))
  assert.deepEqual(snapshot,before)
})

test('wide platform paints beneath a supported sphere and clips a sphere behind it',()=>{
  const scene=preset('drop')
  scene.boxes[0].h=[5,5,.5]
  const camera={yaw:0,pitch:.5,span:12,center:[0,0,1]}
  function paint(p){
    const fills=[],clips=[]
    let points,arc
    const gradient={addColorStop(){}}
    const ctx=new Proxy({
      beginPath(){points=[]},
      moveTo(x,y){points.push([x,y])},
      lineTo(x,y){points.push([x,y])},
      rect(...args){points.push(args)},
      clip(rule){clips.push({rule,points})},
      arc(x,y,r){arc=[x,Math.round(y),r]},
      createRadialGradient(){return gradient},
      fill(){fills.push(this.fillStyle===gradient?'sphere':this.fillStyle)}
    },{get:(obj,key)=>obj[key]??(()=>{})})
    render(ctx,600,600,camera,scene,{spheres:[{id:2,p}],contacts:[]})
    return {fills,clips,arc}
  }
  const resting=paint([0,1,1.5])
  assert.deepEqual(resting.arc,[300,254,25])
  assert.ok(resting.fills.includes('#527ead'))
  assert.equal(resting.fills.at(-1),'sphere')
  assert.deepEqual(resting.clips,[])

  // Raise the obstacle so the rear sphere projects entirely inside its front.
  scene.boxes[0]={id:1,p:[0,0,2],h:[5,1,2]}
  const behind=paint([0,2,.5])
  assert.equal(behind.clips.length,1)
  const [{rule,points}]=behind.clips
  assert.equal(rule,'evenodd')
  assert.deepEqual(points[0],[0,0,600,600])
  const [x,y,r]=behind.arc
  for(const dx of [-r,r]) for(const dy of [-r,r]){
    assert.ok(points.slice(1,5).some(([a,b])=>
      (a-x)*Math.sign(dx)>r && (b-y)*Math.sign(dy)>r))
  }
})
