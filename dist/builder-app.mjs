import { flightURL, instruments, mountingPlan, mounts } from "./builder-render.mjs";

const el = id => document.getElementById(id);

function start({ CATALOG, EMPTY_BUILD, DEFAULT_BUILD, deriveBuild, serializeBuild, deserializeBuild }) {
  const keys = ["frame", ...mounts, "battery", "controller"];
  const buttons = document.querySelectorAll("[data-slot]");
  let current;

  for (const key of keys) {
    const choices = CATALOG[mounts.includes(key) ? "rotor" : key];
    el(key).add(new Option("Empty", ""));
    for (const part of choices) {
      el(key).add(new Option(part.name + " · " + part.mass + " kg", part.id));
    }
    el(key).onchange = refresh;
  }
  for (const button of buttons) {
    button.onclick = () => el(button.dataset.slot).focus();
  }
  el("payload").oninput = refresh;

  function load(build) {
    for (const key of keys) {
      const index = mounts.indexOf(key);
      el(key).value = (index < 0 ? build[key] : build.rotors[index]) ?? "";
    }
    el("payload").value = build.payloadMass;
    refresh();
  }

  function refresh() {
    current = null;
    el("save").disabled = el("launch").disabled = true;
    el("message").textContent = "";
    el("issues").replaceChildren();
    el("parts").replaceChildren();
    const selected = key => el(key).value || null;
    const valid = el("payload").validity.valid;
    const build = {
      frame: selected("frame"), rotors: mounts.map(selected),
      battery: selected("battery"), controller: selected("controller"),
      payloadMass: valid ? el("payload").valueAsNumber : 0,
    };
    const slots = mountingPlan(build, CATALOG);
    if (!valid) slots.payload = "Invalid";
    for (const button of buttons) {
      const key = button.dataset.slot;
      button.classList.toggle("empty", !slots[key]);
      button.textContent = key + " · " + (slots[key] ?? "Empty");
    }
    const frame = CATALOG.frame.find(part => part.id === build.frame);
    el("plan").classList.toggle("mounted", !!frame);
    el("geometry").textContent = frame
      ? "Arm length " + frame.arm + " m · Clearance " + frame.clearance + " m"
      : "Reserved slots only. Without a frame all rotors sit at the origin.";
    el("status").classList.remove("ready");
    if (!valid) {
      el("status").textContent = "Enter a payload from 0 to 5 kg.";
      for (const id of ["mass", "ratio", "hover", "energy"]) el(id).textContent = "—";
      return;
    }
    current = deriveBuild(build);
    el("status").textContent = current.ready ? "Ready to launch" : "Assembly incomplete";
    el("status").classList.toggle("ready", current.ready);
    for (const [id, value] of Object.entries(instruments(current))) el(id).textContent = value;
    for (const issue of [...current.errors, ...current.warnings.map(w => "Warning · " + w)]) {
      const item = document.createElement("li");
      item.textContent = issue;
      el("issues").append(item);
    }
    for (const part of current.components) {
      const label = document.createElement("dt");
      const value = document.createElement("dd");
      label.textContent = part.slot + " · " + part.name;
      value.textContent = part.mass + " kg";
      el("parts").append(label, value);
    }
    el("save").disabled = false;
    el("launch").disabled = !flightURL(current);
  }

  el("blank").onclick = () => load(EMPTY_BUILD);
  el("trainer").onclick = () => load(DEFAULT_BUILD);
  el("launch").onclick = () => {
    const url = current && flightURL(current);
    if (url) location.assign(url);
  };
  el("save").onclick = () => {
    const link = document.createElement("a");
    const json = serializeBuild(current.build);
    link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    link.download = "aura-build.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  el("open").onclick = () => el("file").click();
  el("file").onchange = async event => {
    const [file] = event.target.files;
    if (!file) return;
    event.target.value = "";
    try {
      if (file.size > 65536) throw new Error("Build file exceeds 64 KiB.");
      load(deserializeBuild(await file.text()));
    } catch (error) {
      el("message").textContent = "Could not open build. " + error.message;
    }
  };
  load(EMPTY_BUILD);
}

import("./hardware.mjs").then(start).catch(error => {
  el("status").textContent = "Hardware catalog unavailable.";
  el("message").textContent = error.message;
  document.querySelectorAll("button, select, input").forEach(control => control.disabled = true);
});
