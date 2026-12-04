import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import {
  DEFAULT_DELIVERY_TIMES,
  DELIVERY_TIMES_KEY,
  normalizeDeliveryTimes,
} from '@/utils/deliveryTimes'

/** Horários de entrega de dias normais (settings.delivery_times). */
export function useDeliveryTimes() {
  const [times, setTimes] = useState<string[]>(DEFAULT_DELIVERY_TIMES)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await supabase
        .from('settings')
        .select('value')
        .eq('key', DELIVERY_TIMES_KEY)
        .maybeSingle()
      setTimes(normalizeDeliveryTimes(data?.value))
    } catch {
      // falha de leitura: mantém o padrão
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function saveTimes(next: string[]) {
    const normalized = normalizeDeliveryTimes({ times: next })
    if (next.length === 0) throw new Error('Mantenha pelo menos um horário')
    setSaving(true)
    try {
      const { data, error } = await supabase
        .from('settings')
        .upsert({ key: DELIVERY_TIMES_KEY, value: { times: normalized } }, { onConflict: 'key' })
        .select()
      if (error) throw error
      if (!data || data.length === 0) throw new Error('Sem permissão para salvar')
      setTimes(normalized)
    } finally {
      setSaving(false)
    }
  }

  return { times, loading, saving, saveTimes }
}
