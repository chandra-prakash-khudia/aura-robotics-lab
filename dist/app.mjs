import { WORLD_PRESETS, Simulation, ROBOT_RADIUS } from './engine.mjs';

const $ = id => document.getElementById(id);
const sim = new Simulation('warehouse');
const runBtn = $('runBtn');
const mapCanvas = $('mapCanvas');
const occupancyCanvas = $('occupancyCanvas');
const speedCanvas = $('speedCanvas');
const modeSelect = $('modeSelect');
const speedSelect = $('speedSelect');
const worldSelect = $('worldSelect');
const toolSelect = $('toolSelect');
const eventLog = $('eventLog');

const PALETTE = {
  ink: '#0a1420', map: '#0e1b29', grid: '#233343', gridStrong: '#304352',
  text: '#a3b6c8', faint: '#657e91', wall: '#33475a', wallEdge: '#567084',
  teal: '#39dfbc', cyan: '#71c5ff', amber: '#f0b65b', white: '#e8f4fc',
  red: '#f0787b'
};
const DT = 0.04;
const keys = new Set();
const pointerDrives = new Set();
let running = false;
let lastFrame = performance.now();
let accumulator = 0;
let lastUi = 0;
let dirty = true;
let hoverPoint = null;
let mapTransform = null;
let samples = [];
let events = [];
let lastSample = -1;
let lastCollision = 0;
let previousStatus = '';
let lastBenchmark = [];
let benchmarkRunning = false;

