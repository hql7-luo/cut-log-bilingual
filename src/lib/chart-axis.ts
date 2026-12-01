// Display steps keep axes readable and leave the measurements unchanged.
export function chartAxis(low: number, high: number, minimum = 1, intervals = 4) {
  const targetStep = Math.max(minimum, (high - low) / intervals);
  const scale = 10 ** Math.floor(Math.log10(targetStep));
  const steps = [1, 2, 2.5, 5, 10].map((factor) => factor * scale);
  const step = steps.find((value) => value >= targetStep && (minimum < 1 || Number.isInteger(value))) ?? scale * 10;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.max(first + 1, Math.ceil(high / step - 1e-9));
  const ticks = Array.from({ length: last - first + 1 }, (_, index) => Number(((first + index) * step).toFixed(6)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}
