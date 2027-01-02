// Run with node test-perception.mjs
import assert from 'node:assert/strict';
import {captureDepth} from './dist/perception.mjs';

const config = {part:'camera', offset:[0,0,0], forward:[1,0,0], up:[0,0,1],
  width:9, height:9, verticalFovDeg:90, maxRange:20};
const box = (id,position,dimensions=[1,1,1],yaw=0) => ({
  id,position,dimensions,mass:1,orientation:[0,0,Math.sin(yaw/2),Math.cos(yaw/2)]
});
const camera = box('camera',[0,0,5]);
function scene(...parts) {
  return {time:1.25,parts,bodies:parts.map(p => ({partIds:[p.id]}))};
}
const close = (actual,expected) => assert.ok(Number.isFinite(actual) &&
  Math.abs(actual-expected) <= 1e-10, actual+' differs from '+expected);
function pixel(frame,x,y,id,point) {
  const i = y*frame.width+x;
  assert.equal(frame.hitIds[i],id);
  if (id === null) {
    for (const a of [frame.depthM,frame.rangeM,frame.points]) assert.equal(a[i],null);
    return;
  }
  close(frame.depthM[i],point[2]);
  close(frame.rangeM[i],Math.hypot(...point));
  assert.equal(frame.points[i].length,3);
  point.forEach((n,j) => close(frame.points[i][j],n));
}

const wall = box('wall',[5,0,5],[1,12,12]);
const world = scene(camera,wall);
const before = structuredClone({world,config});
const frame = captureDepth(world,config);
assert.deepEqual(Object.keys(frame).sort(),
  'time width height fx fy cx cy depthM rangeM hitIds points'.split(' ').sort());
assert.deepEqual([frame.time,frame.width,frame.height],[1.25,9,9]);
for (const k of ['fx','fy','cx','cy']) close(frame[k],4.5);
for (const k of ['depthM','rangeM','points','hitIds']) assert.equal(frame[k].length,81);
for (let y=0;y<9;y++) for (let x=0;x<9;x++) pixel(frame,x,y,'wall',[x-4,y-4,4.5]);
assert.deepEqual(captureDepth(world,config),frame);
assert.deepEqual({world,config},before);
assert.deepEqual(JSON.parse(JSON.stringify(frame)),frame);
assert.deepEqual(captureDepth(world,{...config,forward:[Number.MIN_VALUE,0,0],
  up:[0,0,Number.MAX_VALUE]}),frame);

// The camera is inside the fixed pedestal. Only the separate fixed target is visible.
const fixed = scene(
  {...box('pedestal',[0,0,1],[1,1,2]),mass:0},
  {...box('target',[5,0,1],[1,3,2]),mass:0}
);
const fixedView = captureDepth(fixed,{...config,part:'pedestal'});
pixel(fixedView,4,4,'target',[0,0,4.5]);
pixel(fixedView,5,4,'target',[1,0,4.5]);
pixel(fixedView,6,4,null);

// With +X forward, image right is -Y. Each marker subtends less than one pixel.
const markers = scene(camera,box('left',[5,2,6]),box('right',[5,-2,4]));
const view = captureDepth(markers,config);
pixel(view,2,3,'left',[-2,-1,4.5]);
pixel(view,6,5,'right',[2,1,4.5]);
pixel(view,4,4,null);
const clipped = captureDepth(world,{...config,maxRange:4.5});
pixel(clipped,4,4,'wall',[0,0,4.5]);
pixel(clipped,5,4,null);

const floor = captureDepth(scene(camera),config);
pixel(floor,4,4,null);
pixel(floor,4,0,null);
pixel(floor,6,7,'@ground',[10/3,5,7.5]);
const tilted = captureDepth(scene(camera),{...config,forward:[0,0,-2],up:[1,0,3]});
pixel(tilted,4,4,'@ground',[0,0,5]);

const rotated = box('rotated',[5,0,5],[2,4,2],Math.PI/4);
const welded = scene(camera,wall,rotated,box('hood',[2,0,5]));
welded.bodies.pop();
welded.bodies[0].partIds.push('hood');
pixel(captureDepth(welded,config),4,4,'rotated',[0,0,5-Math.SQRT2]);
const inside = scene(camera,box('shell',[0,0,5],[4,2,2]));
pixel(captureDepth(inside,config),4,4,'shell',[0,0,2]);
const twin = {...wall,id:'a'};
for (const objs of [[wall,twin],[twin,wall]])
  pixel(captureDepth(scene(camera,...objs),config),4,4,'a',[0,0,4.5]);

// Local offset [2,1,1] rotates to [-1,2,1], placing the origin at [9,6,4].
const mounted = scene(box('camera',[10,4,3],[1,1,1],Math.PI/2),box('target',[9,11,4]));
pixel(captureDepth(mounted,{...config,offset:[2,1,1]}),4,4,'target',[0,0,4.5]);
const wide = captureDepth(world,{...config,width:96,height:72,verticalFovDeg:60});
close(wide.fx,36*Math.sqrt(3));
assert.equal(wide.points.length,6912);

for (const change of [{part:'missing'},{width:7},{width:97},{height:73},{height:8.5},
  {maxRange:0},{maxRange:101},{verticalFovDeg:9},{verticalFovDeg:121},{extra:true},
  {forward:[0,0,0]},{up:[-1,0,0]},{forward:[1,2,3],up:[3,6,9]},
  {up:[0,1]},{offset:[Infinity,0,0]}])
  assert.throws(() => captureDepth(world,{...config,...change}),RangeError);
for (const change of [{mass:-1},{mass:NaN},{mass:Infinity},
  {position:[NaN,0,0]},{dimensions:[1,-1,2]},
  {orientation:[0,0,0,0]},{orientation:[1,2,3]},{id:'@ground'}])
  assert.throws(() => captureDepth(scene(camera,{...wall,...change}),config),RangeError);
for (const bad of [null,scene(),scene(camera,camera),{...world,time:Infinity},
  {...world,bodies:[]},{...world,bodies:[{partIds:['camera','camera']}]},
  {...world,bodies:[{partIds:['camera','unknown']}]},
  scene(camera,...Array.from({length:256},(_,i) => ({...wall,id:String(i)})))])
  assert.throws(() => captureDepth(bad,config),RangeError);
console.log('Perception analytic tests passed');
