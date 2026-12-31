export const mounts = ["FL", "FR", "RR", "RL"];

export function flightURL(result) {
  if (!result.ready || !result.config) return null;
  return "./quad.html?" + new URLSearchParams(Object.entries(result.config));
}

export function instruments(result) {
  const { totalMass, thrustToWeight, hoverCommand, voltage, batteryWh } = result;
  return {
    mass: Number(totalMass.toPrecision(10)) + " kg",
    ratio: thrustToWeight == null ? "—" : thrustToWeight.toFixed(2) + "×",
    hover: hoverCommand == null ? "—" : (100 * hoverCommand).toFixed(1) + "%",
    energy: voltage == null ? "—" : voltage + " V · " + batteryWh + " Wh",
  };
}

export function mountingPlan(build, catalog) {
  const slots = {};
  for (const key of ["frame", "battery", "controller"]) {
    slots[key] = catalog[key].find(part => part.id === build[key])?.name;
  }
  mounts.forEach((key, index) => {
    slots[key] = catalog.rotor.find(part => part.id === build.rotors[index])?.name;
  });
  slots.payload = build.payloadMass ? build.payloadMass + " kg" : undefined;
  return slots;
}
