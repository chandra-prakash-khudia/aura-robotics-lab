import {QuadSimulation, DT, G, rotorLayout} from './quad.mjs'
import {advance, attitude, draw} from './quad-render.mjs'

const el = id => document.getElementById(id)
const canvas=el('view'), ctx=canvas.getContext('2d')
const fields = [
  ['mass','Mass (kg)',.1,10],
  ['arm','Arm (m)',.05,1],
  ['maxThrust','N per rotor',.1,100],
  ['yawCoeff','Yaw coeff. (m)',0,.1],
  ['linearDrag','Drag (N·s/m)',0,5],
  ['angularDrag','Angular (N·m·s/rad)',0,1],
  ['clearance','Clearance (m)',.01,.5]
]
for(const [key,name,min,max] of fields) {
  el('fields').insertAdjacentHTML('beforeend',
    `<label>${name}<input id="${key}" required type="number" min="${min}" max="${max}" step="any"></label>`)
}
const motors=['FL · Front left','FR · Front right','RR · Rear right','RL · Rear left','Collective']
for(const i of [4,0,1,2,3]) {
  el('sliders').insertAdjacentHTML('beforeend',
    `<label for="u${i}">${motors[i]}<output id="o${i}"></output></label>
     <input id="u${i}" type="range" min="0" max="1" step="any">`)
  el('u'+i).oninput = event => {
    const commands=sim.snapshot().commands
    const speed=event.target.valueAsNumber
    if(i===4) commands.fill(speed)
    else commands[i]=speed
    sim.setCommands(commands)
    syncCommands()
    el('status').textContent='Manual motor commands active.'
    render()
  }
}
const labels=['Altitude · m','Velocity · m/s','Roll / pitch / yaw · °','Thrust · N','Net force · N','Body torque · N·m','Grounded','Contacts','Max thrust / weight','Hover speed']
labels.forEach((name,i)=>el('metrics').insertAdjacentHTML('beforeend',
  `<div><dt>${name}</dt><dd id="m${i}"></dd></div>`))

