/** Horários de entrega oferecidos em dias normais, editáveis no admin (Datas e horários). */
export const DEFAULT_DELIVERY_TIMES = ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00']

export const DELIVERY_TIMES_KEY = 'delivery_times'

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function isValidTime(value: string): boolean {
  return TIME_RE.test(value)
}

/** Lê o JSON salvo em `settings`; sem nada válido, volta ao padrão. */
export function normalizeDeliveryTimes(value: unknown): string[] {
  const raw = (value as { times?: unknown } | null)?.times
  if (!Array.isArray(raw)) return DEFAULT_DELIVERY_TIMES

  const times = [...new Set(raw.filter((t): t is string => typeof t === 'string' && isValidTime(t)))].sort()
  return times.length > 0 ? times : DEFAULT_DELIVERY_TIMES
}
