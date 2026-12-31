const clamp = (x, low, high) => Math.max(low, Math.min(high, x))
const add = (a,b) => a.map((v,i) => v+b[i])
const scale = (a,k) => a.map(v => v*k)
const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x]

export function rotate([w,x,y,z], vector) {
  const axis = [x,y,z]
  const t = scale(cross(axis,vector),2)
  return add(vector,add(scale(t,w),cross(axis,t)))
}

export function attitude([w,x,y,z]) {
  return [
    Math.atan2(2*(w*x+y*z),1-2*(x*x+y*y)),
    Math.asin(clamp(2*(w*y-z*x),-1,1)),
    Math.atan2(2*(w*z+x*y),1-2*(y*y+z*z))
  ].map(r => r*180/Math.PI)
}

// Drop excess wall time after stalls. Keep only a fractional step in reserve.
export function advance(remainder, elapsed, speed, dt, step) {
  const total = remainder + clamp(elapsed,0,.1)*speed
  const count = Math.floor(total/dt)
  for (let i=0; i<Math.min(24,count); i++) step()
  return total-count*dt
}

export function camera(target, azimuth, elevation, pixels, width, height) {
  const c=Math.cos(azimuth), s=Math.sin(azimuth)
  const u=Math.cos(elevation), v=Math.sin(elevation)
  return point => {
    const [x,y,z] = point.map((n,i) => n-target[i])
    const near = s*x-c*y
    return [width/2+pixels*(c*x+s*y), height/2+pixels*(v*near-u*z), u*near+v*z]
  }
}

export function draw(ctx,width,height,snapshot,layout,arm,view,path) {
  const {position,quaternion,commands,forceWorld} = snapshot
  const [x,y,z] = position
  const size = Math.min(width,height)
  const pixels = size*.29*view.zoom/arm
  const target = [x,y,z-Math.min(z/2,size*.18/pixels)]
  const project = camera(target,view.az,view.el,pixels,width,height)
  const body = p => add(position,rotate(quaternion,p))
  const mint='#61efd1', blue='#86adff', orange='#ffad60'
  ctx.clearRect(0,0,width,height)
  ctx.lineCap='round'
  ctx.font='bold 12px monospace'
  ctx.textAlign='center'
  function line(points,color,weight=1,fill=false) {
    ctx.beginPath()
    points.forEach(([a,b],i) => i ? ctx.lineTo(a,b) : ctx.moveTo(a,b))
    ctx.strokeStyle=ctx.fillStyle=color
    ctx.lineWidth=weight
    if (fill) ctx.fill()
    else ctx.stroke()
  }
  function disk(center,r,ground=false) {
    return Array.from({length:49},(_,i) => {
      const a=i*Math.PI/24
      const offset=[r*Math.cos(a),r*Math.sin(a),0]
      return project(add(center,ground ? offset : rotate(quaternion,offset)))
    })
  }
  const base = 10**Math.floor(Math.log10(32/pixels))
  const spacing = base*[1,2,5,10].find(n => n*base*pixels >= 32)
  const span = Math.ceil((width+height)/(pixels*spacing*Math.sin(view.el)))
  const gx=Math.round(x/spacing), gy=Math.round(y/spacing)
  for(let i=-span;i<=span;i++) {
    const grid = (a,b) => project([(gx+a)*spacing,(gy+b)*spacing,0])
    line([grid(i,-span),grid(i,span)],(gx+i)%5 ? '#192e40':'#284458')
    line([grid(-span,i),grid(span,i)],(gy+i)%5 ? '#192e40':'#284458')
  }
  line(disk([x,y,0],arm,true),'#02091199',1,true)
  const center=project(position)
  ctx.setLineDash([4,5])
  line([project([x,y,0]),center],'#8aa8be')
  line(path.map(project),'#f596d3',2)
  ctx.setLineDash([])
  const unit=arm*pixels
  const motors=layout.map(({position:p},i) => {
    const hub=body(p)
    return {hub,point:project(hub),i}
  }).sort((a,b)=>a.point[2]-b.point[2])
  for(const {point,i} of motors) {
    line([center,point],'#050c15',unit*.14)
    line([center,point],i<2 ? '#387f80':'#476194',unit*.085)
  }
  const hull = [[.42,0],[.12,.26],[-.32,.23],[-.32,-.23],[.12,-.26],[.42,0]]
  for(const h of [-.09,.09]) {
    const face=hull.map(([a,b])=>project(body(scale([a,b,h],arm))))
    line(face,h<0?'#05111e':'#29455e',1,true)
    line(face,'#94b4c9',1.5)
  }
  line([center,project(body([arm*.38,0,arm*.1]))],mint,4)
  for(const {hub,point:[a,b],i} of motors) {
    const color=i<2 ? mint:blue
    const ring=disk(hub,.43*arm)
    line(ring,color+'28',1,true)
    line(ring,color,2)
    ctx.beginPath()
    ctx.arc(a,b,12,0,2*Math.PI)
    ctx.fillStyle='#0a1420'
    ctx.fill()
    ctx.strokeStyle=color
    ctx.lineWidth=3
    ctx.beginPath()
    ctx.arc(a,b,13,-Math.PI/2,2*Math.PI*commands[i]-Math.PI/2)
    ctx.stroke()
    ctx.fillStyle=color
    ctx.fillText(['FL','FR','RR','RL'][i],a,b+4)
  }
  const mag=Math.hypot(...forceWorld)
  if(mag>1e-8) {
    const [a,b]=project(add(position,scale(forceWorld,size*.24/(pixels*(4+mag)))))
    const angle=Math.atan2(b-center[1],a-center[0])
    if(Math.hypot(a-center[0],b-center[1])>5) {
      line([center,[a,b]],orange,3)
      for(const d of [-.48,.48]) line([[a,b],[a-10*Math.cos(angle+d),b-10*Math.sin(angle+d)]],orange,3)
    }
  }
  const axes=camera([0,0,0],view.az,view.el,30,50,height-50)
  ;['X','Y','Z'].forEach((name,i)=>{
    const axis=[0,0,0]
    axis[i]=1
    const color=['#ff937f',mint,blue][i]
    line([axes([0,0,0]),axes(axis)],color,2)
    ctx.fillStyle=color
    ctx.fillText(name,...axes(scale(axis,1.32)).slice(0,2))
  })
  ctx.fillStyle='#a1b6c7'
  ctx.fillText('Grid '+Number(spacing.toPrecision(2))+' m',width-54,height-12)
}
