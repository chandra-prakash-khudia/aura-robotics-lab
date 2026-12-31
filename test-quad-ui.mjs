import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {advance,attitude,camera,draw,rotate} from './dist/quad-render.mjs'

function close(actual,expected) {
  assert.equal(actual.length,expected.length)
  actual.forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<1e-8,`${x} != ${expected[i]}`))
}
const h=Math.SQRT1_2
close(rotate([h,0,0,h],[1,0,0]),[0,1,0])
close(rotate([h,h,0,0],[0,1,0]),[0,0,1])
close(attitude([h,0,0,-h]),[0,0,-90])
close(attitude([h,h,0,0]),[90,0,0])
assert.equal(attitude([h,0,h,0])[1],90)
const project=camera([2,3,4],0,Math.PI/6,20,200,100)
close(project([2,3,4]),[100,50,0])
close(project([3,3,4]),[120,50,0])
assert.ok(project([2,3,5])[1]<50)
assert.ok(project([2,2,4])[2]>0)

let steps=0
const tick=()=>steps++
const dt=1/120
let rem=advance(0,dt,.5,dt,tick)
assert.equal(steps,0)
rem=advance(rem,dt,.5,dt,tick)
assert.equal(steps,1)
rem=advance(rem,100,2,dt,tick)
assert.equal(steps,25)
assert.ok(rem>=0 && rem<dt)
advance(rem,-1,1,dt,tick)
assert.equal(steps,25)

const labels=[]
const ctx=new Proxy({},{
  get(target,key) {
    return (...args)=>{
      if(key==='fillText') labels.push(args.shift())
      for(const n of args.flat()) assert.ok(Number.isFinite(n),String(key))
    }
  }
})
const layout=[[1,1],[1,-1],[-1,-1],[-1,1]].map(([x,y])=>({position:[x*.16,y*.16,0]}))
for(const z of [.08,2]) {
  const snapshot={position:[0,0,z],quaternion:z===2?[h,h,0,0]:[1,0,0,0],
    commands:[0,.3,.8,1],forceWorld:[0,0,z===2?0:-9.8]}
  draw(ctx,600,400,snapshot,layout,.23,{az:.6,el:.64,zoom:1},[[0,0,0],snapshot.position])
}
for(const label of ['X','Y','Z','FL','FR','RR','RL']) assert.equal(labels.filter(x=>x===label).length,2)

const read=file=>readFileSync(new URL('./dist/'+file,import.meta.url),'utf8')
const html=read('quad.html'), app=read('quad-app.mjs')
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1])
assert.equal(new Set(ids).size,ids.length)
for(const [,id] of app.matchAll(/\bel\('([^']+)'\)/g)) assert.ok(ids.includes(id),id)
for(const id of ['hover','fall','failure','weak','play','reset','step','export','home'])
  assert.ok(html.includes('<button id="'+id+'"'))
for(const field of ['mass','arm','maxThrust','yawCoeff','linearDrag','angularDrag','clearance'])
  assert.ok(app.includes("['"+field+"'"))
assert.match(html,/<canvas[^>]+tabindex="0"[^>]+aria-label=/)
assert.match(html,/href="\.\/index.html"/)
assert.match(html,/src="\.\/quad-app.mjs"/)
assert.match(app,/label for="u\$\{i\}"/)
assert.match(app,/from '\.\/quad.mjs'/)
assert.doesNotMatch(read('quad-render.mjs'),/quad\.mjs|document\./)
assert.doesNotMatch(html+app+read('quad.css'),/https?:|fetch\(/)
console.log('PASS: quad projection, attitude, timing, mock canvas and UI markup')
