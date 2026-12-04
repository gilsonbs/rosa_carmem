import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  DELIVERY_CLOSURES_KEY,
  normalizeClosureRules,
  type DeliveryClosureRule,
} from '@/utils/deliveryClosures'

/** Regras de fechamento de datas/horários de entrega (settings.delivery_closures). */
export function useDeliveryClosures() {
  const [rules, setRules] = useState<DeliveryClosureRule[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', DELIVERY_CLOSURES_KEY)
        .maybeSingle()
      setRules(normalizeClosureRules(data?.value))
    } catch {
      // sem regras = tudo liberado
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function saveRules(next: DeliveryClosureRule[]) {
    setSaving(true)
    try {
      const sorted = [...next].sort((a, b) => a.date.localeCompare(b.date))
      const { data, error } = await supabase
        .from('settings')
        .upsert({ key: DELIVERY_CLOSURES_KEY, value: { rules: sorted } }, { onConflict: 'key' })
        .select()
      if (error) throw error
      if (!data || data.length === 0) throw new Error('Sem permissão para salvar')
      setRules(sorted)
    } finally {
      setSaving(false)
    }
  }

  return { rules, loading, saving, saveRules }
}
