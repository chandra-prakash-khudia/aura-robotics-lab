// AURA Robotics Lab: dependency-free deterministic 2D rover simulator.
import {advanceWheels} from "./motor.mjs";
import {createOccupancy,integrateScan} from "./occupancy.mjs";
// World units: metres; x right, y down; radians clockwise from +x.
export const ROBOT_RADIUS = 0.28;
export const WHEELBASE = 0.46;
export const WHEEL_RADIUS = 0.075;
export const ENCODER_TICKS_PER_REV = 360;
export const PLAN_CLEARANCE = 0.48;
const CELL = 0.4;
const TAU = 2 * Math.PI;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const box = (x,y,w,h) => ({x,y,w,h});
const clone = (obj) => JSON.parse(JSON.stringify(obj));

export const WORLD_PRESETS = [
  {id:'warehouse', name:'Warehouse',description:'Navigate among storage racks and loading lanes.',width:22,height:14,
    start:{x:1.4,y:1.4,theta:0},goal:{x:20.4,y:12.4},
    obstacles:[box(4,1.0,2.2,7.7),box(9.0,4.8,2.2,7.9),box(14.2,1.0,2.2,7.7),box(18.5,4.8,1.3,5.1),box(6.9,11.4,1.1,1.2)]},
  {id:'office',name:'Office',description:'Drive through rooms, corridors and narrow doorways.',width:22,height:14,
    start:{x:1.4,y:1.6,theta:0},goal:{x:20.4,y:12.5},
    obstacles:[box(0,4.8,5.5,0.35),box(7.3,0,0.35,8.8),box(7.3,10.9,0.35,3.1),
      box(11.1,4.5,10.9,0.35),box(11.1,4.5,.35,4.1),box(11.1,10.7,.35,3.3),
      box(16.8,5.0,.35,4.6),box(16.8,11.6,.35,2.4),box(2.4,7.5,2.0,2.0),box(13.9,6.1,1.3,1.3)]},
  {id:'maze',name:'Maze',description:'A weaving route tests deliberate planning and following.',width:22,height:14,
    start:{x:1.3,y:1.4,theta:0},goal:{x:20.6,y:12.4},
    obstacles:[box(4.5,0,0.6,10.3),box(9.1,3.7,.6,10.3),box(13.5,0,.6,10.3),box(17.8,3.7,.6,10.3)]},
  {id:'open',name:'Test Arena',description:'A flexible obstacle field for experiments and manual control.',width:22,height:14,
    start:{x:1.5,y:7,theta:0},goal:{x:20.1,y:7},
    obstacles:[box(4.7,5.6,2.1,2.8),box(9,2.1,2.4,2.2),box(9.7,8.3,1.5,3.2),box(14.7,4.2,2,3.1),box(17.5,9.8,2,2.3)]}
];

