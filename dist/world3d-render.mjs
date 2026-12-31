const axes = [[1,0,0],[0,1,0],[0,0,1]]
const dot = (a,b) => a.reduce((sum,x,i) => sum+x*b[i],0)
const offset = (p,v,k) => p.map((x,i) => x+k*v[i])
const clamp = (v,min,max) => Math.min(max,Math.max(min,v))

export function fit(scene, snapshot) {
  const lo = [Infinity,Infinity,0], hi = [-Infinity,-Infinity,0]
  const positions = new Map(snapshot.spheres.map(s => [s.id,s.p]))
  for (const body of [...scene.boxes,...scene.spheres]) {
    const center = positions.get(body.id) ?? body.p
    center.forEach((x,i) => {
      const extent = body.h?.[i] ?? body.r
      lo[i] = Math.min(lo[i],x-extent)
      hi[i] = Math.max(hi[i],x+extent)
    })
  }
  if (!Number.isFinite(lo[0])) return {center:[0,0,0], span:8}
  return {center:lo.map((x,i)=>(x+hi[i])/2),
    span:Math.max(4,1.35*Math.hypot(...offset(hi,lo,-1)))}
}

export function projection({center,span,yaw,pitch},w,h) {
  const scale = Math.min(w,h)/span
  const c=Math.cos(yaw), s=Math.sin(yaw), u=Math.cos(pitch), v=Math.sin(pitch)
  const right=[c,s,0], up=[-s*v,c*v,u], eye=[s*u,-c*u,v]
  const project = point => {
    const d=offset(point,center,-1)
    return [w/2+scale*dot(d,right),h/2-scale*dot(d,up),dot(d,eye)]
  }
  return {project,scale,eye}
}

export function render(ctx,w,h,camera,scene,snapshot) {
  const {project:P,scale,eye}=projection(camera,w,h)
  ctx.clearRect(0,0,w,h)
  ctx.font='bold 12px system-ui'
  function path(points,color,width=1,fill=false) {
    ctx.beginPath()
    points.forEach(([x,y],i)=> i ? ctx.lineTo(x,y) : ctx.moveTo(x,y))
    if (fill) {
      ctx.closePath()
      ctx.fillStyle=color
      ctx.fill()
    }
    ctx.strokeStyle=fill?'#97c9fa99':color
    ctx.lineWidth=width
    ctx.stroke()
  }
  function label(text,x,y,color) {
    ctx.fillStyle=color
    ctx.fillText(text,x,y)
  }
  const step=10**Math.ceil(Math.log10(20/scale))
  // Intersect the central viewing ray with the floor before bounding the grid.
  const [cx,cy]=offset(camera.center,eye,-camera.center[2]/eye[2])
  const reach=(w+h)/scale/eye[2]
  for (let i=0;i<2;i++) {
    const center=i?cy:cx
    const first=Math.floor((center-reach)/step)
    for(let line=0;line<=Math.ceil(2*reach/step)+1;line++){
      const j=first+line
      const k=j*step
      path([-reach,reach].map(d=>P(i?[cx+d,k,0]:[k,cy+d,0])),
        j===0?(i?'#ff9278':'#78dfab'):j%5?'#30435a88':'#465f78aa')
    }
  }
  const radii=new Map(scene.spheres.map(s=>[s.id,s.r]))
  const spheres=snapshot.spheres.map(s=>({...s,r:radii.get(s.id)}))
  for(const {p,r} of spheres){
    const [x,y]=P([p[0],p[1],0])
    ctx.fillStyle='#02091266'
    ctx.beginPath()
    ctx.ellipse(x,y,r*scale,r*scale*eye[2],0,0,Math.PI*2)
    ctx.fill()
  }
  const faces=[]
  const obstacles=[]
  for(const {p,h,id} of scene.boxes){
    const polygons=[]
    obstacles.push({center:p,half:h,polygons})
    axes.forEach((axis,i)=>{
      if(eye[i]===0) return
      const mid=offset(p,axis,Math.sign(eye[i])*h[i])
      const j=(i+1)%3,k=(i+2)%3
      const points=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>
        P(offset(offset(mid,axes[j],a*h[j]),axes[k],b*h[k])))
      polygons.push(points)
      faces.push({depth:P(mid)[2],draw(){
        path(points,['#345782','#254366','#527ead'][i],1,true)
        if(i===2) label('#'+id,...P(mid).slice(0,2),'#e4f3ff')
      }})
    })
  }
  faces.sort((a,b)=>a.depth-b.depth).forEach(face=>face.draw())

  // For disjoint bodies the vector from the closest box point to the
  // sphere center is a separating normal. Parallel rays can only cross
  // from sphere to box toward the eye when this dot product is negative.
  spheres.sort((a,b)=>P(a.p)[2]-P(b.p)[2])
  for(const {p,r,id} of spheres){
    const [x,y]=P(p), size=r*scale
    ctx.save()
    for(const {center,half,polygons} of obstacles){
      const normal=offset(p,center,-1).map((d,i)=>d-clamp(d,-half[i],half[i]))
      if(dot(normal,eye)>=0) continue
      // Visible faces tile one silhouette. Intersect clips separately
      // so overlapping obstacles cannot cancel each other by parity.
      ctx.beginPath()
      ctx.rect(0,0,w,h)
      for(const points of polygons){
        points.forEach(([x,y],i)=>i ? ctx.lineTo(x,y) : ctx.moveTo(x,y))
        ctx.closePath()
      }
      ctx.clip('evenodd')
    }
    const gradient=ctx.createRadialGradient(x-size*.34,y-size*.42,0,x,y,size)
    gradient.addColorStop(0,'#fff5cf')
    gradient.addColorStop(.45,'#ffb34e')
    gradient.addColorStop(1,'#ad4829')
    ctx.fillStyle=gradient
    ctx.beginPath()
    ctx.arc(x,y,size,0,2*Math.PI)
    ctx.fill()
    label('#'+id,x+size+4,y,'#ffdaa4')
    ctx.restore()
  }
  const byId=new Map(spheres.map(s=>[s.id,s]))
  for(const {a,n,jn} of snapshot.contacts){
    const {p,r}=byId.get(a)
    const start=offset(p,n,-r)
    const [x,y]=P(start)
    const [X,Y]=P(offset(start,n,Math.min(100,32*Math.log1p(jn))/scale))
    const color='#62ffe1'
    ctx.fillStyle=color
    ctx.beginPath()
    ctx.arc(x,y,4,0,2*Math.PI)
    ctx.fill()
    if(Math.hypot(X-x,Y-y)>5){
      path([[x,y],[X,Y]],color,3)
      const angle=Math.atan2(Y-y,X-x)
      const wing=t=>[X-7*Math.cos(angle+t),Y-7*Math.sin(angle+t)]
      path([wing(.55),[X,Y],wing(-.55)],color,3)
    }
  }
  const origin=P(camera.center)
  axes.forEach((axis,i)=>{
    const tip=P(offset(camera.center,axis,32/scale))
    const x=52+tip[0]-origin[0],y=h-50+tip[1]-origin[1]
    const color=['#ff9278','#78dfab','#72beff'][i]
    path([[52,h-50],[x,y]],color,2)
    label('XYZ'[i],x+2,y,color)
  })
}

