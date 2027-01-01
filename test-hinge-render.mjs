import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {corners,project,quaternion,visibleFaces,viewport} from './dist/hinge-render.mjs'

// Standalone reproduction because the hinge simulation isn't in this checkout.
// Both probes are on the arm's -Y face. Looking away from the camera
// (+sin az, +cos az, -tan el), both rays hit the pedestal top at z=.12.
const box=(id,position,dimensions)=>({id,position,dimensions,orientation:[0,0,0,1]})
const parts=[box('base',[0,0,.06],[.2,.2,.12]),
  box('arm',[.4,0,.16],[.8,.08,.08]),box('cube',[.6,.3,.1],[.2,.2,.2])]
const samples=[[.01,-.04,.14],[.02,-.04,.15]]
function contains(poly,[x,y]){
  return poly.every(([a,b],i)=>{
    const [c,d]=poly[(i+1)%poly.length]
    return (c-a)*(y-b)<=(d-b)*(x-a)+1e-12
  })
}
function owners(faces,p){
  return faces.filter(f=>contains(f.poly,p)&&!f.masks.some(m=>contains(m,p))).map(f=>f.i)
}
const mean=f=>f.poly.reduce((sum,p)=>sum+p[2]/4,0)
for(const angle of [0,.8,-1.4]){
  const rotate=([x,y,z])=>[x*Math.cos(angle)-y*Math.sin(angle),x*Math.sin(angle)+y*Math.cos(angle),z]
  const scene=parts.map(p=>({...p,position:rotate(p.position),orientation:quaternion([0,0,angle])}))
  const view=p=>project(p,.62-angle,.55)
  const faces=visibleFaces(scene.map(p=>corners(p).map(view)))
  for(const sample of samples){
    const p=view(rotate(sample))
    // Original painter would draw pedestal top (0,1) after arm side (1,2).
    const hits=faces.filter(f=>contains(f.poly,p)).sort((a,b)=>mean(a)-mean(b))
    assert.deepEqual(hits.map(f=>[f.i,f.j]),[[1,2],[0,1]])
    assert.deepEqual(owners(faces,p),[1])
  }
}

// Two intersecting slabs exchange visibility inside the same two top faces.
const slabs=[box('flat',[0,0,0],[2,2,.2]),box('tilted',[0,0,0],[2,2,.2])]
slabs[1].orientation=quaternion([0,Math.PI/6,0])
const crossing=visibleFaces(slabs.map(p=>corners(p).map(v=>project(v,0,Math.PI/2))))
assert.deepEqual(owners(crossing,[-.4,0]),[1])
assert.deepEqual(owners(crossing,[.4,0]),[0])

const finite=(...args)=>assert.ok(args.every(Number.isFinite))
let resize,captured,prevented=0,clips=0,frame=[],balance=0
globalThis.devicePixelRatio=3
globalThis.ResizeObserver=class {
  constructor(cb){resize=cb}
  observe(target){assert.equal(target,canvas)}
}
const ctx={
  setTransform:finite,clearRect(){frame=[]},beginPath(){},closePath(){},
  moveTo:finite,rect:finite,lineTo(x,y){finite(x,y);frame.push([x,y])},
  fill(){},stroke(){},fillText(_,x,y){finite(x,y)},
  save(){balance++},restore(){balance--},
  clip(rule){assert.equal(rule,'evenodd');clips++}
}
const canvas={clientWidth:600,clientHeight:400,getContext(type){
  assert.equal(type,'2d');return ctx
},setPointerCapture(id){captured=id}}
const camera=viewport(canvas)
camera.draw(parts,'arm')
assert.deepEqual([canvas.width,canvas.height],[1200,800])
assert.ok(clips>0 && frame.length>0)
const original=frame
const preventDefault=()=>prevented++
canvas.onkeydown({key:'ArrowLeft',preventDefault})
assert.notDeepEqual(frame,original)
camera.reset()
assert.deepEqual(frame,original)
canvas.onpointerdown({pointerId:2,clientX:20,clientY:30})
assert.equal(captured,2)
canvas.onpointermove({pointerId:2,clientX:80,clientY:50})
assert.notDeepEqual(frame,original)
const dragged=frame
canvas.onlostpointercapture()
canvas.onpointermove({pointerId:2,clientX:90,clientY:60})
assert.equal(frame,dragged)
canvas.onwheel({deltaY:-150,preventDefault})
assert.equal(prevented,2)
assert.notDeepEqual(frame,dragged)
camera.magnify(.5)
canvas.clientWidth=0
resize()
canvas.clientWidth=321
resize()
assert.equal(canvas.width,642)
assert.equal(balance,0)
const html=readFileSync(new URL('./dist/hinge.html',import.meta.url),'utf8')
assert.ok(html.includes("const {viewport} = await import('./hinge-render.mjs')"))
assert.ok(html.includes('mount(document, createMechanicalWorld, viewport)'))
console.log('Hinge depth, quaternion poses, orbit, zoom and resize PASS')
