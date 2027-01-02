import {world, zoom, position, rotate, addPart, connect, readAssembly,
  esc, card, drawing, metadata, powerTest} from './workbench-render.mjs';

const $ = id => document.getElementById(id);
const board = $('board');
function report(message) { $('status').textContent = message; }
function attempt(action) {
  try { action(); } catch (error) { report(error.message); }
}

function start(model) {
  const catalog = new Map(model.CATALOG.map(t => [t.id,t]));
  let assembly = model.EMPTY_ASSEMBLY, analysis = model.analyzeAssembly(assembly);
  let selected, chosen, pending, drag, wiring = false;
  let view = {x:0,y:0,k:1800,w:1,h:1};
  const current = () => assembly.parts.find(p => p.id === selected);
  const snap = () => $('snap').checked;
  const locate = event => world(view,board.getBoundingClientRect(),event.clientX,event.clientY);
  const endpoint = end => end.part+'.'+end.port;
  const option = (id,name) => `<option value="${esc(id)}">${esc(name)}</option>`;

  $('category').innerHTML = option('','All categories')+
    [...new Set(model.CATALOG.map(t => t.category))].sort().map(c => option(c,c)).join('');
  function library() {
    const term = $('search').value.trim().toLowerCase();
    $('library').innerHTML = model.CATALOG.filter(t =>
      (!$('category').value || $('category').value === t.category) &&
      [t.name,t.category,t.description,t.id].join(' ').toLowerCase().includes(term)
    ).map(t => card(t,t.id === chosen)).join('') || 'No matching parts';
  }
  function draw() {
    board.innerHTML = drawing(view,assembly,catalog,selected,pending,analysis.centerOfMass);
    $('scale').textContent = '100 px ≈ '+Math.round(100000/view.k)+' mm';
    $('hint').textContent = chosen ? 'Place '+catalog.get(chosen).name :
      pending ? endpoint(pending)+' → choose destination' :
      wiring ? 'Choose a source port' : assembly.parts.length ? '' : 'Choose a part to begin';
  }
  function render() {
    draw();
    $('move').setAttribute('aria-pressed',!wiring && !chosen);
    $('wire').setAttribute('aria-pressed',wiring);
    for (const btn of $('library').children) btn.setAttribute('aria-pressed',btn.dataset.type === chosen);
    $('selection').innerHTML = option('','Select a part…')+assembly.parts.map(p =>
      option(p.id,p.id+' · '+catalog.get(p.type).name)).join('');
    $('selection').value = selected || '';
    const p = current(), type = catalog.get(chosen || p?.type);
    $('actions').hidden = !p;
    $('place').hidden = !chosen;
    $('detail').innerHTML = type ? `<strong>${esc(type.name)}</strong>
      <p>${esc(type.description)}</p>${(type.mass*1000).toFixed(1)} g · ${type.dimensions.map(n => +(1000*n).toFixed(2)).join(' × ')} mm
      <p>Model · ${esc(typeof type.model === 'string' ? type.model : JSON.stringify(type.model))}</p>
      ${p ? '<p>XY '+[p.x,p.y].map(n => (n*1000).toFixed(1)).join(', ')+' mm · '+(p.angle*180/Math.PI).toFixed(1)+'°</p>' : ''}
      ${type.ports.map(port => `<button class="${esc(port.kind)}" data-port="${esc(port.id)}" ${p?'':'disabled'}>${esc(metadata(port))}</button>`).join('')}` :
      'Select a part to inspect its ports.';
    const com = analysis.centerOfMass;
    $('summary').innerHTML = `<strong>${analysis.totalMass.toFixed(3)} kg</strong> · ${assembly.parts.length} parts
      <p>⊕ CoM ${com ? com.map(n => (n*1000).toFixed(1)).join(', ')+' mm' : '—'}<br>
      ${analysis.components} groups · ${analysis.connections} links</p>`+
      analysis.warnings.map(w => '<p class="power">'+esc(w)+'</p>').join('');
    $('links').innerHTML = assembly.connections.map(c =>
      `<button data-link="${esc(c.id)}">× Remove ${esc(endpoint(c.a)+' → '+endpoint(c.b))}</button>`).join('') || 'No links';
    $('chains').innerHTML = analysis.powerChains.map(powerTest).join('') || 'No recognized chain';
  }
  function commit(next) {
    const result = model.analyzeAssembly(next);
    assembly = next;
    analysis = result;
  }
  function mode(wire = false, id = selected, type = null) {
    wiring = wire;
    selected = id;
    chosen = type;
    pending = drag = null;
    render();
    report(wiring ? 'Choose two ports in order. For power, choose output first.' :
      chosen ? 'Click the grid or use Place at view center.' : 'Ready');
  }
  function place(type, point) {
    if (!catalog.has(type)) throw Error('Choose a library part.');
    commit(addPart(model,assembly,type,point,snap()));
    mode(false,assembly.parts.at(-1).id);
    board.focus({preventScroll:true});
  }
  function edit(changes) {
    const parts = assembly.parts.map(p => p.id === selected ? {...p,...changes} : p);
    commit(model.validateAssembly({...assembly,parts}));
    render();
  }
  function remove() {
    if (!current()) return;
    commit(model.validateAssembly({...assembly,parts:assembly.parts.filter(p => p.id !== selected),
      connections:assembly.connections.filter(c => c.a.part !== selected && c.b.part !== selected)}));
    mode(false,null);
  }
  function portClick(end) {
    wiring = true;
    if (!pending) {
      selected = end.part;
      pending = end;
      render();
      report('Choose the second port. Escape cancels.');
    } else {
      commit(connect(model,assembly,pending,end));
      mode(true,end.part);
      report('Connected. Choose another source or switch to Move.');
    }
  }
  $('search').oninput = $('category').onchange = library;
  $('library').onclick = e => {
    const item = e.target.closest('[data-type]');
    if (item) mode(false,null,item.dataset.type);
  };
  const mime = 'application/x-aura-part';
  $('library').ondragstart = e => {
    const item = e.target.closest('[data-type]');
    if (item) {
      e.dataTransfer.setData(mime,item.dataset.type);
      e.dataTransfer.effectAllowed = 'copy';
    }
  };
  board.ondragover = e => {
    if (e.dataTransfer.types.includes(mime)) e.preventDefault();
  };
  board.ondrop = e => {
    e.preventDefault();
    attempt(() => place(e.dataTransfer.getData(mime),locate(e)));
  };
  board.onpointerdown = e => attempt(() => {
    if (e.button || !e.isPrimary) return;
    board.focus({preventScroll:true});
    const rect = board.getBoundingClientRect();
    const point = world(view,rect,e.clientX,e.clientY);
    if (chosen) return place(chosen,point);
    const target = e.target.closest('[data-part]')?.dataset;
    if (target?.port && wiring) return portClick({part:target.part,port:target.port});
    selected = target?.part;
    render();
    if (target && wiring) return;
    board.setPointerCapture(e.pointerId);
    drag = {id:e.pointerId, point, part:current(), x:e.clientX,y:e.clientY,view,rect};
  });
  board.onpointermove = e => attempt(() => {
    if (drag?.id !== e.pointerId) return;
    if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y) < 3 && !drag.moved) return;
    drag.moved = true;
    if (drag.part) {
      const point = locate(e);
      edit(position({x:drag.part.x+point.x-drag.point.x,y:drag.part.y+point.y-drag.point.y},snap()));
    } else {
      const point = world(drag.view,drag.rect,e.clientX,e.clientY);
      view = {...view,...position({x:drag.view.x-(point.x-drag.point.x),
        y:drag.view.y-(point.y-drag.point.y)},false)};
      draw();
    }
  });
  board.onlostpointercapture = board.onpointercancel = board.onpointerup = () => { drag = null; };
  board.onwheel = e => {
    e.preventDefault();
    view = zoom(view,e.deltaY < 0 ? 1.2 : 1/1.2,locate(e));
    draw();
  };
  $('plus').onclick = () => { view = zoom(view,1.4); draw(); };
  $('minus').onclick = () => { view = zoom(view,1/1.4); draw(); };
  $('home').onclick = () => { view = {...view,x:0,y:0,k:1800}; draw(); };
  $('move').onclick = () => mode();
  $('wire').onclick = () => mode(true);
  $('place').onclick = () => attempt(() => place(chosen,view));
  $('rotate').onclick = () => attempt(() => edit({angle:rotate(current().angle)}));
  $('remove').onclick = () => attempt(remove);
  $('selection').onchange = e => {
    selected = e.target.value || null;
    chosen = null;
    if (current()) view = {...view,x:current().x,y:current().y};
    render();
  };
  $('detail').onclick = e => {
    if (e.target.dataset.port && selected) attempt(() => {
      portClick({part:selected,port:e.target.dataset.port});
      $('selection').focus();
    });
  };
  $('links').onclick = e => attempt(() => {
    const id = e.target.dataset.link;
    if (!id) return;
    commit(model.validateAssembly({...assembly,connections:assembly.connections.filter(c => c.id !== id)}));
    mode();
  });
  document.addEventListener('keydown',e => {
    if (e.key === 'Escape') mode(false,null);
  });
  board.onkeydown = e => attempt(() => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const p = current();
    if (e.key === 'Enter' && chosen) return place(chosen,view);
    if (e.key === 'Delete') return remove();
    if (p && e.key.toLowerCase() === 'r') return edit({angle:rotate(p.angle)});
    const d = new Map([['ArrowLeft',[-1,0]],['ArrowRight',[1,0]],['ArrowUp',[0,1]],['ArrowDown',[0,-1]]]).get(e.key);
    if (!d) return;
    e.preventDefault();
    const step = p ? snap() ? .01 : .001 : 40/view.k;
    const base = p || view;
    const point = position({x:base.x+d[0]*step,y:base.y+d[1]*step},p && snap());
    if (p) edit(point);
    else { view = {...view,...point}; draw(); }
  });
  function replace(next) {
    if (assembly.parts.length && !confirm('Replace the current assembly?')) return;
    commit(next);
    const first = next.parts[0];
    view = {...view,x:first?.x ?? 0,y:first?.y ?? 0,k:1800};
    mode(false,null);
  }
  $('starter').onclick = async () => {
    try {
      const {createArmAssembly} = await import('./robot-journey.mjs');
      const next = model.validateAssembly(createArmAssembly());
      replace(next);
    } catch (error) { report('Could not load arm starter. '+error.message); }
  };
  $('clear').onclick = () => replace(model.EMPTY_ASSEMBLY);
  $('open').onclick = () => $('file').click();
  $('file').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    try { replace(readAssembly(model,await file.text())); }
    catch (error) { report('Open failed. '+error.message); }
  };
  $('articulation').onclick = () => {
    const key = 'aura:articulation:transfer:v1';
    const fallback = 'Save JSON, then open Articulation Workspace manually.';
    try {
      sessionStorage.setItem(key,model.serializeAssembly(assembly));
    } catch {
      report('Could not store the assembly. '+fallback);
      return;
    }
    try {
      location.assign('./articulation.html');
    } catch {
      try { sessionStorage.removeItem(key); } catch { /* Storage may now be blocked. */ }
      report('Could not open Articulation Workspace. '+fallback);
    }
  };
  $('save').onclick = () => attempt(() => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([model.serializeAssembly(assembly)],{type:'application/json'}));
    link.download = 'assembly.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
  });
  new ResizeObserver(() => {
    if (drag) {
      const {id} = drag;
      drag = null;
      if (board.hasPointerCapture(id)) board.releasePointerCapture(id);
    }
    view = {...view,w:Math.max(1,board.clientWidth),h:Math.max(1,board.clientHeight)};
    draw();
  }).observe(board);
  library();
  mode(false,null);
}

import('./assembly.mjs').then(start).catch(() => {
  document.querySelectorAll('button,input,select').forEach(control => { control.disabled = true; });
  $('hint').textContent = 'Assembly model unavailable';
  report('Workbench could not start. Check ./assembly.mjs.');
});
