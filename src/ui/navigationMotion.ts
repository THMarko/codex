export function clamp(value: number, low: number, high: number) {
  return Math.min(high, Math.max(low, value));
}

export function gestureAxis(dx: number, dy: number) {
  const horizontal = Math.abs(dx);
  const vertical = Math.abs(dy);
  if (horizontal >= 8 && horizontal > vertical * 1.25) return 'horizontal';
  if (vertical >= 8 && vertical > horizontal) return 'vertical';
  return 'pending';
}

export function tabPosition(pointer: number, start: number, grabOffset: number, last: number) {
  const grip = Math.max(0, 1 - Math.abs(pointer - start) / .7);
  const position = pointer + grabOffset * grip;
  const edge = clamp(position, 0, last);
  const excess = position - edge;
  return edge + .22 * excess / (.36 + Math.abs(excess));
}

export function lensGeometry(position: number, stretch: number, last: number) {
  const width = 1 + stretch;
  const inset = stretch / 2;
  const left = clamp(position, inset, last - inset);
  return { left, width };
}

export function lensCoverage(left: number, width: number, index: number) {
  const center = left + .5;
  return clamp(Math.min(center + width / 2, index + 1) - Math.max(center - width / 2, index), 0, 1);
}

export function lensSettleStretch(previous: number, distance: number, elapsed: number) {
  const progress = clamp(elapsed / .24, 0, 1);
  const amplitude = Math.min(.14, Math.abs(distance) * .09);
  const pulse = Math.sin(2 * Math.PI * progress) * Math.sin(Math.PI * progress);
  return clamp(springPosition(previous, 0, 0, elapsed) + amplitude * pulse, -.14, .16);
}

// Position of an underdamped spring, evaluated at elapsed seconds.
const frequency = 23;
const decay = frequency * .76;
const oscillation = Math.sqrt(frequency ** 2 - decay ** 2);

export function springPosition(from: number, to: number, speed: number, elapsed: number) {
  const displacement = from - to;
  return to + Math.exp(-decay * elapsed) * (
    displacement * Math.cos(oscillation * elapsed)
    + (speed + decay * displacement) / oscillation * Math.sin(oscillation * elapsed)
  );
}
