import { useState } from 'react'
import toast from 'react-hot-toast'
import { CalendarOff, Plus, Trash2 } from 'lucide-react'
import { useDeliveryClosures } from '@/hooks/useDeliveryClosures'
import { DELIVERY_TIME_OPTIONS } from '@/hooks/useCheckout'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { formatIsoDate, getTodayIso } from '@/utils/format'
import type { DeliveryClosureRule } from '@/utils/deliveryClosures'

const inputClasses =
  'rounded-lg border border-blush/60 px-3 py-2 font-body text-sm text-texto focus:outline-none focus:ring-2 focus:ring-rosa/40 focus:border-rosa'

function describe(rule: DeliveryClosureRule): string {
  if (rule.mode === 'closed') return 'Sem entregas o dia todo'
  const hidden = DELIVERY_TIME_OPTIONS.filter((t) => t > (rule.last_time ?? ''))
  return `Entregas só até ${rule.last_time}${hidden.length ? ` (some a partir de ${hidden[0]})` : ''}`
}

export function DatasHorarios() {
  const { rules, loading, saving, saveRules } = useDeliveryClosures()
  const today = getTodayIso()

  const [date, setDate] = useState('')
  const [mode, setMode] = useState<'closed' | 'cutoff'>('closed')
  const [lastTime, setLastTime] = useState('14:00')
  const [note, setNote] = useState('')

  const upcoming = rules.filter((r) => r.date >= today)
  const past = rules.filter((r) => r.date < today)

  async function addRule() {
    if (!date) {
      toast.error('Escolha a data')
      return
    }
    if (date < today) {
      toast.error('A data já passou')
      return
    }
    const rule: DeliveryClosureRule = {
      date,
      mode,
      ...(mode === 'cutoff' ? { last_time: lastTime } : {}),
      ...(note.trim() ? { note: note.trim() } : {}),
    }
    try {
      // uma regra por dia: a nova substitui a anterior da mesma data
      await saveRules([...rules.filter((r) => r.date !== date), rule])
      toast.success('Regra salva')
      setDate('')
      setNote('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar')
    }
  }

  async function removeRule(target: DeliveryClosureRule) {
    try {
      await saveRules(rules.filter((r) => r.date !== target.date))
      toast.success('Regra removida')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover')
    }
  }

  async function clearPast() {
    try {
      await saveRules(upcoming)
      toast.success('Regras antigas removidas')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover')
    }
  }

  return (
    <div className="max-w-2xl">
      <div className="flex items-center gap-3 mb-2">
        <CalendarOff className="text-rosa" size={26} />
        <h1 className="font-title text-3xl text-texto">Datas e horários</h1>
      </div>
      <p className="font-body text-sm text-texto/60 mb-6">
        Feche dias inteiros (ex.: Natal) ou limite o último horário de entrega de um dia. O cliente
        não vê as opções fechadas no checkout.
      </p>

      <Card className="p-5 mb-6">
        <h2 className="font-subtitle text-sm font-medium text-texto mb-4">Nova regra</h2>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="closure-date" className="font-subtitle text-sm text-texto/80">
              Data
            </label>
            <input
              id="closure-date"
              type="date"
              min={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={inputClasses}
            />
          </div>

          <div className="flex flex-col gap-2">
            <label className="flex items-center gap-2 font-body text-sm text-texto">
              <input
                type="radio"
                name="closure-mode"
                checked={mode === 'closed'}
                onChange={() => setMode('closed')}
                className="accent-rosa"
              />
              Não faremos entregas neste dia
            </label>
            <label className="flex items-center gap-2 font-body text-sm text-texto">
              <input
                type="radio"
                name="closure-mode"
                checked={mode === 'cutoff'}
                onChange={() => setMode('cutoff')}
                className="accent-rosa"
              />
              Entregas somente até um horário
            </label>
          </div>

          {mode === 'cutoff' && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="closure-time" className="font-subtitle text-sm text-texto/80">
                Último horário de entrega disponível
              </label>
              <select
                id="closure-time"
                value={lastTime}
                onChange={(e) => setLastTime(e.target.value)}
                className={inputClasses}
              >
                {DELIVERY_TIME_OPTIONS.slice(0, -1).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <p className="font-body text-xs text-texto/50">
                Os horários depois desse não aparecem para o cliente.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="closure-note" className="font-subtitle text-sm text-texto/80">
              Motivo <span className="text-texto/40 font-normal">(opcional, só você vê)</span>
            </label>
            <input
              id="closure-note"
              type="text"
              placeholder="Ex.: Natal"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={inputClasses}
            />
          </div>

          <Button onClick={addRule} disabled={saving || loading} className="self-start">
            <span className="inline-flex items-center gap-2">
              <Plus size={16} /> Adicionar regra
            </span>
          </Button>
        </div>
      </Card>

      <h2 className="font-subtitle text-sm font-medium text-texto mb-3">Próximas regras</h2>
      {loading ? (
        <p className="font-body text-sm text-texto/50">Carregando...</p>
      ) : upcoming.length === 0 ? (
        <p className="font-body text-sm text-texto/50">Nenhuma regra. Todas as datas estão liberadas.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {upcoming.map((rule) => (
            <li key={rule.date}>
              <Card className="flex items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-subtitle text-sm font-medium text-texto">
                    {formatIsoDate(rule.date, 'dd/MM/yyyy (EEEE)')}
                    {rule.note && <span className="text-texto/50 font-normal"> · {rule.note}</span>}
                  </p>
                  <p className="font-body text-xs text-texto/60">{describe(rule)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => removeRule(rule)}
                  disabled={saving}
                  aria-label={`Remover regra de ${formatIsoDate(rule.date)}`}
                  className="p-2 rounded-lg text-texto/40 hover:text-red-500 hover:bg-red-50 disabled:opacity-50"
                >
                  <Trash2 size={16} />
                </button>
              </Card>
            </li>
          ))}
        </ul>
      )}

      {past.length > 0 && (
        <button
          type="button"
          onClick={clearPast}
          disabled={saving}
          className="mt-4 font-body text-xs text-texto/50 hover:text-texto underline"
        >
          Limpar {past.length} regra{past.length > 1 ? 's' : ''} de datas passadas
        </button>
      )}
    </div>
  )
}