export function viewport(canvas,read) {
  const camera={yaw:.55,pitch:.52}
  function draw(){
    const {scene,snapshot}=read()
    const w=canvas.clientWidth,h=canvas.clientHeight
    if(!w || !h) return
    const ratio=Math.min(devicePixelRatio,2)
    if(canvas.width!==Math.round(w*ratio)) canvas.width=Math.round(w*ratio)
    if(canvas.height!==Math.round(h*ratio)) canvas.height=Math.round(h*ratio)
    const ctx=canvas.getContext('2d')
    ctx.setTransform(ratio,0,0,ratio,0,0)
    render(ctx,w,h,camera,scene,snapshot)
  }
  function frame(){
    const {scene,snapshot}=read()
    Object.assign(camera,fit(scene,snapshot))
    draw()
  }
  function zoom(k){ camera.span=clamp(camera.span*k,.25,500); draw() }
  function orbit(dx,dy){
    camera.yaw-=dx*.009
    camera.pitch=clamp(camera.pitch+dy*.009,.17,1.53)
    draw()
  }
  canvas.onpointerdown=e=>canvas.setPointerCapture(e.pointerId)
  canvas.onpointermove=e=>{
    if(canvas.hasPointerCapture(e.pointerId)) orbit(e.movementX,e.movementY)
  }
  canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(e.deltaY*.001))}
  canvas.onkeydown=e=>{
    const delta={ArrowUp:[0,10],ArrowDown:[0,-10],ArrowLeft:[-10,0],ArrowRight:[10,0]}[e.key]
    if(delta) orbit(...delta)
    else if(['+','=','-'].includes(e.key)) zoom(e.key==='-'?1.2:1/1.2)
    else return
    e.preventDefault()
  }
  frame()
  new ResizeObserver(draw).observe(canvas)
  return {draw,frame,zoom}
}
