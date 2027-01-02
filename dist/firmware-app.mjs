const limit = 1024 * 1024;
const batch = 16000;
const setup = 'real engine not installed, run npm install and npm run build:avr then npm run build:browser';

export function checkSize(bytes) {
  if (bytes > limit) throw new Error('Intel HEX exceeds 1 MiB');
}

async function fixture(name) {
  const response = await fetch('./firmware-fixtures/' + name);
  if (!response.ok || !response.body) throw new Error('Fixture unavailable. Run npm run build:avr then npm run build:browser');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, hex = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return hex + decoder.decode();
    bytes += value.length;
    if (bytes > limit) await reader.cancel();
    checkSize(bytes);
    hex += decoder.decode(value, { stream: true });
  }
}

export function formatSerial(bytes) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const row = Array.from(bytes.slice(i, i + 16));
    const hex = row.map(n => n.toString(16).padStart(2, '0')).join(' ');
    lines.push(hex.padEnd(48) + ' │ ' + row.map(n => n >= 32 && n <= 126 ? String.fromCharCode(n) : '.').join(''));
  }
  return lines.join('\n');
}

export function session(device, name) {
  const events = [], serial = [];
  const snapshot = count => structuredClone(device.runCycles(count));
  let state = snapshot(0), transmitted = 0, dropped = 0;

  function record(event) {
    events.push({ cycles: state.cycles, ...event });
    if (events.length > 2048) {
      events.shift();
      dropped++;
    }
  }
  function input(change) {
    state = snapshot(0);
    record(change);
  }
  return {
    get state() { return structuredClone(state); },
    get seconds() { return state.cycles / device.frequencyHz; },
    get transmitted() { return transmitted; },
    get log() { return formatSerial(serial); },
    digital(port, bit, high) {
      device.setPin(port, bit, high);
      input({ port, bit, high });
    },
    analog(channel, volts) {
      device.setAnalog(channel, volts);
      input({ channel, volts });
    },
    advance(count) {
      if (!Number.isInteger(count) || count < 1 || count > batch) throw new RangeError('Invalid cycle budget');
      state = snapshot(count);
      const bytes = device.readSerial();
      transmitted += bytes.length;
      for (const byte of bytes.slice(-4096)) serial.push(byte);
      if (serial.length > 4096) serial.splice(0, serial.length - 4096);
      record({ ports: state.ports });
    },
    trace() {
      return {
        firmware: { name, model: device.model, frequencyHz: device.frequencyHz },
        state: structuredClone(state), events: structuredClone(events), dropped, transmitted, serial: serial.slice()
      };
    }
  };
}

export function runTimer(page, advance, onPause) {
  let timer;
  function pause() {
    if (timer !== undefined) page.clearInterval(timer);
    timer = undefined;
    onPause();
  }
  page.addEventListener('pagehide', pause);
  return {
    pause,
    run() {
      if (timer === undefined) timer = page.setInterval(() => advance(batch), 16);
    }
  };
}

async function start() {
  const el = id => document.getElementById(id);
  const cells = [];
  for (const port of 'BCD') {
    const table = document.createElement('table');
    table.setAttribute('aria-label', 'Port ' + port);
    for (const key of ['bit', 'pin', 'ddr', 'port', 'in']) {
      const row = table.insertRow();
      const heading = document.createElement('th');
      heading.textContent = key === 'bit' ? 'P' + port : key.toUpperCase();
      row.append(heading);
      for (let bit = 7; bit >= 0; bit--) {
        const cell = row.insertCell();
        if (key === 'bit') cell.textContent = bit;
        else if (key === 'in') {
          if (port === 'C' && bit === 7) continue;
          const button = document.createElement('button');
          button.setAttribute('aria-label', 'P' + port + bit + ' external high');
          button.onclick = () => {
            const high = button.getAttribute('aria-pressed') !== 'true';
            current.digital(port, bit, high);
            level(button, high);
            render();
          };
          level(button, false);
          cell.append(button);
        } else {
          cell.textContent = '–';
          cells.push({ cell, port, key, bit });
        }
      }
    }
    el('ports').append(table);
  }
  function level(button, high) {
    button.setAttribute('aria-pressed', String(high));
    button.textContent = Number(high);
  }
  for (let channel = 0; channel < 6; channel++) {
    const label = document.createElement('label');
    label.innerHTML = 'A' + channel + '<input type="range" min="0" max="5" step="0.01" value="0"><output>0.00 V</output>';
    const slider = label.querySelector('input');
    slider.oninput = () => {
      current.analog(channel, slider.valueAsNumber);
      label.lastChild.value = slider.valueAsNumber.toFixed(2) + ' V';
    };
    el('analog').append(label);
  }

  let current, displayed;
  function render() {
    const { cycles, ports } = current.state;
    el('cycles').textContent = cycles.toLocaleString();
    el('time').textContent = current.seconds.toFixed(9) + ' s';
    for (const { cell, port, key, bit } of cells) {
      const value = (ports[port][key] >> bit) & 1;
      if (cell.textContent !== String(value)) {
        cell.textContent = value;
        cell.classList.toggle('high', Boolean(value));
      }
    }
    if (displayed !== current.transmitted) {
      displayed = current.transmitted;
      el('count').textContent = displayed + ' bytes · latest 4,096 shown';
      const log = el('serial');
      log.textContent = current.log || 'Waiting for bytes…';
      log.scrollTop = log.scrollHeight;
    }
  }
  function advance(count) {
    try {
      current.advance(count);
      render();
    } catch (error) {
      pause();
      el('error').textContent = error.message;
    }
  }

  let avr, create;
  try {
    [avr, { createAvrFirmware: create }] = await Promise.all([
      import('./vendor/avr8js.mjs'), import('./avr-firmware.mjs')
    ]);
  } catch {
    el('status').textContent = 'Engine unavailable';
    el('error').textContent = setup;
    return;
  }
  const { run, pause } = runTimer(window, advance, () => {
    el('pause').disabled = true;
    el('run').disabled = el('step').disabled = false;
    el('status').textContent = current ? 'Paused' : 'Choose firmware';
  });
  el('run').onclick = () => {
    el('pause').disabled = false;
    el('run').disabled = el('step').disabled = true;
    el('status').textContent = 'Running';
    run();
  };
  el('pause').onclick = pause;
  el('step').onclick = () => advance(Number(el('budget').value));
  el('save').onclick = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(current.trace())], { type: 'application/json' }));
    link.download = 'aura-firmware-trace.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  async function load(name, read) {
    pause();
    el('status').textContent = 'Loading…';
    el('error').textContent = '';
    const groups = ['controls', 'ports', 'analog'];
    for (const id of ['sources', ...groups]) el(id).disabled = true;
    try {
      const hex = await read();
      checkSize(hex.length);
      current = session(create(hex, avr), name);
      displayed = undefined;
      el('name').textContent = name;
      for (const button of document.querySelectorAll('#ports button')) level(button, false);
      for (const slider of document.querySelectorAll('#analog input')) {
        slider.value = 0;
        slider.oninput();
      }
      render();
    } catch (error) {
      el('error').textContent = error.message;
    } finally {
      el('sources').disabled = false;
      for (const id of groups) el(id).disabled = !current;
      pause();
    }
  }
  for (const id of ['blink', 'io']) {
    el(id).onclick = () => load(id + '.hex', () => fixture(id + '.hex'));
  }
  el('file').onchange = event => {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';
    load(file.name, () => {
      checkSize(file.size);
      return file.text();
    });
  };
  el('sources').disabled = false;
  pause();
}

if (typeof document !== 'undefined') start();
