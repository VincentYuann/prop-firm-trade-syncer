export interface ChicagoDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function getChicagoParts(epochMs: number): ChicagoDateParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(epochMs));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const rawHour = get('hour');
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: get('minute'),
    second: get('second'),
  };
}

export function getNext1700CtEpochMs(nowMs = Date.now()): number {
  for (let dayOffset = 0; dayOffset <= 1; dayOffset++) {
    const ref = getChicagoParts(nowMs + dayOffset * 24 * 60 * 60_000);
    const guessUtc = Date.UTC(ref.year, ref.month - 1, ref.day, 23, 0, 0);
    const atGuess = getChicagoParts(guessUtc);
    const deltaMs =
      (17 - atGuess.hour) * 3_600_000 - atGuess.minute * 60_000 - atGuess.second * 1_000;
    const target = guessUtc + deltaMs;
    if (target > nowMs) return target;
  }
  return nowMs + 24 * 60 * 60_000;
}
