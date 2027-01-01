// Active rotations, quaternion components in XYZW order.
export function quaternion([roll,pitch,yaw]) {
  const [a,b,c]=[roll,pitch,yaw].map(v=>Math.cos(v/2))
  const [x,y,z]=[roll,pitch,yaw].map(v=>Math.sin(v/2))
  return [x*b*c-a*y*z,a*y*c+x*b*z,a*b*z-x*y*c,a*b*c+x*y*z]
}

export function corners(part) {
  const [x,y,z,w]=part.orientation ?? quaternion(part.rotation)
  return Array.from({length:8},(_,i)=>{
    const [a,b,c]=part.dimensions.map((d,j)=>d*((i>>j)&1 ? .5 : -.5))
    const u=2*(y*c-z*b), v=2*(z*a-x*c), t=2*(x*b-y*a)
    return [a+w*u+y*t-z*v,b+w*v+z*u-x*t,c+w*t+x*v-y*u]
      .map((n,j)=>n+part.position[j])
  })
}

export function project([x,y,z],az,el) {
  const d=x*Math.sin(az)+y*Math.cos(az)
  return [x*Math.cos(az)-y*Math.sin(az),-d*Math.sin(el)-z*Math.cos(el),
    z*Math.sin(el)-d*Math.cos(el)]
}

const faces=[[0,2,3,1],[4,5,7,6],[0,1,5,4],[2,6,7,3],[0,4,6,2],[1,3,7,5]]

// Orthographic depth is affine over a face. Clip the other quad to the
// half-plane where it lies closer than this face. No tessellation needed.
function nearer(poly,depth,tie) {
  const result=[]
  let a=poly.at(-1), da=a[2]-depth(a)
  for(const b of poly){
    const db=b[2]-depth(b)
    const inside=d=>d>0 || (tie && d===0)
    if(inside(da)!==inside(db)){
      const t=da/(da-db)
      result.push(a.map((v,k)=>v+t*(b[k]-v)))
    }
    if(inside(db)) result.push(b)
    a=b; da=db
  }
  return result
}

export function visibleFaces(boxes){
  const front=[]
  boxes.forEach((box,i)=>faces.forEach((indices,j)=>{
    const poly=indices.map(k=>box[k])
    const [a,b,,c]=poly
    const [u,v,w]=b.map((n,k)=>n-a[k])
    const [s,t,r]=c.map((n,k)=>n-a[k])
    const det=u*t-v*s
    if(det>=-1e-12) return
    const dx=(w*t-v*r)/det, dy=(u*r-w*s)/det
    const depth=([x,y])=>a[2]+dx*(x-a[0])+dy*(y-a[1])
    front.push({poly,i,j,depth})
  }))
  // Visible faces of a single convex box have disjoint interiors.
  return front.map(({poly,i,j,depth})=>({
    poly,i,j, masks:front.filter(f=>f.i!==i)
      .map(f=>nearer(f.poly,depth,f.i>i)).filter(p=>p.length>=3)
  }))
}

export function viewport(canvas) {
  const ctx=canvas.getContext('2d')
  let az,el,zoom,drag,parts,selected
  function reset(){az=.62; el=.55; zoom=1; draw()}
  function magnify(k){zoom=Math.max(.15,Math.min(12,zoom*k)); draw()}
  function orbit(x,y){az+=x; el=Math.max(.06,Math.min(1.56,el+y)); draw()}
  function draw(next=parts,id=selected){
    if(!next) return
    parts=next; selected=id
    const W=canvas.clientWidth,H=canvas.clientHeight,r=Math.min(devicePixelRatio,2)
    if(!W||!H) return
    if(canvas.width!==Math.round(W*r)||canvas.height!==Math.round(H*r)){
      canvas.width=Math.round(W*r); canvas.height=Math.round(H*r)
    }
    ctx.setTransform(r,0,0,r,0,0)
    ctx.clearRect(0,0,W,H)
    if(!parts.length) return
    const boxes=parts.map(corners), points=boxes.flat()
    const spans=[0,1,2].map(j=>{
      const values=points.map(p=>p[j])
      return [Math.min(...values),Math.max(...values)]
    })
    const center=spans.map(([a,b])=>(a+b)/2)
    const size=Math.hypot(...spans.map(([a,b])=>b-a)) || 1
    const scale=.78*Math.min(W,H)*zoom/size
    function screen(p){
      const [x,y,d]=project(p.map((n,j)=>n-center[j]),az,el)
      return [W/2+x*scale,H/2+y*scale,d]
    }
    function path(ps,stroke,fill,width=1){
      ctx.beginPath()
      for(const [x,y] of ps) ctx.lineTo(x,y)
      if(fill){ctx.closePath();ctx.fillStyle=fill;ctx.fill()}
      ctx.lineWidth=width;ctx.strokeStyle=stroke;ctx.stroke()
    }
    const grid=10**Math.round(Math.log10(size/6/zoom))
    const [X,Y]=center.map(n=>Math.round(n/grid)*grid)
    const extent=grid*60
    for(let i=-60;i<=60;i++){
      const x=X+i*grid,y=Y+i*grid
      path([screen([x,Y-extent,0]),screen([x,Y+extent,0])],x===0?'#548e88':'#263a49')
      path([screen([X-extent,y,0]),screen([X+extent,y,0])],y===0?'#975f58':'#263a49')
    }
    for(const box of boxes){
      const shadow=box.map(([x,y])=>screen([x,y,0]))
      for(const indices of faces) path(indices.map(k=>shadow[k]),'transparent','#020b1126')
    }
    for(const {poly,i,j,masks} of visibleFaces(boxes.map(box=>box.map(screen)))){
      ctx.save()
      // Intersect complements individually so overlapping masks stay hidden.
      // Clip both fill and original outline, without stroking depth cuts.
      for(const mask of masks){
        ctx.beginPath()
        ctx.rect(0,0,W,H)
        ctx.moveTo(mask[0][0],mask[0][1])
        for(const [x,y] of mask.slice(1)) ctx.lineTo(x,y)
        ctx.closePath()
        ctx.clip('evenodd')
      }
      const active=parts[i].id===id
      path(poly,active?'#fff3c8':'#102838',
        `hsl(${[204,166,35,262][i%4]} 62% ${[32,64,45,49,38,40][j]}%)`,active?2:1)
      ctx.restore()
    }
    ctx.font='12px monospace'
    ;['X','Y','Z'].forEach((name,i)=>{
      const [x,y]=project([0,1,2].map(j=>Number(i===j)),az,el)
      const color=['#ff9281','#67e2bf','#95c8ff'][i]
      path([[52,H-52],[52+30*x,H-52+30*y]],color,null,2)
      ctx.fillStyle=color;ctx.fillText(name,48+41*x,H-48+41*y)
    })
    ctx.fillStyle='#afc3d3';ctx.fillText('Grid '+Number(grid.toPrecision(2))+' m',W-122,H-20)
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=e}
  canvas.onlostpointercapture=()=>{drag=null}
  canvas.onpointermove=e=>{
    if(drag?.pointerId!==e.pointerId)return
    orbit((e.clientX-drag.clientX)*.01,(e.clientY-drag.clientY)*.01);drag=e
  }
  canvas.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.001))}
  canvas.onkeydown=e=>{
    const move={ArrowLeft:[-.1,0],ArrowRight:[.1,0],ArrowUp:[0,.1],ArrowDown:[0,-.1]}[e.key]
    if(move){e.preventDefault();orbit(...move)}
  }
  new ResizeObserver(()=>draw()).observe(canvas)
  reset()
  return {draw,reset,magnify}
}
