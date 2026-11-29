export function cashFlowScale(peak, trough = 0) {
  const step = 20_000;
  const max = Math.max(5 * step, Math.ceil(peak / step) * step);
  const min = Math.min(0, Math.floor(trough / step) * step);
  const ticks = Array.from({ length: 5 }, (_, index) => max - (4 - index) * step);
  return { min, max, ticks: min < 0 ? [min, ...ticks] : ticks };
}