const DEFAULT_CONFIG = {maxSpeed:1.4,maxOmega:2.8,sensorRange:6,sensorNoise:0.025,motorMode:"ideal",mapMode:"instant"};
function circleHitsRect(x,y,r,obstacle) {
  const nx=clamp(x,obstacle.x,obstacle.x+obstacle.w);
  const ny=clamp(y,obstacle.y,obstacle.y+obstacle.h);
  return Math.hypot(x-nx,y-ny)<r-1e-9;
}
function pointClear(world,x,y,r=PLAN_CLEARANCE) {
  if(!Number.isFinite(x)||!Number.isFinite(y))return false;
  if(x<r||y<r||x>world.width-r||y>world.height-r)return false;
  return !world.obstacles.some(o=>circleHitsRect(x,y,r,o));
}
function lineClear(world,a,b,r=PLAN_CLEARANCE) {
  const n=Math.max(1,Math.ceil(dist(a,b)/.12));
  for(let i=0;i<=n;i++){let t=i/n;if(!pointClear(world,a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,r))return false;}
  return true;
}
class MinHeap {
  items=[];
  push(node){const p=this.items;p.push(node);let i=p.length-1;while(i){const parent=(i-1)>>1;if(p[parent].f<=node.f)break;p[i]=p[parent];i=parent;}p[i]=node;}
  pop(){const p=this.items;if(!p.length)return null;const root=p[0],last=p.pop();if(p.length){let i=0;while(true){let child=i*2+1;if(child>=p.length)break;if(child+1<p.length&&p[child+1].f<p[child].f)child++;if(last.f<=p[child].f)break;p[i]=p[child];i=child;}p[i]=last;}return root;}
}
function route(world,start,goal){
  // Conservative clearance for the rover footprint and controller tracking error.
  // If manually positioned closer to a wall, allow escape at physical clearance.
  const r=PLAN_CLEARANCE;
  if(!pointClear(world,goal.x,goal.y,r)||!pointClear(world,start.x,start.y,ROBOT_RADIUS))return [];
  if(lineClear(world,start,goal,r))return [{...start},{...goal}];
  const cols=Math.ceil(world.width/CELL),rows=Math.ceil(world.height/CELL),N=cols*rows;
  const pts=new Array(N),safe=new Uint8Array(N);
  for(let i=0;i<N;i++){
    const p={x:(i%cols+.5)*CELL,y:(Math.floor(i/cols)+.5)*CELL};
    pts[i]=p;safe[i]=pointClear(world,p.x,p.y,r)?1:0;
  }
  function closest(p,allowEscape){
    let best=-1,bd=Infinity;
    for(let i=0;i<N;i++)if(safe[i]){
      const d=dist(p,pts[i]);if(d>=bd)continue;
      if(lineClear(world,p,pts[i],allowEscape?ROBOT_RADIUS:r)){best=i;bd=d;}
    }return best;
  }
  const s=closest(start,!pointClear(world,start.x,start.y,r)),g=closest(goal,false);
  if(s<0||g<0)return [];
  const cost=new Float64Array(N).fill(Infinity),from=new Int32Array(N).fill(-1),done=new Uint8Array(N);
  const heap=new MinHeap();cost[s]=0;heap.push({i:s,f:dist(pts[s],pts[g])});
  const deltas=[[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[1,-1],[-1,1],[1,1]];
  while(heap.items.length){
    const {i}=heap.pop();if(done[i])continue;done[i]=1;if(i===g)break;
    const cx=i%cols,cy=Math.floor(i/cols);
    for(const [dx,dy] of deltas){
      const x=cx+dx,y=cy+dy;if(x<0||x>=cols||y<0||y>=rows)continue;
      const j=y*cols+x;if(!safe[j]||done[j])continue;
      // Prevent diagonal corner cuts and test each motion segment.
      if(dx&&dy&&(!safe[cy*cols+x]||!safe[y*cols+cx]))continue;
      if(!lineClear(world,pts[i],pts[j],r))continue;
      const c=cost[i]+dist(pts[i],pts[j]);if(c>=cost[j])continue;
      cost[j]=c;from[j]=i;heap.push({i:j,f:c+dist(pts[j],pts[g])});
    }
  }
  if(s!==g&&from[g]<0)return [];
  const reverse=[];let j=g;while(j!==-1){reverse.push(pts[j]);if(j===s)break;j=from[j];}
  const raw=[{...start},...reverse.reverse(),{...goal}];
  const out=[raw[0]];let k=0;
  while(k<raw.length-1){
    let next=raw.length-1;
    while(next>k+1&&!lineClear(world,raw[k],raw[next],r))next--;
    out.push(raw[next]);k=next;
  }
  return out.filter((p,i)=>!i||dist(p,out[i-1])>1e-6);
}
function rayIntersectBox(x,y,dx,dy,o){
  let min=-Infinity,max=Infinity;
  for(const [p,d,lo,hi] of [[x,dx,o.x,o.x+o.w],[y,dy,o.y,o.y+o.h]]){
    if(Math.abs(d)<1e-10){if(p<lo||p>hi)return Infinity;continue;}
    const a=(lo-p)/d,b=(hi-p)/d;
    min=Math.max(min,Math.min(a,b));max=Math.min(max,Math.max(a,b));
    if(min>max)return Infinity;
  }
  if(max<0)return Infinity;return min>=0?min:max;
}
function raycast(world,x,y,angle,range){
  const dx=Math.cos(angle),dy=Math.sin(angle);
  let t=Infinity;
  if(dx>1e-10)t=Math.min(t,(world.width-x)/dx);
  else if(dx< -1e-10)t=Math.min(t,-x/dx);
  if(dy>1e-10)t=Math.min(t,(world.height-y)/dy);
  else if(dy< -1e-10)t=Math.min(t,-y/dy);
  for(const o of world.obstacles)t=Math.min(t,rayIntersectBox(x,y,dx,dy,o));
  return {dist:Math.min(range,t),hit:t<=range};
}

export class Simulation {
  constructor(worldId='warehouse'){
    this.config={...DEFAULT_CONFIG};this.setWorld(worldId);
  }
  setWorld(id){
    const preset=WORLD_PRESETS.find(p=>p.id===id)||WORLD_PRESETS[0];
    this.world=clone(preset);this.goal={...this.world.goal};this.reset();
  }
  reset(){
    const {x,y,theta}=this.world.start;
    this.state={x,y,theta,v:0,omega:0,left:0,right:0,t:0,distance:0,collisions:0,battery:100,reached:false,
      odomX:x,odomY:y,odomTheta:theta,leftTicks:0,rightTicks:0};
    const cols=Math.ceil(this.world.width/CELL),rows=Math.ceil(this.world.height/CELL);
    this.grid=this.config.mapMode==="probabilistic"?createOccupancy(cols,rows,CELL):{cols,rows,cell:CELL,values:new Int8Array(cols*rows).fill(-1)};
    this.trail=[{x,y}];this.path=[];this.lidar=[];
    this._waypoint=1;this._lastMode='auto';this._contact=false;
    this._lastScan=-Infinity;this._randomSeed=0x09a12026;this._leftEncoder=0;this._rightEncoder=0;
    this.plan();this._sense();
    this.status=this.path.length?'Ready':'No safe path';
  }
  setConfig(partial={}){
    const limits={maxSpeed:[0.1,3],maxOmega:[.3,6],sensorRange:[.8,12],sensorNoise:[0,.4]};
    for(const k in limits)if(Number.isFinite(Number(partial[k])))this.config[k]=clamp(Number(partial[k]),...limits[k]);
    if(partial.motorMode==="ideal"||partial.motorMode==="limited")this.config.motorMode=partial.motorMode;
    if((partial.mapMode==="instant"||partial.mapMode==="probabilistic")&&partial.mapMode!==this.config.mapMode){
      this.config.mapMode=partial.mapMode;
      const {cols,rows,cell}=this.grid;
      this.grid=partial.mapMode==="probabilistic"?createOccupancy(cols,rows,cell):{cols,rows,cell,values:new Int8Array(cols*rows).fill(-1)};
    }
    this._sense();
  }
  setGoal(x,y){
    if(!pointClear(this.world,x,y,PLAN_CLEARANCE)){this.status='Goal obstructed';return false;}
    const old=this.goal;this.goal={x,y};
    if(!this.plan()){this.goal=old;this.plan();this.status='Goal unreachable';return false;}
    this.state.reached=false;return true;
  }
  plan(){
    this.path=route(this.world,{x:this.state.x,y:this.state.y},this.goal);
    this._waypoint=1;
    this.state.reached=dist(this.state,this.goal)<=.12;
    this.status=this.state.reached?'Goal reached':this.path.length?'Path planned':'No safe path';
    return this.state.reached||this.path.length>1;
  }
  toggleObstacle(x,y){
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=this.world.width||y>=this.world.height)return false;
    const i=this.world.obstacles.findIndex(o=>x>=o.x&&x<=o.x+o.w&&y>=o.y&&y<=o.y+o.h);
    if(i>=0)this.world.obstacles.splice(i,1);
    else{
      const w=.8,h=.8;const o={x:clamp(Math.round(x/CELL)*CELL-w/2,0,this.world.width-w),y:clamp(Math.round(y/CELL)*CELL-h/2,0,this.world.height-h),w,h};
      if([this.state,this.goal,this.world.start].some(p=>circleHitsRect(p.x,p.y,PLAN_CLEARANCE,o))){this.status='Keep rover, start and goal clear';return false;}
      this.world.obstacles.push(o);
    }
    this.plan();this._sense();return true;
  }
  _rand(){
    this._randomSeed=(Math.imul(this._randomSeed,1664525)+1013904223)>>>0;return this._randomSeed/4294967296;
  }
  _sense(){
    const s=this.state,range=this.config.sensorRange,noise=this.config.sensorNoise,rays=72;
    const cell=this.grid.cell,mark=(x,y,value)=>{
      const col=Math.floor(x/cell),row=Math.floor(y/cell);
      if(col>=0&&row>=0&&col<this.grid.cols&&row<this.grid.rows)this.grid.values[row*this.grid.cols+col]=value;
    };
    const endpoints=[];
    this.lidar=[];
    for(let i=0;i<rays;i++){
      const angle=wrap(s.theta+(i/rays)*TAU);
      const ray=raycast(this.world,s.x,s.y,angle,range);
      const measured=clamp(ray.dist+(ray.hit?noise*(this._rand()+this._rand()+this._rand()-1.5):0),0,range);
      const dx=Math.cos(angle),dy=Math.sin(angle),endX=s.x+dx*measured,endY=s.y+dy*measured;
      this.lidar.push({angle,dist:measured,hit:ray.hit,endX,endY});
      if(this.config.mapMode==="probabilistic")continue;
      const stop=Math.max(0,measured-(ray.hit?cell*.55:0));
      for(let d=0;d<=stop;d+=cell*.45)mark(s.x+dx*d,s.y+dy*d,0);
      if(!ray.hit)mark(endX,endY,0);
      else endpoints.push({x:clamp(endX+dx*.06,0,this.world.width-1e-5),y:clamp(endY+dy*.06,0,this.world.height-1e-5)});
    }
    if(this.config.mapMode==="probabilistic")integrateScan(this.grid,s,this.lidar,this.world.width,this.world.height);
    else{for(const p of endpoints)mark(p.x,p.y,1);mark(s.x,s.y,0);}
    this._lastScan=s.t;
  }
  _automatic(){
    const s=this.state,c=this.config;
    if(dist(s,this.goal)<=.12){
      s.reached=true;this.status='Goal reached';return [0,0];
    }
    if(s.reached)s.reached=false;
    if(this.path.length<2){this.status='No safe path';return [0,0];}
    while(this._waypoint<this.path.length-1&&dist(s,this.path[this._waypoint])<.13)this._waypoint++;
    const target=this.path[Math.min(this._waypoint,this.path.length-1)];
    const d=dist(s,target),err=wrap(Math.atan2(target.y-s.y,target.x-s.x)-s.theta);
    // Rotate onto the planned segment before driving; slow near turns.
    const omega=clamp(5.0*err,-c.maxOmega,c.maxOmega);
    const aligned=Math.abs(err)<.35?Math.max(.12,Math.cos(err)*Math.pow(1-Math.abs(err)/.36,.5)):0;
    const v=c.maxSpeed*aligned*Math.min(1,Math.max(.10,d/.70));
    this.status='Navigating';return [v,omega];
  }
  step(dt,controls={mode:'auto'}){
    dt=clamp(Number(dt)||0,0,.5);const mode=controls.mode==='manual'?'manual':'auto',s=this.state;
    if(mode==='auto'&&this._lastMode==='manual')this.plan();
    this._lastMode=mode;
    if(!dt){this._sense();return this.state;}
    const count=Math.max(1,Math.ceil(dt/.04)),h=dt/count;
    for(let i=0;i<count;i++){
      let v,w;
      if(mode==='manual'){
        v=this.config.maxSpeed*clamp(Number(controls.throttle)||0,-1,1);
        w=this.config.maxOmega*clamp(Number(controls.steer)||0,-1,1);
        this.status='Manual control';
      }else [v,w]=this._automatic();
      if(s.battery<=0){v=w=0;this.status='Battery depleted';}
      else if(this.config.motorMode==="limited"&&!(mode==='auto'&&s.reached)){
        const driven=advanceWheels(s.left,s.right,v,w,h,{wheelbase:WHEELBASE});
        v=driven.v;w=driven.omega;
      }
      const th=wrap(s.theta+w*h);
      // Exact differential-drive arc integration (straight-line special case).
      let nx=s.x,ny=s.y;
      if(Math.abs(w)<1e-8){nx+=v*Math.cos(s.theta)*h;ny+=v*Math.sin(s.theta)*h;}
      else{nx+=v/w*(Math.sin(s.theta+w*h)-Math.sin(s.theta));ny+=v/w*(Math.cos(s.theta)-Math.cos(s.theta+w*h));}
      const contact=!pointClear(this.world,nx,ny,ROBOT_RADIUS);
      if(contact){
        if(!this._contact)s.collisions++;
        nx=s.x;ny=s.y;v=0;this.status='Obstacle contact';
      }
      this._contact=contact;
      const moved=Math.hypot(nx-s.x,ny-s.y);
      s.x=nx;s.y=ny;s.theta=th;s.v=v;s.omega=w; s.t+=h;s.distance+=moved;
      // Heading increases clockwise in screen coordinates (y downward).
      s.left=v+w*WHEELBASE/2;s.right=v-w*WHEELBASE/2;
      this._leftEncoder+=s.left*h/(TAU*WHEEL_RADIUS)*ENCODER_TICKS_PER_REV;
      this._rightEncoder+=s.right*h/(TAU*WHEEL_RADIUS)*ENCODER_TICKS_PER_REV;
      const leftTicks=Math.round(this._leftEncoder),rightTicks=Math.round(this._rightEncoder);
      const dl=(leftTicks-s.leftTicks)/ENCODER_TICKS_PER_REV*TAU*WHEEL_RADIUS;
      const dr=(rightTicks-s.rightTicks)/ENCODER_TICKS_PER_REV*TAU*WHEEL_RADIUS;
      const odomD=(dl+dr)/2,odomW=(dl-dr)/WHEELBASE;
      s.odomX+=odomD*Math.cos(s.odomTheta+odomW/2);s.odomY+=odomD*Math.sin(s.odomTheta+odomW/2);s.odomTheta=wrap(s.odomTheta+odomW);
      s.leftTicks=leftTicks;s.rightTicks=rightTicks;
      s.battery=clamp(s.battery-h*(.008+.035*Math.abs(v)+.008*Math.abs(w)),0,100);
      if(mode==='manual')s.reached=dist(s,this.goal)<=.12;
      if(dist(s,this.trail[this.trail.length-1])>=.075){
        this.trail.push({x:s.x,y:s.y});if(this.trail.length>6000)this.trail.splice(0,500);
      }
    }
    if(s.t-this._lastScan>=.095)this._sense();
    if(mode==='auto'&&dist(s,this.goal)<=.12){s.reached=true;s.v=0;s.omega=0;s.left=0;s.right=0;this.status='Goal reached';}
    return s;
  }
}

// Named utilities for reproducible independent testing and extensions.
export const geometry={pointClear,lineClear,raycast,route};
