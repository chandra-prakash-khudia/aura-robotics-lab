// World coordinates are metres, with +Y up. The SVG uses CSS pixels.
export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
export const screen = (v, x, y) => [v.w/2 + (x-v.x)*v.k, v.h/2 - (y-v.y)*v.k];
export function world(v, rect, clientX, clientY) {
  return {
    x: v.x + ((clientX-rect.left)*v.w/rect.width-v.w/2)/v.k,
    y: v.y - ((clientY-rect.top)*v.h/rect.height-v.h/2)/v.k
  };
}
export function zoom(v, factor, anchor = v) {
  const k = clamp(v.k*factor, 40, 8000);
  const center = axis => clamp(anchor[axis]+(v[axis]-anchor[axis])*v.k/k, -10, 10);
  return {...v, k, x:center('x'), y:center('y')};
}
export function position(point, snap) {
  function coord(n) {
    if (!Number.isFinite(n)) throw Error('Invalid position');
    return clamp(snap ? Math.round(n*100)/100 : n, -10, 10);
  }
  return {x:coord(point.x), y:coord(point.y)};
}
export function rotate(angle) {
  const a = angle + Math.PI/2;
  return a > Math.PI ? a-2*Math.PI : a;
}
function nextId(items, prefix) {
  const ids = new Set(items.map(item => item.id));
  let i = 1;
  while (ids.has(prefix+i)) i++;
  return prefix+i;
}
export function addPart(model, assembly, type, point, snap) {
  const part = {id:nextId(assembly.parts,'p'), type, ...position(point,snap), angle:0};
  return model.validateAssembly({...assembly, parts:[...assembly.parts,part]});
}
export function connect(model, assembly, a, b) {
  const result = model.canConnect(assembly,a,b);
  if (!result.ok) throw Error(result.reason);
  const link = {id:nextId(assembly.connections,'c'),a,b};
  return model.validateAssembly({...assembly,connections:[...assembly.connections,link]});
}
export function readAssembly(model, text) {
  return model.validateAssembly(model.deserializeAssembly(text));
}
export const esc = value => String(value).replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// Local coordinates in mm from the upper left. Contacts and traces are
// illustrative only. Interactive logical ports are drawn in screen space.
const ink='#101721', rubber='#303943', steel='#8295a5', silver='#c7d5db',
  white='#f6fcf6', gold='#efbc57', red='#ed4739', blue='#127caf';
const repeat = (n, fn) => Array.from({length:n}, (_,i)=>fn(i)).join('');
const pair = fn => fn(0)+fn(1);
const box = (x,y,w,h,color,r=0) =>
  '<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+color+'"/>';
const disc = (x,y,r,color) =>
  '<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+color+'"/>';
const line = (d,color,width,dash='') =>
  '<path d="'+d+'" fill="none" stroke="'+color+'" stroke-width="'+width+'"'+
  (dash?' stroke-dasharray="'+dash+'"':'')+'/>';
const vertical = (x,y,h,color,width,dash) => line('M'+x+' '+y+'v'+h,color,width,dash);
const hole = (x,y,r) => disc(x,y,r,silver)+disc(x,y,r*.69,ink);
const screw = (x,y,r) => disc(x,y,r,steel)+disc(x,y,r*.84,silver)+
  line('M'+(x-r*.55)+' '+(y+r*.55)+'l'+r*1.1+' '+(-r*1.1),rubber,r*.32);
const plate = (x,y,w,h,color,r=1) => box(x,y,w,h,ink,r)+
  box(x,y,w,h-Math.min(1,h*.05),color,r)+box(x+w*.1,y,w*.8,Math.min(1,h*.045),'#ffffff66');
const shaft = (x,y,r) => hole(x,y,r)+disc(x,y,r*.5,steel)+disc(x-r*.09,y-r*.1,r*.36,white);
const lens = (x,y,r) => disc(x,y,r,steel)+disc(x,y,r*.92,ink)+
  disc(x,y,r*.74,rubber)+disc(x,y,r*.61,'#287594')+disc(x,y,r*.51,'#162c55')+
  disc(x,y,r*.32,'#080e20')+disc(x-r*.24,y-r*.28,r*.16,'#befcff')+
  disc(x+r*.29,y+r*.31,r*.09,'#7989ed');

