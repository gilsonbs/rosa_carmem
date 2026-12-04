/**
 * Regras de fechamento de entrega, configuradas no admin (tela "Datas e horários").
 *
 * - `closed`: não há entregas naquele dia.
 * - `cutoff`: há entregas, mas só até `last_time` (inclusive). Horários depois
 *   dele deixam de aparecer para o cliente.
 *
 * A mesma lógica existe em server/lib/deliveryClosures.ts (o servidor revalida
 * o pedido); mantenha as duas iguais.
 */
export interface DeliveryClosureRule {
  /** Data no formato "YYYY-MM-DD". */
  date: string
  mode: 'closed' | 'cutoff'
  /** Último horário disponível ("HH:MM"), só para mode = 'cutoff'. */
  last_time?: string
  /** Motivo (ex.: "Natal"), só para o admin. */
  note?: string
}

export const DELIVERY_CLOSURES_KEY = 'delivery_closures'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/

/** Lê o JSON salvo em `settings` ignorando qualquer item mal formado. */
export function normalizeClosureRules(value: unknown): DeliveryClosureRule[] {
  const raw = (value as { rules?: unknown } | null)?.rules
  if (!Array.isArray(raw)) return []

  const rules: DeliveryClosureRule[] = []
  for (const item of raw) {
    const r = item as Partial<DeliveryClosureRule> | null
    if (!r || typeof r.date !== 'string' || !DATE_RE.test(r.date)) continue
    if (r.mode === 'closed') {
      rules.push({ date: r.date, mode: 'closed', note: r.note?.trim() || undefined })
    } else if (r.mode === 'cutoff' && typeof r.last_time === 'string' && TIME_RE.test(r.last_time)) {
      rules.push({ date: r.date, mode: 'cutoff', last_time: r.last_time, note: r.note?.trim() || undefined })
    }
  }
  return rules.sort((a, b) => a.date.localeCompare(b.date))
}

/** Horários (de `times`) que continuam disponíveis em `isoDate` segundo as regras. */
export function filterTimesByClosures(
  rules: DeliveryClosureRule[],
  isoDate: string,
  times: string[],
): string[] {
  const rule = rules.find((r) => r.date === isoDate)
  if (!rule) return times
  if (rule.mode === 'closed') return []
  return times.filter((t) => t <= (rule.last_time ?? '23:59'))
}

/** A combinação data + horário é permitida pelas regras? */
export function isDeliveryAllowed(
  rules: DeliveryClosureRule[],
  isoDate: string,
  time: string,
): boolean {
  return filterTimesByClosures(rules, isoDate, [time]).length > 0
}
