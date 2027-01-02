import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as renderer from './dist/workbench-render.mjs';
const {world, screen, zoom, position, rotate, portPoint, addPart, connect,
  readAssembly, drawing, card, powerTest} = renderer;

const view = {x:.2,y:-.3,k:1000,w:800,h:400};
const rect = {left:100,top:30,width:400,height:200};
const point = world(view,rect,350,80);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-9);
near(point.x,.3);
near(point.y,-.2);
const [x,y] = screen(zoom(view,2,point),point.x,point.y);
near(x,500);
near(y,100);
assert.equal(zoom(view,1e9).k,8000);
assert.equal(zoom(view,0).k,40);
assert.deepEqual(position({x:100,y:-50},false),{x:10,y:-10});
assert.throws(() => position({x:Infinity,y:0},true));
near(rotate(Math.PI),-Math.PI/2);
near(rotate(rotate(rotate(rotate(.3)))),.3);

const empty = {schema:'aura-workbench-v1',parts:[],connections:[]};
const model = {
  deserializeAssembly:JSON.parse,
  serializeAssembly:data => JSON.stringify(data,null,2)+'\n',
  validateAssembly(data) {
    if (data.schema !== empty.schema || !Array.isArray(data.connections) ||
        !data.parts.every(p => p.type === 'board' && Math.abs(p.x)<=10)) throw Error('Invalid assembly');
    return structuredClone(data);
  },
  canConnect(data,a,b) {
    return a.part !== b.part && a.port === 'out' && b.port === 'in'
      ? {ok:true} : {ok:false,reason:'Incompatible ports'};
  }
};
const first = addPart(model,empty,'board',{x:.024,y:-.036},true);
assert.deepEqual(first.parts,[{id:'p1',type:'board',x:.02,y:-.04,angle:0}]);
assert.equal(empty.parts.length,0);
const second = addPart(model,first,'board',point,false);
const a = {part:'p1',port:'out'}, b = {part:'p2',port:'in'};
const linked = connect(model,second,a,b);
assert.deepEqual(linked.connections,[{id:'c1',a,b}]);
assert.throws(() => connect(model,second,b,a),/Incompatible/);
assert.equal(second.connections.length,0);
assert.deepEqual(readAssembly(model,JSON.stringify(linked)),linked);
for (const bad of ['{','{}',JSON.stringify({...first,parts:[{type:'board',x:11}]})])
  assert.throws(() => readAssembly(model,bad));

const type = {name:'Board <unsafe>',id:'board',mass:.02,dimensions:[.05,.03,.01],
  category:'Boards',ports:['out','in'].map((id,i) => ({
    id,name:id,direction:id,kind:'signal',protocol:'UART',p:[i?.02:-.02,0]
  }))};
const rotated = portPoint(view,{...view,angle:Math.PI/2},type.ports[1]);
near(rotated[0],400);
near(rotated[1],180);
const markup = drawing(view,linked,new Map([['board',type]]),'p1',a,[0,0]);
for (const fragment of ['data-port="out"','<line','&lt;unsafe&gt;','UART','class="selected"'])
  assert.ok(markup.includes(fragment));
assert.doesNotMatch(markup,/NaN|Infinity|<unsafe>/);
assert.match(card(type,false),/draggable="true"/);
assert.match(card(type,false),/<button[^>]*data-type="board"[^>]*>[\s\S]*<svg/);
assert.match(powerTest({battery:'p1',driver:'p2',motor:'p3',stallCurrent:2,busVoltage:4,
  config:{cells:1,capacityAh:2}}),/power.html\?cells=1&amp;capacityAh=2/);
