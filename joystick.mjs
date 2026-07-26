export function radialToAxes(angle, distance) {
  if (!Number.isFinite(angle) || !Number.isFinite(distance)) {
    return { x: 0, y: 0 };
  }

  // Work Louder normalizes one clockwise revolution to 0...1:
  // 0=right, 0.25=down, 0.5=left, 0.75=up. Older firmware may use degrees.
  const radians =
    Math.abs(angle) <= 1.5 ? angle * 2 * Math.PI : (angle * Math.PI) / 180;
  const magnitude = Math.max(0, Math.min(1, distance));
  return {
    x: Math.cos(radians) * magnitude,
    y: Math.sin(radians) * magnitude,
  };
}

export function shouldResetStaleInput({
  active,
  lastInputTime,
  now,
  timeoutMs,
}) {
  return active && now - lastInputTime > timeoutMs;
}
