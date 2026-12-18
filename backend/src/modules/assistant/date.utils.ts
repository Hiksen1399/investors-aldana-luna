/** Utilidades de fecha en la zona horaria del usuario (SPEC-002, RNF-07). */

function offsetFor(timeZone: string, at: Date) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT';
    const match = /GMT([+-]\d{2}):?(\d{2})?/.exec(name);
    return match ? `${match[1]}:${match[2] ?? '00'}` : '+00:00';
  } catch {
    return '+00:00';
  }
}

/**
 * Convierte la fecha que propone el modelo a ISO-8601 con zona.
 * - `YYYY-MM-DD` → 12:00 hora local del usuario (evita que cambie de día al pasar a UTC).
 * - `YYYY-MM-DDTHH:mm[:ss]` sin zona → hora local del usuario.
 * - Con zona (`Z` o `±HH:MM`) → se respeta.
 */
export function toZonedIso(value: string, timeZone: string): string | null {
  const trimmed = value.trim();
  const dateOnly = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  const localDateTime = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/.exec(trimmed);
  let candidate: string;
  if (dateOnly) {
    candidate = `${dateOnly[1]}T12:00:00${offsetFor(timeZone, new Date(`${dateOnly[1]}T12:00:00Z`))}`;
  } else if (localDateTime) {
    candidate = `${localDateTime[1]}T${localDateTime[2]}${localDateTime[3] ?? ':00'}${offsetFor(timeZone, new Date(`${localDateTime[1]}T12:00:00Z`))}`;
  } else {
    candidate = trimmed;
  }
  const date = new Date(candidate);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Fecha (YYYY-MM-DD) de un instante en la zona del usuario. */
export function localDate(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/** Descripción legible de "ahora" para las instrucciones del modelo. */
export function describeNow(at: Date, timeZone: string): string {
  try {
    const text = new Intl.DateTimeFormat('es-CO', { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(at);
    return `${text} (${localDate(at, timeZone)}, zona ${timeZone})`;
  } catch {
    return at.toISOString();
  }
}