function num(n, digits = 2) {
  return Number.isFinite(n) ? n.toFixed(digits) : '—';
}
function setText(id, value) {
  const el = $(id);
  if (el && el.textContent !== String(value)) el.textContent = String(value);
}
function clamp(n, low, high) { return Math.max(low, Math.min(high, n)); }
function pathLength(path) {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  return d;
}
function appendLog(message, type = 'info') {
  const event = { t: Number(sim.state.t.toFixed(2)), message, type };
  events.push(event);
  if (events.length > 200) events.shift();
  const tag = /^(UL|OL)$/.test(eventLog.tagName) ? 'li' : 'div';
  const row = document.createElement(tag);
  row.className = 'log-entry';
  row.dataset.type = type;
  const time = document.createElement('time');
  time.className = 'log-time';
  time.textContent = `${num(event.t, 1)}s`;
  const msg = document.createElement('span');
  msg.textContent = message;
  row.append(time, msg);
  eventLog.prepend(row);
  while (eventLog.children.length > 60) eventLog.lastElementChild.remove();
}
function clearLogs() {
  events = [];
  eventLog.replaceChildren();
}
function resetSeries() {
  samples = [];
  lastSample = -1;
  lastCollision = sim.state.collisions;
  previousStatus = sim.status;
  recordSample(true);
}
function recordSample(force = false) {
  const st = sim.state;
  if (!force && st.t - lastSample < 0.19) return;
  samples.push({ t: st.t, v: st.v, omega: st.omega, x: st.x, y: st.y, theta: st.theta, left: st.left, right: st.right, battery: st.battery, odomX: st.odomX, odomY: st.odomY, odomTheta: st.odomTheta, leftTicks: st.leftTicks, rightTicks: st.rightTicks });
  if (samples.length > 3000) samples.shift();
  lastSample = st.t;
}
function clearDrive() {
  keys.clear();
  pointerDrives.clear();
  syncDriveButtons();
}
function driveControls() {
  const forward = keys.has('w') || keys.has('arrowup') || pointerDrives.has('forward');
  const back = keys.has('s') || keys.has('arrowdown') || pointerDrives.has('back');
  const left = keys.has('a') || keys.has('arrowleft') || pointerDrives.has('left');
  const right = keys.has('d') || keys.has('arrowright') || pointerDrives.has('right');
  return { mode: modeSelect.value, throttle: Number(forward) - Number(back), steer: Number(right) - Number(left) };
}
function syncDriveButtons() {
  const { throttle, steer } = driveControls();
  for (const el of document.querySelectorAll('[data-drive]')) {
    const active = ({ forward: throttle > 0, back: throttle < 0, left: steer < 0, right: steer > 0 })[el.dataset.drive];
    el.classList.toggle('active', !!active);
    el.setAttribute('aria-pressed', String(!!active));
  }
}
function syncRunBtn() {
  runBtn.setAttribute('aria-pressed', String(running));
  runBtn.dataset.running = String(running);
  // Preserve icon span when present.
  const label = runBtn.querySelector('[data-run-label]');
  if (label) label.textContent = running ? 'Pause simulation' : 'Run simulation';
  else runBtn.textContent = running ? 'Pause simulation' : 'Run simulation';
  $('stepBtn').disabled = running;
}
function setRunning(next, log = false) {
  if (next && sim.state.reached && modeSelect.value === 'auto') {
    appendLog('Goal already reached. Select a new goal or reset the rover.', 'warning');
    return;
  }
  if (running === next) return;
  running = next;
  accumulator = 0;
  lastFrame = performance.now();
  syncRunBtn();
  if (log) appendLog(running ? `Simulation running · ${modeSelect.value === 'auto' ? 'autonomous navigation' : 'manual control'}` : 'Simulation paused.');
  dirty = true;
  updateTelemetry();
}
function advance(dt) {
  const before = sim.state.reached;
  sim.step(dt, driveControls());
  recordSample();
  if (sim.state.collisions > lastCollision) {
    appendLog(`Collision detected (total ${sim.state.collisions}).`, 'warning');
    lastCollision = sim.state.collisions;
  }
  if (!before && sim.state.reached && modeSelect.value === 'auto') {
    appendLog(`Mission complete · ${num(sim.state.distance, 1)} m travelled in ${num(sim.state.t, 1)} s.`, 'success');
    setRunning(false);
    recordSample(true);
  } else if (sim.status && sim.status !== previousStatus) {
    if (typeof sim.status === 'string') appendLog(sim.status, /blocked|no (safe )?(route|path)|collision|contact/i.test(sim.status) ? 'warning' : 'info');
    previousStatus = sim.status;
  }
  if (sim.state.battery <= 0 && running) {
    setRunning(false);
    appendLog('Battery depleted. Reset the simulation.', 'warning');
  }
}
function planAndLog(prefix = 'Route') {
  const ok = sim.plan();
  appendLog(ok ? `${prefix} planned · ${num(pathLength(sim.path), 1)} m.` : `${prefix} unavailable. Choose a clear, reachable goal.`, ok ? 'success' : 'warning');
  dirty = true;
  updateTelemetry();
  return ok;
}
function syncConfig() {
  for (const id of ['maxSpeed', 'sensorRange', 'sensorNoise', 'motorMode', 'mapMode']) {
    const input = $(id);
    input.value = sim.config[id];
  }
  setText('maxSpeedValue', `${num(sim.config.maxSpeed, 1)} m/s`);
  setText('sensorRangeValue', `${num(sim.config.sensorRange, 1)} m`);
  setText('sensorNoiseValue', `${num(sim.config.sensorNoise, 2)} m`);
}
function updateWorldDescription() {
  const world = WORLD_PRESETS.find(w => w.id === sim.world.id);
  setText('missionDescription', world?.description || sim.world.description || '');
}
function updateTelemetry() {
  const st = sim.state;
  const status = $('simStatus');
  if (st.reached && modeSelect.value === 'auto') {
    setText('simStatus', 'Mission complete');
    status.dataset.state = 'complete';
  } else if (running) {
    setText('simStatus', modeSelect.value === 'auto' ? (sim.status || 'Autonomous navigation') : 'Manual driving');
    status.dataset.state = /blocked|no (safe )?(route|path)|collision|contact/i.test(status.textContent) ? 'warning' : modeSelect.value === 'manual' ? 'manual' : 'running';
  } else {
    setText('simStatus', 'Paused');
    status.dataset.state = 'paused';
  }
  setText('simTime', `${num(st.t, 1)} s`);
  setText('posX', `${num(st.x)} m`);
  setText('posY', `${num(st.y)} m`);
  setText('heading', `${num(((st.theta * 180 / Math.PI) % 360 + 360) % 360, 0)}°`);
  setText('speed', `${num(st.v)} m/s`);
  setText('angular', `${num(st.omega)} rad/s`);
  setText('wheelLeft', `${num(st.left)} m/s`);
  setText('wheelRight', `${num(st.right)} m/s`);
  setText('distance', `${num(st.distance, 1)} m`);
  setText('collisions', st.collisions);
  setText('battery', `${num(st.battery, 0)}%`);
  setText('goalText', `${num(sim.goal.x, 1)}, ${num(sim.goal.y, 1)} m`);
  setText('pathLength', `${num(pathLength(sim.path), 1)} m`);
  const returns = sim.lidar.filter(r => r.hit);
  setText('rangeText', returns.length ? `${num(Math.min(...returns.map(r => r.dist)), 1)} m` : 'No return');
}
function canvasContext(canvas) {
  const box = canvas.getBoundingClientRect();
  const w = Math.max(1, box.width), h = Math.max(1, box.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const iw = Math.round(w * dpr), ih = Math.round(h * dpr);
  if (canvas.width !== iw || canvas.height !== ih) {
    canvas.width = iw;
    canvas.height = ih;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
function fitWorld(w, h, padding = 24) {
  const p = Math.min(padding, w * 0.055, h * 0.11);
  const scale = Math.min((w - p * 2) / sim.world.width, (h - p * 2) / sim.world.height);
  const tw = sim.world.width * scale, th = sim.world.height * scale;
  return { scale, ox: (w - tw) / 2, oy: (h - th) / 2, tw, th };
}
function worldLine(ctx, points, transform) {
  if (!points.length) return;
  const { scale: s, ox, oy } = transform;
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(ox + p.x * s, oy + p.y * s) : ctx.moveTo(ox + p.x * s, oy + p.y * s)));
  ctx.stroke();
}
function drawMap() {
  const { ctx, w, h } = canvasContext(mapCanvas);
  const tr = fitWorld(w, h, 30);
  const { scale: s, ox, oy, tw, th } = tr;
  mapTransform = tr;
  ctx.fillStyle = PALETTE.ink;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = PALETTE.map;
  ctx.fillRect(ox, oy, tw, th);
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, tw, th);
  ctx.clip();
  for (let y = 0; y <= sim.world.height; y++) {
    ctx.strokeStyle = y % 5 ? PALETTE.grid : PALETTE.gridStrong;
    ctx.lineWidth = y % 5 ? 0.6 : 0.9;
    ctx.beginPath();
    ctx.moveTo(ox, oy + y * s);
    ctx.lineTo(ox + tw, oy + y * s);
    ctx.stroke();
  }
  for (let x = 0; x <= sim.world.width; x++) {
    ctx.strokeStyle = x % 5 ? PALETTE.grid : PALETTE.gridStrong;
    ctx.lineWidth = x % 5 ? 0.6 : 0.9;
    ctx.beginPath();
    ctx.moveTo(ox + x * s, oy);
    ctx.lineTo(ox + x * s, oy + th);
    ctx.stroke();
  }
  if ($('showLidar').checked) {
    const st = sim.state;
    for (const ray of sim.lidar) {
      ctx.strokeStyle = ray.hit ? 'rgba(240,182,91,0.29)' : 'rgba(57,223,188,0.10)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(ox + st.x * s, oy + st.y * s);
      ctx.lineTo(ox + ray.endX * s, oy + ray.endY * s);
      ctx.stroke();
    }
  }
  for (const rect of sim.world.obstacles) {
    const x = ox + rect.x * s, y = oy + rect.y * s, rw = rect.w * s, rh = rect.h * s;
    ctx.fillStyle = PALETTE.wall;
    ctx.fillRect(x, y, rw, rh);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, rw, rh);
    ctx.clip();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = 'rgba(136,163,183,.22)';
    for (let k = -rh; k < rw; k += 8) {
      ctx.beginPath();
      ctx.moveTo(x + k, y);
      ctx.lineTo(x + k + rh, y + rh);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = PALETTE.wallEdge;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, rw - 1), Math.max(0, rh - 1));
  }
  if ($('showLidar').checked) {
    ctx.fillStyle = 'rgba(240,182,91,0.75)';
    for (const ray of sim.lidar) {
      if (!ray.hit) continue;
      ctx.beginPath();
      ctx.arc(ox + ray.endX * s, oy + ray.endY * s, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  if ($('showTrail').checked && sim.trail.length > 1) {
    ctx.strokeStyle = 'rgba(113,197,255,.70)';
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    worldLine(ctx, sim.trail, tr);
  }
  if ($('showPath').checked && sim.path.length > 1) {
    ctx.strokeStyle = 'rgba(57,223,188,.15)';
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    worldLine(ctx, sim.path, tr);
    ctx.strokeStyle = PALETTE.teal;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 5]);
    worldLine(ctx, sim.path, tr);
    ctx.setLineDash([]);
    // Subtle waypoint dots aid inspection.
    ctx.fillStyle = '#39dfbcb3';
    const every = Math.max(1, Math.ceil(sim.path.length / 35));
    for (let i = 1; i < sim.path.length - 1; i += every) {
      const p = sim.path[i];
      ctx.beginPath();
      ctx.arc(ox + p.x * s, oy + p.y * s, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const startX = ox + sim.world.start.x * s, startY = oy + sim.world.start.y * s;
  ctx.strokeStyle = 'rgba(113,197,255,.48)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([2, 3]);
  ctx.beginPath();
  ctx.arc(startX, startY, Math.max(4, ROBOT_RADIUS * s + 2), 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  const gx = ox + sim.goal.x * s, gy = oy + sim.goal.y * s;
  const gr = Math.max(7, s * 0.36);
  ctx.fillStyle = 'rgba(240,182,91,.13)';
  ctx.strokeStyle = PALETTE.amber;
  ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(gx, gy, gr + 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(gx, gy, gr * .58, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(gx - 4, gy); ctx.lineTo(gx + 4, gy);
  ctx.moveTo(gx, gy - 4); ctx.lineTo(gx, gy + 4); ctx.stroke();
  ctx.font = '600 10px ui-monospace, monospace';
  ctx.fillStyle = PALETTE.amber;
  ctx.textAlign = gx > ox + tw - 52 ? 'right' : 'left';
  ctx.fillText('GOAL', gx + (ctx.textAlign === 'right' ? -gr - 7 : gr + 7), gy + 4);

  if (hoverPoint && hoverPoint.x >= 0 && hoverPoint.x <= sim.world.width && hoverPoint.y >= 0 && hoverPoint.y <= sim.world.height) {
    const hx = ox + hoverPoint.x * s, hy = oy + hoverPoint.y * s;
    ctx.strokeStyle = toolSelect.value === 'obstacle' ? PALETTE.amber : 'rgba(240,182,91,.80)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 3]);
    if (toolSelect.value === 'obstacle') {
      const cell = sim.grid.cell || .4;
      const hit = sim.world.obstacles.find(o => hoverPoint.x >= o.x && hoverPoint.x <= o.x + o.w && hoverPoint.y >= o.y && hoverPoint.y <= o.y + o.h);
      const target = hit || { x: clamp(Math.round(hoverPoint.x / cell) * cell - .4, 0, sim.world.width - .8), y: clamp(Math.round(hoverPoint.y / cell) * cell - .4, 0, sim.world.height - .8), w:.8,h:.8 };
      ctx.strokeRect(ox + target.x * s, oy + target.y * s, target.w * s, target.h * s);
    } else {
      ctx.beginPath(); ctx.arc(hx, hy, Math.max(7, ROBOT_RADIUS * s), 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(hx - 5, hy); ctx.lineTo(hx + 5, hy); ctx.moveTo(hx, hy - 5); ctx.lineTo(hx, hy + 5); ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  drawRover(ctx, tr, true);
  ctx.restore();
  ctx.strokeStyle = '#46596b';
  ctx.lineWidth = 1.1;
  ctx.strokeRect(ox, oy, tw, th);
  // Metric axes on the surrounding margin.
  ctx.fillStyle = PALETTE.faint;
  ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
  ctx.textAlign = 'center';
  const tickEvery = s < 13 ? 5 : 2;
  for (let x = 0; x <= sim.world.width; x += tickEvery) ctx.fillText(String(x), ox + x * s, oy + th + 14);
  ctx.textAlign = 'right';
  if (ox > 17) for (let y = 0; y <= sim.world.height; y += tickEvery) ctx.fillText(String(y), ox - 5, oy + y * s + 3);
  if (w > 350) {
    ctx.fillStyle = PALETTE.faint;
    ctx.textAlign = 'right';
    ctx.fillText('m', Math.min(w - 5, ox + tw + 10), oy + th + 14);
  }
  if (w - (ox + tw) > 36) {
    ctx.strokeStyle = '#718a9c';
    ctx.lineWidth = 1.2;
    const rx = w - 22, ry = Math.max(18, oy + 12);
    ctx.beginPath(); ctx.moveTo(rx, ry + 12); ctx.lineTo(rx, ry); ctx.lineTo(rx + 12, ry); ctx.stroke();
    ctx.fillStyle = PALETTE.faint;
    ctx.font = '9px ui-monospace,monospace';
    ctx.textAlign = 'left';
    ctx.fillText('X', rx + 12, ry + 3);
    ctx.fillText('Y', rx - 4, ry + 20);
  }
}
function drawRover(ctx, tr, detailed) {
  const { scale: s, ox, oy } = tr;
  const st = sim.state, rx = ox + st.x * s, ry = oy + st.y * s;
  const radius = Math.max(detailed ? 7.8 : 3.1, ROBOT_RADIUS * s);
  ctx.save();
  ctx.translate(rx, ry);
  ctx.rotate(st.theta);
  ctx.strokeStyle = detailed ? 'rgba(113,197,255,.40)' : 'rgba(113,197,255,.64)';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(0, 0, radius + (detailed ? 4 : 2), 0, Math.PI * 2); ctx.stroke();
  if (detailed) {
    ctx.fillStyle = '#152d43';
    ctx.strokeStyle = '#8bd4ff';
    ctx.lineWidth = 1.2;
    const wheelW = radius * 1.55, wheelH = radius * .42;
    for (const wy of [-radius * .82, radius * .82]) {
      ctx.fillRect(-wheelW * .5, wy - wheelH * .5, wheelW, wheelH);
      ctx.strokeRect(-wheelW * .5, wy - wheelH * .5, wheelW, wheelH);
    }
  }
  ctx.fillStyle = PALETTE.cyan;
  ctx.strokeStyle = PALETTE.white;
  ctx.lineWidth = detailed ? 1.1 : .7;
  ctx.beginPath();
  ctx.moveTo(radius * 1.13, 0);
  ctx.lineTo(-radius * .64, radius * .69);
  ctx.lineTo(-radius * .35, 0);
  ctx.lineTo(-radius * .64, -radius * .69);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawOccupancy() {
  const { ctx, w, h } = canvasContext(occupancyCanvas);
  const tr = fitWorld(w, h, 8);
  const { scale: s, ox, oy, tw, th } = tr;
  const { grid } = sim;
  ctx.fillStyle = PALETTE.ink; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#273444'; ctx.fillRect(ox, oy, tw, th);
  if (grid && grid.values) {
    const cs = grid.cell * s;
    const inset = cs > 5 ? 0.35 : 0;
    for (let r = 0; r < grid.rows; r++) {
      for (let c = 0; c < grid.cols; c++) {
        const v = grid.values[r * grid.cols + c];
        if (v === -1 || v == null) continue;
        ctx.fillStyle = v === 1 ? '#e2a85d' : '#386b68';
        ctx.fillRect(ox + c * cs + inset, oy + r * cs + inset, Math.max(.5, cs - inset * 2), Math.max(.5, cs - inset * 2));
      }
    }
  }
  ctx.strokeStyle = '#557080'; ctx.lineWidth = 1; ctx.strokeRect(ox, oy, tw, th);
  if ($('showTrail').checked && sim.trail.length > 1) {
    ctx.strokeStyle = 'rgba(113,197,255,.62)'; ctx.lineWidth = 1.2;
    worldLine(ctx, sim.trail, tr);
  }
  drawRover(ctx, tr, false);
}
function drawChart() {
  const { ctx, w, h } = canvasContext(speedCanvas);
  ctx.fillStyle = PALETTE.ink; ctx.fillRect(0, 0, w, h);
  const pad = { l: 36, r: 12, t: 14, b: 23 };
  const cw = Math.max(1, w-pad.l-pad.r), ch = Math.max(1, h-pad.t-pad.b);
  const end = sim.state.t, start = Math.max(0, end - 30), maxT = Math.max(start + 10, end);
  const visible = samples.filter(p => p.t >= start - .2);
  const values = visible.map(p => p.v);
  const min = Math.min(0, ...values), max = Math.max(.5, sim.config.maxSpeed, ...values);
  const ymin = min < 0 ? Math.floor(min * 2) / 2 : 0;
  const ymax = Math.ceil(max * 2) / 2;
  const X = t => pad.l + (t-start)/(maxT-start)*cw;
  const Y = v => pad.t + (ymax-v)/(ymax-ymin)*ch;
  ctx.lineWidth = 0.7;
  ctx.font = '10px ui-monospace,monospace';
  for (let i=0;i<=3;i++) {
    const val = ymax - (ymax-ymin)*i/3, yy=Y(val);
    ctx.strokeStyle = PALETTE.grid; ctx.beginPath(); ctx.moveTo(pad.l, yy); ctx.lineTo(w-pad.r, yy); ctx.stroke();
    ctx.textAlign = 'right'; ctx.fillStyle = PALETTE.faint; ctx.fillText(num(val, 1), pad.l-6, yy+3);
  }
  for (let i=0;i<=4;i++) {
    const t=start+(maxT-start)*i/4, xx=X(t);
    ctx.strokeStyle = PALETTE.grid; ctx.beginPath();ctx.moveTo(xx,pad.t);ctx.lineTo(xx,pad.t+ch);ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillStyle=PALETTE.faint;ctx.fillText(`${num(t,0)}s`,xx,h-6);
  }
  if (visible.length > 1) {
    ctx.save(); ctx.beginPath();ctx.rect(pad.l,pad.t,cw,ch);ctx.clip();
    const grad=ctx.createLinearGradient(0,pad.t,0,pad.t+ch);
    grad.addColorStop(0,'rgba(57,223,188,.20)');grad.addColorStop(1,'rgba(57,223,188,0)');
    ctx.fillStyle=grad;
    ctx.beginPath();ctx.moveTo(X(visible[0].t),Y(0));
    visible.forEach(p=>ctx.lineTo(X(p.t),Y(p.v)));
    ctx.lineTo(X(visible.at(-1).t),Y(0));ctx.closePath();ctx.fill();
    ctx.strokeStyle=PALETTE.teal;ctx.lineWidth=1.8;ctx.lineJoin='round';
    ctx.beginPath();visible.forEach((p,i)=>i?ctx.lineTo(X(p.t),Y(p.v)):ctx.moveTo(X(p.t),Y(p.v)));ctx.stroke();
    ctx.fillStyle=PALETTE.teal;ctx.beginPath();ctx.arc(X(visible.at(-1).t),Y(visible.at(-1).v),2.7,0,Math.PI*2);ctx.fill();
    ctx.restore();
  } else {
    ctx.font = '11px system-ui,sans-serif';ctx.fillStyle=PALETTE.text;ctx.textAlign='center';
    ctx.fillText('Run simulation to record velocity', pad.l+cw/2,pad.t+ch/2);
  }
}
function drawAll() {
  drawMap();
  drawOccupancy();
  drawChart();
  dirty = false;
}
function pointFromEvent(e) {
  if (!mapTransform) return null;
  const bounds = mapCanvas.getBoundingClientRect();
  const p = { x: (e.clientX - bounds.left - mapTransform.ox) / mapTransform.scale, y: (e.clientY - bounds.top - mapTransform.oy) / mapTransform.scale };
  return p.x >= 0 && p.y >= 0 && p.x <= sim.world.width && p.y <= sim.world.height ? p : null;
}
function editMap(e) {
  const p = pointFromEvent(e);
  if (!p) return;
  if (toolSelect.value === 'obstacle') {
    const ok = sim.toggleObstacle(p.x, p.y);
    appendLog(ok ? `Obstacle map edited at (${num(p.x,1)}, ${num(p.y,1)}).` : 'Obstacle edit rejected; keep the rover and goal clear.', ok ? 'info' : 'warning');
    if (ok && sim.path.length === 0) appendLog('No route exists after this obstacle edit.', 'warning');
  } else {
    const ok = sim.setGoal(p.x, p.y);
    appendLog(ok ? `Goal set to (${num(sim.goal.x,1)}, ${num(sim.goal.y,1)}).` : 'Goal rejected: select a reachable point with clearance.', ok ? 'success' : 'warning');
  }
  dirty = true;
  updateTelemetry();
}
function configureWorld(id) {
  setRunning(false);
  clearDrive();
  sim.setWorld(id);
  syncConfig();
  updateWorldDescription();
  clearLogs();
  resetSeries();
  planAndLog('Initial route');
  appendLog(`Loaded ${sim.world.name} · ${sim.world.width} × ${sim.world.height} m.`);
  updateTelemetry();
  dirty = true;
}
function resetSimulation() {
  setRunning(false);
  clearDrive();
  sim.reset();
  resetSeries();
  clearLogs();
  planAndLog('Initial route');
  appendLog('Rover reset to starting position.');
  dirty = true;
}
function exportTelemetry() {
  const payload = {
    schema: 'aura-robotics-lab/telemetry-v1',
    exportedAt: new Date().toISOString(),
    units: { position: 'm', velocity: 'm/s', angularVelocity: 'rad/s', theta: 'rad clockwise from east', time: 's', battery: '%' },
    world: sim.world,
    config: sim.config,
    goal: sim.goal,
    state: sim.state,
    path: sim.path,
    trail: sim.trail,
    occupancy: { ...sim.grid, values: Array.from(sim.grid.values), ...(sim.grid.logOdds ? {logOdds:Array.from(sim.grid.logOdds)} : {}) },
    lastLidarScan: sim.lidar,
    samples,
    events,
    benchmark: lastBenchmark
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `aura-${sim.world.id}-telemetry.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  appendLog('Telemetry exported as JSON.');
}
const delay = () => new Promise(resolve => setTimeout(resolve, 0));
function renderBenchmark(rows, pending = false) {
  const target = $('benchmarkResults');
  target.replaceChildren();
  if (!rows.length) {
    const p = document.createElement('p');
    p.textContent = pending ? 'Running independent simulations…' : 'No benchmark data. Run the benchmark to compare environments.';
    target.append(p);
    return;
  }
  const table = document.createElement('table');
  table.className = 'benchmark-table';
  const thead = document.createElement('thead'), head = document.createElement('tr');
  for (const title of ['Environment', 'Outcome', 'Time', 'Travel', 'Collisions']) {
    const cell = document.createElement('th');
    cell.scope = 'col'; cell.textContent = title; head.appendChild(cell);
  }
  thead.appendChild(head);table.appendChild(thead);
  const tbody = document.createElement('tbody');
  for (const row of rows) {
    const tr = document.createElement('tr');
    for (const [i, item] of [row.name, row.outcome, `${num(row.t,1)} s`, `${num(row.distance,1)} m`, row.collisions].entries()) {
      const td=document.createElement('td');td.textContent=String(item);
      if(i===1) td.dataset.outcome = row.reached?'success':'warning';
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody); target.appendChild(table);
  const summary = document.createElement('p');
  const completed = rows.filter(r => r.reached && r.collisions === 0).length;
  summary.textContent = pending ? `Completed ${rows.length} of ${WORLD_PRESETS.length} scenarios…` : `${completed}/${rows.length} scenarios reached their goal without collisions. Fixed-step simulation; current sensor and speed settings.`;
  target.appendChild(summary);
}
async function runBenchmark() {
  if (benchmarkRunning) return;
  benchmarkRunning = true;
  const button = $('benchmarkBtn'), label = button.textContent;
  button.disabled = true; button.textContent = 'Running benchmark…';
  setRunning(false);
  const rows = [];
  const benchmarkConfig = {...sim.config};
  renderBenchmark(rows, true);
  await delay();
  try {
    for (const preset of WORLD_PRESETS) {
      const bench = new Simulation(preset.id);
      bench.setConfig(benchmarkConfig);
      const planned = bench.plan();
      const benchDT = DT;
      const timeout = Math.min(220, Math.max(90, pathLength(bench.path) * 3 / Math.max(0.3, bench.config.maxSpeed) + 30));
      const limit = Math.ceil(timeout / benchDT);
      let lastDist = 0, stalledSince = 0;
      if (planned) {
        for (let i = 0; i < limit && !bench.state.reached && bench.state.battery > 0; i++) {
          bench.step(benchDT, { mode:'auto', throttle:0, steer:0 });
          if (i % 150 === 0) {
            if (bench.state.distance - lastDist > 0.03 || Math.abs(bench.state.omega) > 0.03) stalledSince = bench.state.t;
            lastDist = bench.state.distance;
            if (bench.state.t - stalledSince > 25) break;
            await delay();
          }
        }
      }
      rows.push({ id:preset.id, name:preset.name, reached:bench.state.reached, outcome:bench.state.reached ? (bench.state.collisions ? 'Reached' : 'Passed') : planned ? 'Incomplete' : 'No route', t:bench.state.t, distance:bench.state.distance, collisions:bench.state.collisions });
      renderBenchmark(rows, true);
      await delay();
    }
    lastBenchmark = rows;
    renderBenchmark(rows);
    appendLog(`Benchmark finished · ${rows.filter(r => r.reached && r.collisions === 0).length}/${rows.length} clean missions.`, 'success');
  } catch (err) {
    console.error('Benchmark error:', err);
    const error = document.createElement('p');
    error.textContent = 'Benchmark failed. Reset and try again.';
    $('benchmarkResults').appendChild(error);
    appendLog('Benchmark could not complete.', 'warning');
  } finally {
    benchmarkRunning=false;button.disabled=false;button.textContent=label;
  }
}
function frame(now) {
  const elapsed = Math.min(.2, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (running) {
    accumulator += elapsed * clamp(parseFloat(speedSelect.value) || 1, 0.25, 4);
    let steps = 0;
    while (accumulator >= DT && running && steps++ < 24) { advance(DT); accumulator -= DT; }
    dirty = true;
  }
  if (dirty) drawAll();
  if (now - lastUi > 100) { updateTelemetry(); lastUi = now; }
  requestAnimationFrame(frame);
}
worldSelect.replaceChildren();
for (const preset of WORLD_PRESETS) {
  const option = document.createElement('option');
  option.value = preset.id; option.textContent = preset.name;
  worldSelect.appendChild(option);
}
worldSelect.value = sim.world.id;
worldSelect.addEventListener('change', () => configureWorld(worldSelect.value));
runBtn.addEventListener('click', () => setRunning(!running, true));
$('resetBtn').addEventListener('click', resetSimulation);
$('stepBtn').addEventListener('click', () => {
  if (!running) { advance(DT); dirty = true; updateTelemetry(); }
});
$('replanBtn').addEventListener('click', () => planAndLog('Route'));
$('exportBtn').addEventListener('click', exportTelemetry);
$('benchmarkBtn').addEventListener('click', runBenchmark);
modeSelect.addEventListener('change', () => {
  clearDrive();
  if (modeSelect.value === 'auto') planAndLog('Autonomous route');
  appendLog(modeSelect.value === 'auto' ? 'Autonomous mode selected.' : 'Manual mode: use WASD, arrow keys or direction controls.');
  dirty = true; updateTelemetry();
});
toolSelect.addEventListener('change', () => { dirty = true; });
for (const id of ['showLidar', 'showTrail', 'showPath']) $(id).addEventListener('change', () => { dirty = true; });
for (const id of ['maxSpeed', 'sensorRange', 'sensorNoise']) {
  $(id).addEventListener('input', () => {
    sim.setConfig({ [id]: Number($(id).value) });
    syncConfig();
    dirty = true;
  });
  $(id).addEventListener('change', () => appendLog(`${({maxSpeed:'Maximum speed',sensorRange:'LiDAR range',sensorNoise:'Sensor noise'})[id]} updated.`));
}
for (const id of ['motorMode', 'mapMode']) {
  $(id).addEventListener('change', () => {
    sim.setConfig({[id]: $(id).value});
    appendLog(`${id === 'motorMode' ? 'Drivetrain' : 'Mapping'} model: ${$(id).selectedOptions[0].textContent}.`);
    dirty = true;
    updateTelemetry();
  });
}
mapCanvas.addEventListener('pointermove', e => { hoverPoint = pointFromEvent(e); dirty = true; });
mapCanvas.addEventListener('pointerleave', () => { hoverPoint = null; dirty = true; });
mapCanvas.addEventListener('click', editMap);
function useManualControl() {
  if (modeSelect.value !== 'manual') {
    modeSelect.value = 'manual';
    appendLog('Manual control engaged.');
  }
  if (!running) setRunning(true);
}
for (const button of document.querySelectorAll('[data-drive]')) {
  const start = e => {
    e.preventDefault(); useManualControl();
    pointerDrives.add(button.dataset.drive);
    if (e.pointerId != null && button.setPointerCapture) {
      try { button.setPointerCapture(e.pointerId); } catch { /* capture unavailable */ }
    }
    syncDriveButtons();
  };
  const stop = () => { pointerDrives.delete(button.dataset.drive); syncDriveButtons(); };
  button.addEventListener('pointerdown', start);
  button.addEventListener('pointerup', stop);
  button.addEventListener('pointercancel', stop);
  button.addEventListener('lostpointercapture', stop);
  // Keyboard activation supports hold-to-drive for focused direction buttons.
  button.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') start(e); });
  button.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') stop(); });
}
$('stopBtn').addEventListener('click', () => {
  clearDrive();
  modeSelect.value = 'manual';
  setRunning(false);
  sim.step(DT, {mode:'manual', throttle:0, steer:0});
  recordSample(true); appendLog('Drive stopped.');
  dirty=true; updateTelemetry();
});
const driveKeys = new Set(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright']);
window.addEventListener('keydown', e => {
  if (e.target instanceof HTMLElement && (['INPUT','SELECT','TEXTAREA','SUMMARY'].includes(e.target.tagName) || e.target.isContentEditable)) return;
  const key = e.key.toLowerCase();
  if (driveKeys.has(key)) {
    e.preventDefault();
    useManualControl();
    keys.add(key);
    syncDriveButtons();
  } else if (key === ' ' && !e.repeat && e.target?.tagName !== 'BUTTON') { e.preventDefault(); setRunning(!running, true); }
});
window.addEventListener('keyup', e => { keys.delete(e.key.toLowerCase()); syncDriveButtons(); });
window.addEventListener('blur', clearDrive);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearDrive(); });
if ('ResizeObserver' in window) {
  const observer = new ResizeObserver(() => { dirty = true; });
  observer.observe(mapCanvas); observer.observe(occupancyCanvas); observer.observe(speedCanvas);
} else window.addEventListener('resize', () => { dirty = true; });

syncConfig();
syncRunBtn();
updateWorldDescription();
resetSeries();
appendLog('AURA Robotics Lab ready. All sensors and actuators are simulated.');
planAndLog('Initial route');
updateTelemetry();
renderBenchmark([]);
requestAnimationFrame(frame);
