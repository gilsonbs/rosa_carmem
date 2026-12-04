import { supabaseAdmin } from './supabase'

/**
 * Regras de fechamento de entrega (settings.delivery_closures), configuradas no
 * admin. Cópia da lógica de src/utils/deliveryClosures.ts — mantenha iguais.
 */
interface ClosureRule {
  date: string
  mode: 'closed' | 'cutoff'
  last_time?: string
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/

function parseRules(value: unknown): ClosureRule[] {
  const raw = (value as { rules?: unknown } | null)?.rules
  if (!Array.isArray(raw)) return []

  const rules: ClosureRule[] = []
  for (const item of raw) {
    const r = item as Partial<ClosureRule> | null
    if (!r || typeof r.date !== 'string' || !DATE_RE.test(r.date)) continue
    if (r.mode === 'closed') rules.push({ date: r.date, mode: 'closed' })
    else if (r.mode === 'cutoff' && typeof r.last_time === 'string' && TIME_RE.test(r.last_time)) {
      rules.push({ date: r.date, mode: 'cutoff', last_time: r.last_time })
    }
  }
  return rules
}

/**
 * Retorna uma mensagem de erro se a data/horário estiver fechada, ou null se
 * estiver liberada. Se as regras não puderem ser lidas, libera (não derruba
 * vendas por falha de leitura de configuração).
 */
export async function checkDeliverySlot(date: string, time: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('settings')
    .select('value')
    .eq('key', 'delivery_closures')
    .maybeSingle()

  if (error || !data) return null

  const rule = parseRules(data.value).find((r) => r.date === date)
  if (!rule) return null

  const hhmm = time.slice(0, 5)
  if (rule.mode === 'closed') return 'Não realizamos entregas nessa data. Escolha outro dia.'
  if (rule.mode === 'cutoff' && hhmm > (rule.last_time ?? '23:59')) {
    return `Nesse dia as entregas são até ${rule.last_time}. Escolha um horário anterior.`
  }
  return null
}