function chip(x,y,w,h) {
  return pair(i=>vertical(x+i*w,y+h*.08,h*.84,silver,w*.36,'0.65 0.55'))+
    plate(x,y,w,h,rubber,.4)+disc(x+w*.2,y+w*.2,w*.07,silver);
}
function usb(x,w,h) {
  return plate(x,0,w,h,silver,.7)+box(x+.3,.2,w-.6,h*.23,ink)+
    box(x+w*.16,h*.15,w*.68,h*.07,white)+
    pair(i=>box(x+w*(.19+i*.5),h*.46,w*.12,h*.24,steel));
}
function headers(w,y,h) {
  return pair(i=>{
    const x=i?w-1.6:1.6;
    return vertical(x,y,h,ink,2.8)+vertical(x,y+.4,h-.8,gold,1.7,'1.7 .84')+
      vertical(x,y+.75,h-1.5,rubber,1,'1 1.54');
  });
}
function hardware(id,w,h) {
  const x=w/2, y=h/2;
  const pcb = color => box(0,0,w,h,color,Math.min(2,w*.08))+
    line('M3 3H'+(w-3)+'V'+(h-3)+'H3Z','#ffffff88',.3)+
    repeat(3,i=>line('M3 '+(y+i)+'h'+(x*.4)+'l'+x*.45+' '+(-x*.45)+'v'+(-y*.35),'#ffffff38',.36))+
    pair(i=>box(x-2+i*2.3,h*.84,1.6,1, i?gold:white));
  const corners = (d,r) => pair(i=>pair(j=>hole(i?w-d:d,j?h-d:d,r)));
  const fins = (a,b,width,height,n) => plate(a,b,width,height,rubber)+
    repeat(n,i=>box(a+(i+.2)*width/n,b,width*.5/n,height*.93,steel));
  switch(id) {
    case 'arduino':
      return pcb('#008792')+corners(4,2)+headers(w,15,21)+headers(w,38,24)+
        usb(9,13,16)+plate(34,0,11,15,ink)+box(35,2,9,4,rubber)+
        chip(33,24,8,36)+chip(11,23,8,9)+plate(11,39,5,12,silver,2)+
        pair(i=>shaft(23+i*6,17,2.8))+plate(6,56,6,6,silver)+disc(9,59,2,red)+
        line('M22 32h6v21h-6Z',white,.6);
    case 'esp32':
      return pcb('#253444')+headers(w,4,46)+box(5,0,18,10,'#174437')+
        line('M6 9V2h3v5h3V2h3v5h3V2h4',gold,.9)+plate(5,10,18,20,silver)+
        box(6,11,2,17,white)+chip(11,33,6,6)+pair(i=>screw(6+i*16,43,2))+
        '<g transform="rotate(180 14 26)">'+usb(10,8,7)+'</g>';
    case 'rp2040':
      return pcb('#218954')+headers(w,1,49)+usb(6.5,8,6)+plate(8,9,5,4,white)+
        disc(x,11,1.4,silver)+chip(6.5,20,8,8)+chip(8,34,5,6)+
        plate(5,15,3,4,silver)+line('M7 46h8',gold,2,'1.6 1');
    case 'stm32':
      return pcb('#1551ab')+headers(w,2,50)+usb(7,9,7)+
        pair(i=>plate(5+i*7,10,6,4,'#ffda39'))+
        '<g transform="rotate(45 11.5 26)">'+chip(6,20.5,11,11)+'</g>'+
        plate(5,37,5,10,silver,2)+disc(15,41,3,ink)+disc(15,41,2,red)+
        line('M6 51h11',gold,4,'1.4 1.14');
    case 'sbc':
      return pcb('#367f41')+corners(4,2.4)+headers(7,11,51)+chip(16,31,17,17)+
        plate(17,32,15,15,silver)+chip(36,34,11,14)+plate(12,8,16,16,steel)+
        pair(i=>plate(50,10+i*18,6,12,silver)+plate(21+i*17,67,15,18,silver)+
          box(22+i*17,79,13,5,blue))+plate(2,63,17,22,steel)+box(4,76,13,8,ink)+
        plate(13,55,24,4,white);
    case 'rgb':
      return pcb('#207757')+corners(3,1.9)+plate(6,5,20,20,rubber)+lens(x,15,9.7)+
        box(6,27,20,4,white)+line('M7 29h18',gold,2,'.6 .4');
    case 'depth':
      return plate(0,0,w,h,steel,9)+box(1,1,88,22,ink,8)+
        pair(i=>lens(13+i*64,12,9)+screw(27+i*36,12,1.6))+
        lens(40,12,5)+disc(52,12,3,'#952d56')+disc(51,11,1,red);
    case 'imu':
      return pcb(blue)+vertical(1.6,1,19,gold,2,'1.7 .84')+chip(5,7,7,7)+
        line('M5 6V2m-1 1 1-1 1 1M5 6h6l-1-1m1 1-1 1',white,.5)+hole(13,18,1.8);
    case 'range':
      return pcb('#743b91')+pair(i=>hole(2+i*9,2,1.4))+plate(1,6,11,7,ink)+
        lens(4,9,2.2)+box(8,8,2,2,'#ff6279')+line('M1 16h11',gold,2,'1.7 .84');
    case 'gps':
      return pcb('#18487b')+corners(2,1.4)+plate(4,4,28,28,'#eed39f',3)+
        box(7,7,22,21,'#c39269',3)+disc(20,18,2.4,gold)+disc(20,18,1,silver);
    case 'lidar':
      return plate(0,0,w,h,rubber,12)+corners(8,4)+disc(x,y,37,ink)+disc(x,y,33,red)+
        disc(x,y,29,rubber)+disc(x,y,24,ink)+disc(x,y,20,'#40505e')+
        box(20,13,36,11,ink,5)+box(24,15,28,4,'#981c37',2)+box(26,15,15,1,white)+
        pair(i=>screw(22+i*32,54,2.5));
    case 'dc-motor':
      return box(12,0,4,14,steel)+box(13,0,1,12,white)+plate(9,10,10,6,gold)+
        pair(i=>box(5+i*16,47,2,6,gold))+plate(1,40,26,10,rubber,3)+
        plate(0,14,28,32,silver,4)+box(4,15,4,28,white,2)+box(21,15,5,28,steel,2)+
        pair(i=>line('M4 '+(21+i*16)+'h20',rubber,3,'4 4'));
    case 'bldc':
      return line('M10 28v5M14 28v5M18 28v5',gold,2.5)+disc(x,14.5,x,ink)+
        disc(x,14.5,13,'#cb3926')+disc(x,14.5,11,ink)+
        repeat(8,i=>'<g transform="rotate('+i*45+' 14.5 14.5)">'+
          box(12,4,5,7,'#cf662c',2)+vertical(14,5,5,gold,1)+
          vertical(18,4,8,rubber,2)+'</g>')+shaft(x,14.5,6);
    case 'stepper':
      return plate(12,39,18,9,white)+line('M14 46h15',ink,4,'2 2')+
        plate(0,0,42,43,steel,5)+box(2,2,38,38,rubber,4)+
        pair(i=>pair(j=>screw(5+i*32,5+j*32,3)))+disc(x,21,15,silver)+
        disc(x,21,12,steel)+shaft(x,21,7);
    case 'servo':
      return box(1,0,10,23,blue,1)+pair(i=>hole(6,1.5+i*20,1.3))+
        plate(0,3,12,17,'#2142b2')+disc(6,8,5,blue)+
        box(4,6,4,13,white,2)+disc(6,8,3.3,white)+screw(6,8,1.7)+
        vertical(6,12,6,rubber,1.2,'1 1');
    case 'driver':
      return pcb('#bc3831')+corners(3,1.8)+fins(3,12,19,17,6)+chip(24,15,5,10)+
        pair(i=>plate(6,1+i*33,20,9,blue)+pair(j=>screw(11+j*10,5+i*33,3.4)));
    case 'esc':
      return pcb(rubber)+line('M3 4h20',gold,7,'5 3')+
        repeat(3,i=>pair(j=>chip(4+j*10,10+i*9,7,7)))+
        plate(1,38,23,11,ink)+pair(i=>disc(7+i*11,43,4,silver)+
          line('M5 43h4m-2-2v4',steel,.6))+line('M4 52h17',gold,5,'6 5');
    case 'step-drive':
      return pcb('#943460')+headers(w,1,19)+fins(4,2,8,10,4)+disc(x,16,3,white)+screw(x,16,2);
    case 'regulator':
      return pcb('#175eb1')+corners(2,1.4)+pair(i=>shaft(7,7+i*29,4.8))+
        chip(14,5,5,9)+disc(10,22,8,ink)+disc(10,22,6,'#c87939')+hole(10,22,4)+
        plate(14,30,6,10,blue)+screw(17,34,2.4);
    case 'pack-1s':
    case 'pack-2s':
    case 'pack-3s': {
      const n=Number(id[5]), pitch=(w-2)/n;
      return pair(i=>vertical(x-4+i*8,4,17,i?red:ink,3))+
        plate(x-7,0,14,7,gold)+pair(i=>hole(x-3+i*6,3,2))+
        plate(0,15,w,h-15,rubber,3)+repeat(n,i=>
          plate(1+i*pitch,18,pitch-.5,h-21,[silver,blue,'#ec6538'][n-1],2)+
          box(3+i*pitch,20,pitch*.16,h-26,'#ffffff70',1))+
        box(0,h*.5,w,h*.26,ink)+line('M5 '+h*.62+'h6M'+(w-11)+' '+h*.62+'h6m-3-3v6',white,1.5);
    }
    case 'resistor':
      return vertical(1.5,0,16,steel,.55)+vertical(1.4,0,16,white,.18)+
        box(.2,4,2.6,8,'#d29d69',1)+pair(i=>box(0,4+i*5,3,3,'#ebc58a',.9))+
        ['#eb7016','#eb7016','#74412a',gold].map((c,i)=>
          box(.1,[5,6.3,7.6,10.5][i],2.8,.78,c)).join('')+
        box(.55,4.4,.46,7.2,'#ffffff55',.2);
    case 'led':
      return pair(i=>vertical(2.6+i*2.8,3,9,silver,.72))+
        line('M2.6 4h1l.6 1h1.2',silver,1)+disc(4,4,4,'#ad1326ab')+
        disc(4,3.7,3.5,'#ff28349e')+disc(3.9,4,1,'#ff8664aa')+
        line('M1.5 4Q1.5 1.6 4 1.3','#ffffffce',.65);
    case 'breadboard':
      return box(0,0,w,h,'#e8e7dd',3)+vertical(x,2,161,'#b2b6b4',5)+
        vertical(x-2,2,161,steel,.8)+pair(i=>
          vertical(9+i*37,2,161,silver,1)+vertical(1.5+i*44,4,156,red,.7)+
          vertical(9.5+i*44,4,156,blue,.7)+repeat(7,j=>{
            const a=(j<2?4+j*2.54:13+(j-2)*2.54);
            return vertical(i?w-a:a,4,157,'#a6aaa8',1.95,'1.95 .59')+
              vertical(i?w-a:a,4.3,156.7,rubber,1.22,'1.22 1.32');
          }));
    case 'wheel':
      return plate(0,0,w,h,ink,6)+pair(i=>line('M5 '+(6+i*14)+'h55','#55616a',8,'5 2')+
        line('M5 '+(3+i*14)+'h55',steel,1,'5 2'))+line('M2 13h61',rubber,3,'9 2');
    case 'chassis':
      return plate(0,0,w,h,steel,22)+corners(18,9)+pair(i=>
        vertical(18+i*144,38,177,ink,10,'22 9')+
        vertical(43+i*94,20,219,silver,9,'6 9'))+
        repeat(3,i=>box(58,28+i*73,64,56,rubber,10)+box(58,31+i*73,64,52,ink,9));
    case 'short-link':
    case 'long-link':
      return plate(0,0,w,h,id==='short-link'?gold:steel,x)+
        box(3,w,w-6,h-2*w,rubber,5)+vertical(x,w+4,h-2*w-8,silver,w*.32,'18 8')+
        pair(i=>hole(x,i?h-x:x,x*.75));
    case 'joint':
      return plate(5,0,28,45,steel,5)+disc(x,y,19,rubber)+disc(x,y,16,gold)+
        pair(i=>pair(j=>screw(10+i*18,13.5+j*18,2.4)))+shaft(x,y,10);
    case 'gripper':
      return plate(23,70,43,40,rubber,6)+shaft(x,90,13)+plate(0,54,89,23,steel)+
        line('M3 64h83',ink,6)+pair(i=>plate(4+i*65,0,16,72,silver,3)+
          vertical(22+i*45,2,32,rubber,6,'4 1')+screw(12+i*65,63,5));
    case 'bracket':
      return plate(0,0,w,h,silver,2)+box(0,23,25,8,steel)+line('M0 23h25',white,1)+
        pair(i=>box(4+i*12,4,5,14,ink,2.5)+hole(6+i*13,27,2.4));
    case 'clamp':
      return plate(0,24,41,12,steel,2)+hole(x,16,16)+disc(x,16,12,ink)+
        vertical(x,27,9,ink,2)+pair(i=>screw(5+i*31,30,3.5));
    default:
      return plate(0,0,w,h,steel);
  }
}