let sim, layout, path, last, remainder, running=false
const percent=u=>(100*u).toFixed(1)+'%'
function syncCommands() {
  const {commands}=sim.snapshot()
  const mean=commands.reduce((a,b)=>a+b)/4
  commands.concat(mean).forEach((u,i)=>{
    const value=i===4 && commands.some(v=>v!==commands[0]) ? 'Mixed':percent(u)
    el('u'+i).value=u
    el('u'+i).setAttribute('aria-valuetext',value)
    el('o'+i).textContent=value
  })
}
const initialView=()=>({az:.62,el:.64,zoom:1})
let view=initialView()
const vector=(v,n=2)=>v.map(x=>x.toFixed(n)).join(' / ')
function render() {
  const s=sim.snapshot(), c=sim.config, hover=sim.hoverCommand()
  el('clock').textContent=s.t.toFixed(3)+' s'
  const values=[s.position[2].toFixed(3),vector(s.velocity),vector(attitude(s.quaternion),1),
    s.thrusts.reduce((a,b)=>a+b,0).toFixed(2),vector(s.forceWorld),vector(s.torqueBody,4),
    s.grounded?'Yes':'No',s.contactCount,(4*c.maxThrust/(c.mass*G)).toFixed(2)+'×',
    hover===null?'Unavailable':percent(hover)]
  values.forEach((v,i)=>{
    const cell=el('m'+i)
    if(cell.textContent!==String(v)) cell.textContent=v
  })
  const width=canvas.clientWidth,height=canvas.clientHeight
  if(!width || !height) return
  const ratio=Math.min(devicePixelRatio,2)
  if(canvas.width!==Math.round(width*ratio)||canvas.height!==Math.round(height*ratio)){
    canvas.width=Math.round(width*ratio)
    canvas.height=Math.round(height*ratio)
  }
  ctx.setTransform(ratio,0,0,ratio,0,0)
  draw(ctx,width,height,s,layout,c.arm,view,path)
}
function run(on) {
  running=on
  last=performance.now()
  el('play').textContent=on?'Ⅱ Pause':'▶ Play'
  el('state').textContent=on?'Running':'Paused'
}
function load(next,message) {
  run(false)
  sim=next
  remainder=0
  layout=rotorLayout(sim.config)
  path=[sim.snapshot().position]
  for(const [key] of fields) el(key).value=sim.config[key]
  syncCommands()
  if(message) el('status').textContent=message
  render()
}
el('config').onsubmit=event=>{
  event.preventDefault()
  const config=Object.fromEntries(fields.map(([key])=>[key,el(key).valueAsNumber]))
  try { load(new QuadSimulation(config),'Airframe applied. Motors at zero.') }
  catch(error) { el('status').textContent=error.message }
}
el('reset').onclick=()=>load(new QuadSimulation(sim.config),'Reset to pad. Motors at zero.')
for(const id of ['hover','fall','failure','weak']) {
  el(id).onclick=()=>{
    const c=sim.config
    const next=new QuadSimulation(id==='weak'?{...c,maxThrust:c.mass*G*.2}:c)
    const hover=next.hoverCommand()
    if(hover===null && id==='hover') {
      el('status').textContent='Hover unavailable. Increase thrust or reduce mass and apply.'
      return
    }
    next.reset({position:[0,0,2]})
    const commands=Array(4).fill(id==='fall'?0:id==='weak'?1:hover??1)
    if(id==='failure') commands[0]=0
    next.setCommands(commands)
    const info={
      hover:'Level hover command without feedback.',
      fall:'All motors off.',
      failure:'FL off. Other motors at '+(hover===null?'full':'hover')+' speed.',
      weak:'Airframe changed to 0.8× thrust / weight. All motors at full speed.'
    }
    load(next,info[id]+' Start at 2 m. Press Play.')
  }
}
function step() {
  sim.step()
  const s=sim.snapshot()
  if(s.tick%4===0) {
    path.push(s.position)
    if(path.length>450) path.shift()
  }
}
el('step').onclick=()=>{run(false); remainder=0; step(); render()}
el('play').onclick=()=>run(!running)
document.addEventListener('visibilitychange',()=>{if(document.hidden) run(false)})
function frame(now) {
  if(running) {
    remainder=advance(remainder,(now-last)/1000,Number(el('speed').value),DT,step)
    last=now
    render()
  }
  requestAnimationFrame(frame)
}
el('export').onclick=()=>{
  const data={config:sim.config,snapshot:sim.snapshot(),hoverCommand:sim.hoverCommand()}
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  link.download='quad-'+data.snapshot.tick+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}
function adjust(dx,dy,zoom=1) {
  view.az+=dx
  view.el=Math.max(.15,Math.min(1.48,view.el+dy))
  view.zoom=Math.max(.15,Math.min(4,view.zoom*zoom))
  render()
}
el('home').onclick=()=>{view=initialView();render()}
let pointer
canvas.onpointerdown=e=>{
  canvas.setPointerCapture(e.pointerId)
  pointer=e
}
canvas.onpointermove=e=>{
  if(!canvas.hasPointerCapture(e.pointerId)||pointer?.pointerId!==e.pointerId) return
  adjust((pointer.clientX-e.clientX)*.008,(e.clientY-pointer.clientY)*.008)
  pointer=e
}
canvas.addEventListener('wheel',e=>{
  e.preventDefault()
  adjust(0,0,Math.exp(-e.deltaY*.001))
},{passive:false})
canvas.onkeydown=e=>{
  const keys={ArrowLeft:[-.1,0],ArrowRight:[.1,0],ArrowUp:[0,.1],ArrowDown:[0,-.1],
    '+':[0,0,1.1],'=':[0,0,1.1],'-':[0,0,1/1.1]}
  if(Object.hasOwn(keys,e.key)){e.preventDefault();adjust(...keys[e.key])}
}
// Accept only a complete set of numeric airframe parameters from the local builder.
const params = new URLSearchParams(location.search)
const keys = [...params.keys()]
if (!keys.length) {
  load(new QuadSimulation())
} else {
  try {
    const names = fields.map(([key]) => key)
    if (keys.length !== names.length || names.some(key => params.getAll(key).length !== 1 || !params.get(key).trim())) {
      throw new Error('Incomplete or unexpected airframe parameters')
    }
    const config = Object.fromEntries(names.map(key => [key, Number(params.get(key))]))
    load(new QuadSimulation(config), 'Assembled airframe loaded. Select an experiment or set motor speeds.')
  } catch {
    load(new QuadSimulation(), 'Invalid assembled-airframe parameters. Default airframe loaded instead.')
  }
}
new ResizeObserver(render).observe(canvas)
requestAnimationFrame(frame)