const read = name => readFileSync(new URL('./dist/'+name,import.meta.url),'utf8');
const html = read('workbench.html'), app = read('workbench-app.mjs');
for (const [,id] of app.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes('id="'+id+'"'),id);
assert.match(html,/<svg id="board" tabindex="0"/);
const css = read('workbench.css');
assert.match(css,/#stage\s*\{[^}]*overflow:hidden/);
assert.match(css,/#library svg\s*\{width:88px/);
assert.doesNotMatch(css,/\.art\b/);
const compact = css.slice(css.indexOf('@media(max-width:800px)'));
assert.match(compact,/#catalog \{order:1;[^}]*21dvh/);
assert.match(compact,/#library \{display:flex;overflow-x:auto/);
assert.match(compact,/#library svg \{width:72px/);
assert.match(html,/id="inspect" aria-controls="panel"/);
assert.match(app,/board\.ondrop/);
assert.doesNotMatch(html,/https?:\/\//);
assert.match(html,/<button id="articulation"[^>]*>Open Articulation Workspace<\/button>/);
assert.ok(html.includes('<a href="./articulation.html">'));
assert.doesNotMatch(app,/\blocalStorage\b/);

// Run the app handlers with local dependencies and a minimal DOM.
const elements = Object.fromEntries([...html.matchAll(/ id="(\w+)"([^>]*)>/g)].map(([,id,attrs]) => [id,{
  value:'', children:[], hidden:attrs.includes('hidden'),
  setAttribute(name,value){ this[name] = String(value); }, focus(){ document.activeElement = this; }
}]));
let download;
const document = {getElementById:id => elements[id], addEventListener(){},
  createElement:() => ({click(){ download = this; }})};
const {board,detail,selection,links} = elements;
let captured, resize;
Object.assign(board,{
  clientWidth:800, clientHeight:400, getBoundingClientRect:() => rect,
  setPointerCapture(id){ captured = id; },
  hasPointerCapture(id){ return captured === id; },
  releasePointerCapture(id){ assert.equal(captured,id); captured = null; },
  closest:() => null
});
class ResizeObserver {
  constructor(callback) { this.observe = resize = callback; }
}
Object.defineProperty(detail,'innerHTML',{set(markup) {
  if (this.children.includes(document.activeElement)) document.activeElement = null;
  this.children = [...markup.matchAll(/data-port="(\w+)"/g)].map(([,port]) => ({
    dataset:{port}, focus(){ document.activeElement = this; }
  }));
}});
const events = [];
let failStorage = false, failNavigation = false, currentAssembly, lastView;
const sessionStorage = {
  setItem(key,value) {
    events.push(['set',key,value]);
    if (failStorage) throw Error('Storage blocked');
  },
  removeItem(key) { events.push(['remove',key]); }
};
const location = {
  assign(url) {
    events.push(['assign',url]);
    if (failNavigation) throw Error('Navigation blocked');
  }
};
const handlers = app.slice(app.indexOf('const $'),app.indexOf('Promise.all(['));
runInNewContext(handlers+'\nstart(model,renderer);',{
  document, ResizeObserver, sessionStorage, location,
  matchMedia:() => ({matches:false}), confirm:() => true, Blob,
  URL:{createObjectURL:blob => blob,revokeObjectURL(){}},setTimeout:fn => fn(),
  renderer:{...renderer, drawing(v,...args) { lastView = {...v}; return drawing(v,...args); }},
  model:{...model,CATALOG:[type],EMPTY_ASSEMBLY:empty,
    analyzeAssembly(data) {
      currentAssembly = structuredClone(data);
      return {totalMass:0,warnings:[],powerChains:[]};
    }}
});

const key = 'aura:articulation:transfer:v1';
const navigate = ['assign','./articulation.html'];
assert.deepEqual(events,[]);
elements.articulation.onclick();
assert.deepEqual(events.splice(0),[['set',key,model.serializeAssembly(empty)],navigate]);

function checkOrigin(x,y) {
  const [,ox,oy] = board.innerHTML.match(/<pattern [^>]* x="([^"]+)" y="([^"]+)"/);
  near(+ox,x);
  near(+oy,y);
}
const down = {pointerId:1,isPrimary:true,button:0,target:board,clientX:300,clientY:130};
board.onpointerdown(down);
for (const [dx,dy] of [[20,-10],[50,-25]]) {
  board.onpointermove({pointerId:1,clientX:300+dx,clientY:130+dy});
  checkOrigin(400+2*dx,200+2*dy);
}
assert.equal(captured,1);
board.clientWidth = 1000;
board.clientHeight = 500;
resize();
assert.equal(captured,null);
checkOrigin(600,200);
board.onpointermove({pointerId:1,clientX:380,clientY:100});
checkOrigin(600,200);
board.onpointerdown({...down,pointerId:2});
board.onpointermove({pointerId:2,clientX:320,clientY:140});
checkOrigin(650,225);
board.onpointerup({pointerId:2});

const dataTransfer = new Map();
dataTransfer.setData = dataTransfer.set;
dataTransfer.getData = dataTransfer.get;
const tile = {closest:() => ({dataset:{type:type.id}})};
elements.library.ondragstart({target:tile,dataTransfer});
for (const clientX of [350,250])
  board.ondrop({clientX,clientY:105,dataTransfer,preventDefault(){}});
assert.equal(selection.value,'p2');
elements.inspect.onclick();
assert.equal(elements.panel.hidden,false);
const source = detail.children.find(button => button.dataset.port === 'out');
source.focus();
detail.onclick({target:source,detail:0});
assert.match(elements.hint.textContent,/p2.out/);
assert.ok(!detail.children.includes(source));
assert.equal(document.activeElement,selection);
selection.value = 'p1';
selection.onchange({target:selection});
const destination = detail.children.find(button => button.dataset.port === 'in');
destination.focus();
detail.onclick({target:destination,detail:0});
assert.match(links.innerHTML,/p2\.out → p1\.in/);
assert.ok(!detail.children.includes(destination));
assert.equal(document.activeElement,selection);

assert.equal(currentAssembly.parts.length,2);
assert.deepEqual(currentAssembly.connections,[{id:'c1',
  a:{part:'p2',port:'out'},b:{part:'p1',port:'in'}}]);
const write = ['set',key,model.serializeAssembly(currentAssembly)];
const fallback = /Save JSON.*open Articulation Workspace manually/i;
assert.deepEqual(events,[]);
failStorage = true;
elements.articulation.onclick();
assert.deepEqual(events.splice(0),[write]);
assert.match(elements.status.textContent,fallback);

failStorage = false;
failNavigation = true;
elements.status.textContent = '';
elements.articulation.onclick();
assert.deepEqual(events.splice(0),[write,navigate,['remove',key]]);
assert.match(elements.status.textContent,fallback);

failNavigation = false;
elements.articulation.onclick();
assert.deepEqual(events,[write,navigate]);

elements.move.onclick();
const oldX = currentAssembly.parts[0].x;
elements.nudge.onclick({target:{dataset:{key:'ArrowRight'}}});
near(currentAssembly.parts[0].x,oldX+.001);
elements.rotate.onclick();
near(currentAssembly.parts[0].angle,Math.PI/2);
const saved = currentAssembly;
elements.save.onclick();
assert.equal(download.download,'assembly.json');
elements.clear.onclick();
assert.deepEqual(currentAssembly,empty);
await elements.file.onchange({target:{files:[download.href]}});
assert.deepEqual(currentAssembly,saved);
const originalScale = lastView.k;
board.clientWidth = 320;
resize();
assert.ok(lastView.k < originalScale);
for (const p of saved.parts) {
  const [cx,cy] = screen(lastView,p.x,p.y);
  const [w,h] = p.angle ? [.03,.05] : [.05,.03];
  assert.ok(Math.abs(cx-lastView.w/2)+w*lastView.k/2 < lastView.w/2);
  assert.ok(Math.abs(cy-lastView.h/2)+h*lastView.k/2 < lastView.h/2);
}
const beforeZoom = lastView;
elements.minus.onclick();
assert.ok(lastView.k < beforeZoom.k);
elements.home.onclick();
assert.deepEqual(lastView,beforeZoom);
elements.parts.onclick();
assert.equal(elements.catalog.hidden,true);
elements.parts.onclick();
elements.search.value = 'missing';
elements.search.oninput();
assert.equal(elements.library.innerHTML,'No matching parts');
elements.search.value = '';
elements.search.oninput();
elements.library.onclick({target:tile});
assert.equal(board['data-mode'],'place');
assert.equal(document.activeElement,board);
board.onpointerdown(down);
assert.equal(currentAssembly.parts.length,3);
near(currentAssembly.parts[2].x,lastView.x);
board.onkeydown({key:'Delete'});
assert.deepEqual(currentAssembly,saved);
console.log('Workbench UI tests passed');