function size(type) {
  const [w,h] = type.dimensions ?? [.1,.1];
  return [w,h].map(n=>Number.isFinite(n) && n>0 ? n*1000 : 100);
}

// Preserve the centred 100 × 100 silhouette API. Both callers undo this
// normalization with the physical aspect ratio before display.
export function silhouette(type) {
  const [w,h] = size(type);
  return `<g class="art">
    <g stroke="none" pointer-events="none" transform="translate(-50 -50) scale(${100/w} ${100/h})">${hardware(type.id,w,h)}</g>
    <rect x="-50" y="-50" width="100" height="100" fill="transparent" pointer-events="all" vector-effect="non-scaling-stroke"/></g>`;
}
export function card(type, active) {
  const [w,h] = size(type);
  const pad = Math.max(w,h)*.025;
  return `<button draggable="true" data-type="${esc(type.id)}" aria-pressed="${!!active}">
    <svg viewBox="${-w/2-pad} ${-h/2-pad} ${w+2*pad} ${h+2*pad}" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><g transform="scale(${w/100} ${h/100})">${silhouette(type)}</g></svg>
    <span>${esc(type.name)}<small>${esc(type.category)} · ${(type.mass*1000).toFixed(1)} g</small></span></button>`;
}
export function portPoint(v, part, port) {
  const [x,y] = port.p, c = Math.cos(part.angle), s = Math.sin(part.angle);
  return screen(v,part.x+c*x-s*y,part.y+s*x+c*y);
}
export function metadata(port) {
  return [port.name,port.kind,port.direction,port.protocol,
    port.voltage && port.voltage.join('–')+' V'].filter(Boolean).join(' · ');
}
export function drawing(v, assembly, catalog, selected, pending, com) {
  const [ox,oy] = screen(v,0,0);
  const step = v.k*(v.k < 120 ? 1 : v.k < 1200 ? .1 : .01);
  const grid = `<defs><pattern id="grid" patternUnits="userSpaceOnUse" x="${ox}" y="${oy}" width="${step}" height="${step}">
    <path d="M0 ${step}V0H${step}" stroke="#354758" fill="none"/></pattern></defs>
    <rect width="100%" height="100%" fill="url(#grid)"/>
    <path d="M0 ${oy}H${v.w} M${ox} 0V${v.h}" stroke="#425969"/>`;
  const points = new Map(), ports = [];
  const artwork = new Map();
  const bodies = assembly.parts.map(part => {
    const type = catalog.get(part.type);
    if (!artwork.has(type)) artwork.set(type,silhouette(type));
    const [x,y] = screen(v,part.x,part.y);
    const [w,h] = type.dimensions.map(n => n*v.k);
    const c = Math.cos(part.angle), s = Math.sin(part.angle);
    for (const port of type.ports) {
      const [px,py] = portPoint(v,part,port);
      points.set(part.id+':'+port.id,{x:px,y:py,kind:port.kind});
      const active = pending?.part === part.id && pending.port === port.id;
      ports.push(`<circle data-part="${esc(part.id)}" data-port="${esc(port.id)}" class="${esc(port.kind)}" cx="${px}" cy="${py}" r="${active?8:5}" stroke="${active?'white':'#101923'}"><title>${esc(metadata(port))}</title></circle>`);
    }
    return `<g data-part="${esc(part.id)}" class="${selected===part.id?'selected':''}" transform="translate(${x} ${y})">
      <g transform="rotate(${-part.angle*180/Math.PI}) scale(${w/100} ${h/100})">${artwork.get(type)}</g>
      <text text-anchor="middle" y="${(Math.abs(w*s)+Math.abs(h*c))/2+18}">${esc(part.id+' · '+type.name)}</text></g>`;
  });
  const point = end => points.get(end.part+':'+end.port);
  const lines = assembly.connections.map(link => {
    const a = point(link.a), b = point(link.b);
    return `<line class="${esc(a.kind)}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`;
  });
  const marker = com ? `<g pointer-events="none" transform="translate(${screen(v,...com)})" stroke="#fff"><circle r="8" fill="none"/><path d="M-11 0H11M0 -11V11"/></g>` : '';
  return grid+bodies.join('')+lines.join('')+ports.join('')+marker;
}
export function powerTest(chain) {
  return `<p>${esc([chain.battery,chain.driver,chain.motor].join(' → '))}<br>
    Stall ${chain.stallCurrent.toFixed(2)} A · Bus ${chain.busVoltage.toFixed(2)} V<br>
    <a href="./power.html?${esc(new URLSearchParams(chain.config))}">Open Power Lab ↗</a></p>`;
}
