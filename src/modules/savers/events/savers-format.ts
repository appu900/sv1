/** Formatting for pushes and emails. Locale en-AU (launch market); times always in the shop's timezone. */

export function formatMoney(minor: number | null | undefined, currency: string | null | undefined): string {
  const value = (minor ?? 0) / 100;
  try {
    return new Intl.NumberFormat('en-AU', { style: 'currency', currency: currency || 'AUD' }).format(value);
  } catch {
    return `${(currency || 'AUD').toUpperCase()} ${value.toFixed(2)}`;
  }
}

function parts(date: Date, timeZone: string, opts: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat('en-AU', { timeZone, ...opts }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', ...opts }).format(date);
  }
}

/** "3:00 pm" */
export function formatTime(date: Date, timeZone: string): string {
  return parts(date, timeZone, { hour: 'numeric', minute: '2-digit', hour12: true })
    .replace(/\s?([ap])\.?m\.?/i, ' $1m')
    .toLowerCase();
}

/** "Sat 30 Nov" */
export function formatDay(date: Date, timeZone: string): string {
  return parts(date, timeZone, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

/** "Sat 30 Nov, 3:00 pm – 5:00 pm" (end day added when the window crosses midnight). */
export function formatWindow(start: Date, end: Date, timeZone: string): string {
  const sameDay = formatDay(start, timeZone) === formatDay(end, timeZone);
  const endText = sameDay ? formatTime(end, timeZone) : `${formatDay(end, timeZone)}, ${formatTime(end, timeZone)}`;
  return `${formatDay(start, timeZone)}, ${formatTime(start, timeZone)} – ${endText}`;
}

/** "51 824 753 556" */
export function formatAbn(abn: string | null | undefined): string | null {
  const digits = (abn ?? '').replace(/\D/g, '');
  if (digits.length !== 11) return abn?.trim() || null;
  return `${digits.slice(0, 2)} ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
}

/** Push bodies stay short (iOS shows ~178 chars). */
export function clip(text: string, max = 170): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
