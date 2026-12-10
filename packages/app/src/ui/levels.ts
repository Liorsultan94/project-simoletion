export type LevelTone = 'ok' | 'warn' | 'bad';

/** Battery colour: orange from 30% down, red below 15%. */
export function batteryTone(soc: number): LevelTone {
  const pct = Math.round(soc * 100);
  if (pct < 15) return 'bad';
  if (pct <= 30) return 'warn';
  return 'ok';
}

/** Paint tank colour: orange from 20% of the tank down, red at 5% and below. */
export function tankTone(fraction: number): LevelTone {
  if (fraction <= 0.05) return 'bad';
  if (fraction <= 0.2) return 'warn';
  return 'ok';
}
