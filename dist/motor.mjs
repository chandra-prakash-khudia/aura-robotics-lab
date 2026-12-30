// Acceleration-limited wheel velocities; metres, seconds, clockwise radians.
export function advanceWheels(previousLeft, previousRight, targetV, targetOmega, dt,
  {wheelbase = .46, maxWheelSpeed = 4.5, maxWheelAccel = 2.5} = {}) {
  if (![previousLeft, previousRight, targetV, targetOmega, dt, wheelbase,
    maxWheelSpeed, maxWheelAccel].every(Number.isFinite) ||
    dt < 0 || wheelbase <= 0 || maxWheelSpeed <= 0 || maxWheelAccel <= 0)
    throw new RangeError('Invalid drivetrain state or limits');
  let l = targetV + targetOmega * wheelbase / 2;
  let r = targetV - targetOmega * wheelbase / 2;
  if (!Number.isFinite(l) || !Number.isFinite(r)) throw new RangeError('Wheel command overflow');
  const scale = Math.max(1, Math.abs(l) / maxWheelSpeed, Math.abs(r) / maxWheelSpeed);
  l /= scale; r /= scale;
  const delta = maxWheelAccel * dt;
  const approach = (prev, target) => prev + Math.sign(target-prev) * Math.min(Math.abs(target-prev), delta);
  const left = approach(previousLeft, l), right = approach(previousRight, r);
  return {left, right, v:(left+right)/2, omega:(left-right)/wheelbase};
}
