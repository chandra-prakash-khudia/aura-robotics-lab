import assert from 'node:assert/strict';
import {CATALOG} from './dist/assembly.mjs';
import {card, drawing, silhouette, metadata, esc} from './dist/workbench-render.mjs';

// Independent millimetre envelopes from the workbench catalog.
const sizes = {
  arduino:[53,69], esp32:[28,52], rp2040:[21,51], stm32:[23,54], sbc:[56,85],
  rgb:[32,32], depth:[90,25], imu:[16,21], lidar:[76,76], range:[13,18], gps:[36,36],
  'dc-motor':[28,53], bldc:[29,33], stepper:[42,48], servo:[12,23], driver:[32,44],
  esc:[25,55], 'step-drive':[16,21], 'pack-1s':[28,48], 'pack-2s':[35,105],
  'pack-3s':[36,135], regulator:[22,43], led:[8,12], resistor:[3,16], breadboard:[55,166],
  wheel:[65,26], chassis:[180,260], 'short-link':[20,100], 'long-link':[24,210],
  joint:[38,45], gripper:[89,110], bracket:[25,32], clamp:[41,36]
};
const types = new Map(CATALOG.map(t=>[t.id,t]));
assert.equal(types.size,CATALOG.length);
assert.deepEqual([...types.keys()].sort(),Object.keys(sizes).sort());
const geometry = new Set();
const view = {x:0,y:0,w:618,h:400,k:1000};
const near = (a,b)=>assert.ok(Math.abs(a-b)<1e-8);
for (const type of CATALOG) {
  const [w,h] = sizes[type.id];
  assert.deepEqual(type.dimensions.slice(0,2),[w/1000,h/1000],type.id);
  const art = silhouette(type), button = card(type,true);
  assert.ok(button.includes(art));
  assert.match(button,/draggable="true".*aria-pressed="true"/);
  assert.doesNotMatch(art,/NaN|Infinity|data-port|data-part|href|<pattern|<filter|<text/);
  // Compare the physical primitives alone, excluding color and normalization.
  const shapes = art.match(/<(?:rect|circle|path) [^>]+>/g).slice(0,-1);
  assert.ok(shapes.length>=5 && shapes.length<100,type.id);
  // Local primitive bounds before rotations about the component centre.
  for (const shape of shapes) {
    if (shape.startsWith('<path')) continue;
    const attrs = Object.fromEntries([...shape.matchAll(/(\w+)="([^"]+)"/g)].map(([,k,v])=>[k,+v]));
    const {x,y,width,height,cx,cy,r} = attrs;
    const bounds = r ? [cx-r,cy-r,cx+r,cy+r] : [x,y,x+width,y+height];
    const [left,top,right,bottom] = bounds;
    assert.ok(left>=0 && top>=0 && right<=w+1e-8 && bottom<=h+1e-8,type.id+' '+shape);
  }
  geometry.add(shapes.join('').replace(/#[\da-f]+/gi,''));
  const [, ,vw,vh] = button.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const scales = svg=>[...svg.matchAll(/scale\(([^)]+)\)/g)].map(m=>m[1].split(' ').map(Number));
  const [outer,inner] = scales(button);
  near(outer[0]*100,w);
  near(outer[1]*100,h);
  near(vw-w,vh-h);
  near(outer[0]*inner[0],1);
  near(outer[1]*inner[1],1);
  const part = {id:'p1',type:type.id,x:0,y:0,angle:Math.PI/2};
  for (const k of [40,1000,8000]) {
    const svg = drawing({...view,k},{parts:[part],connections:[]},types,'p1');
    assert.ok(svg.includes(art));
    assert.match(svg,/class="selected".*translate\(309 200\)/);
    assert.match(svg,/rotate\(-90\)/);
    const [scale] = scales(svg);
    near(scale[0]*100,w*k/1000);
    near(scale[1]*100,h*k/1000);
    const ports = [...svg.matchAll(/<circle data-part="p1" data-port="([^"]+)" class="([^"]+)" cx="([^"]+)" cy="([^"]+)"[^>]*><title>(.*?)<\/title>/g)];
    assert.equal(ports.length,type.ports.length);
    type.ports.forEach((p,i)=>{
      const [,id,kind,x,y,title] = ports[i];
      assert.deepEqual([id,kind,title],[p.id,p.kind,esc(metadata(p))]);
      near(+x,309-p.p[1]*k);
      near(+y,200-p.p[0]*k);
    });
  }
}
assert.equal(geometry.size,CATALOG.length);
const attack = '"><script>&';
const unsafe = {id:attack,name:attack,category:attack,mass:.1,dimensions:[.03,.02],
  ports:[{id:attack,name:attack,kind:'power',direction:'in',protocol:'DC',voltage:[3,5],p:[-.01,0]}]};
const parts = [attack,'p2'].map((id,i)=>({id,type:attack,x:i*.1,y:0,angle:0}));
const [a,b] = parts.map(({id})=>({part:id,port:attack}));
const svg = drawing(view,{parts,connections:[{a,b}]},new Map([[attack,unsafe]]),attack,a);
assert.match(svg,/<line class="power" x1="299" y1="200" x2="399" y2="200"/);
assert.match(svg,/r="8" stroke="white"/);
for (const markup of [svg,card(unsafe,attack)]) {
  assert.doesNotMatch(markup,/<script|NaN|Infinity/);
  assert.match(markup,/&quot;&gt;&lt;script&gt;&amp;/);
}
console.log('Workbench visuals passed for',CATALOG.length,'catalog entries');
