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

export function silhouette(type) {
  const key = (type.id+' '+type.name).toLowerCase();
  let art;
  if (/camera|vision/.test(key))
    art = '<circle r="38"/><circle r="26"/><circle r="14"/><circle cx="-9" cy="-10" r="5"/>';
  else if (/wheel|tire|tyre/.test(key))
    art = '<rect x="-38" y="-49" width="76" height="98" rx="16"/><path d="M-38 -30H38 M-38 -15H38 M-38 15H38 M-38 30H38"/><circle r="13"/>';
  else if (/motor|servo/.test(key))
    art = '<path d="M-50 -8H50V8H-50Z"/><rect x="-36" y="-40" width="66" height="80" rx="12"/><path d="M15 -39V39 M-24 -25V25"/>';
  else if (/battery|lipo|pack/.test(key))
    art = '<path d="M-32 -37H32V37H-32Z M-12 -37V-45H12V-37 M-10 -20H10 M0 -30V-10 M-10 22H10"/>';
  else if (/sensor|sonar|range/.test(key))
    art = '<circle cx="-23" r="20"/><circle cx="23" r="20"/><circle cx="-23" r="11"/><circle cx="23" r="11"/>';
  else if (/arm|beam|link/.test(key))
    art = '<path d="M-34 -13H34V13H-34Z"/><circle cx="-30" r="18"/><circle cx="30" r="18"/>';
  else art = '<path d="M-40 -30H40 M-40 30H40 M-42 -10H42 M-42 10H42 M-10 -40V40 M10 -40V40"/><rect x="-21" y="-21" width="42" height="42"/>';
  return '<g class="art"><rect x="-50" y="-50" width="100" height="100" rx="9"/>'+art+'</g>';
}
export function card(type, active) {
  return `<button draggable="true" data-type="${esc(type.id)}" aria-pressed="${active}">
    <svg viewBox="-55 -55 110 110" aria-hidden="true">${silhouette(type)}</svg>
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
  const bodies = assembly.parts.map(part => {
    const type = catalog.get(part.type);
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
      <g transform="rotate(${-part.angle*180/Math.PI}) scale(${w/100} ${h/100})">${silhouette(type)}</g>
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
