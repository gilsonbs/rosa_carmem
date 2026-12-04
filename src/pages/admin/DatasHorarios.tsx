import { useState } from 'react'
import toast from 'react-hot-toast'
import { CalendarOff, Clock, Plus, Trash2, X } from 'lucide-react'
import { useDeliveryClosures } from '@/hooks/useDeliveryClosures'
import { useDeliveryTimes } from '@/hooks/useDeliveryTimes'
import { isValidTime } from '@/utils/deliveryTimes'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { formatIsoDate, getTodayIso } from '@/utils/format'
import type { DeliveryClosureRule } from '@/utils/deliveryClosures'

const inputClasses =
  'rounded-lg border border-blush/60 px-3 py-2 font-body text-sm text-texto focus:outline-none focus:ring-2 focus:ring-rosa/40 focus:border-rosa'

function describe(rule: DeliveryClosureRule, allTimes: string[]): string {
  if (rule.mode === 'closed') return 'Sem entregas o dia todo'
  const hidden = allTimes.filter((t) => t > (rule.last_time ?? ''))
  return `Entregas só até ${rule.last_time}${hidden.length ? ` (some a partir de ${hidden[0]})` : ''}`
}

export function DatasHorarios() {
  const { rules, loading, saving, saveRules } = useDeliveryClosures()
  const { times, loading: timesLoading, saving: timesSaving, saveTimes } = useDeliveryTimes()
  const [newTime, setNewTime] = useState('')
  const today = getTodayIso()

  const [date, setDate] = useState('')
  const [mode, setMode] = useState<'closed' | 'cutoff'>('closed')
  const [lastTime, setLastTime] = useState('')
  const [note, setNote] = useState('')

  // Horário exibido no seletor de limite (e salvo se o usuário não mexer nele).
  const cutoffChoice = times.includes(lastTime) ? lastTime : (times[Math.max(0, times.length - 3)] ?? '')

  const upcoming = rules.filter((r) => r.date >= today)
  const past = rules.filter((r) => r.date < today)

  async function addTime() {
    if (!isValidTime(newTime)) {
      toast.error('Informe um horário válido')
      return
    }
    if (times.includes(newTime)) {
      toast.error('Esse horário já existe')
      return
    }
    try {
      await saveTimes([...times, newTime])
      toast.success('Horário adicionado')
      setNewTime('')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao salvar')
    }
  }

  async function removeTime(time: string) {
    if (times.length <= 1) {
      toast.error('Mantenha pelo menos um horário')
      return
    }
    try {
      await saveTimes(times.filter((t) => t !== time))
      toast.success('Horário removido')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Erro ao remover')
    }
  }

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
      ...(mode === 'cutoff' ? { last_time: cutoffChoice } : {}),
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
        Defina os horários de entrega e feche dias inteiros (ex.: Natal) ou limite o último horário de
        um dia. O cliente não vê as opções fechadas no checkout.
      </p>

      <Card className="p-5 mb-6">
        <div className="flex items-center gap-2 mb-1">
          <Clock className="text-rosa" size={18} />
          <h2 className="font-subtitle text-sm font-medium text-texto">Horários de entrega</h2>
        </div>
        <p className="font-body text-xs text-texto/50 mb-4">
          Horários oferecidos ao cliente em dias normais. O último horário também define até quando
          dá para pedir para entrega no mesmo dia (3 horas de antecedência).
        </p>
        <div className="flex flex-wrap gap-2 mb-4">
          {timesLoading ? (
            <span className="font-body text-sm text-texto/50">Carregando...</span>
          ) : (
            times.map((t) => (
              <span
                key={t}
                className="inline-flex items-center gap-1.5 rounded-full bg-blush/50 pl-3 pr-1.5 py-1 font-subtitle text-sm text-rosa"
              >
                {t}
                <button
                  type="button"
                  onClick={() => removeTime(t)}
                  disabled={timesSaving || times.length <= 1}
                  aria-label={`Remover horário ${t}`}
                  className="rounded-full p-0.5 hover:bg-rosa/20 disabled:opacity-40"
                >
                  <X size={14} />
                </button>
              </span>
            ))
          )}
        </div>
        <div className="flex items-center gap-2">
          <input
            type="time"
            step={900}
            value={newTime}
            onChange={(e) => setNewTime(e.target.value)}
            aria-label="Novo horário de entrega"
            className={inputClasses}
          />
          <Button onClick={addTime} disabled={timesSaving || timesLoading} size="sm">
            <span className="inline-flex items-center gap-1.5">
              <Plus size={14} /> Adicionar horário
            </span>
          </Button>
        </div>
      </Card>

      <Card className="p-5 mb-6">
        <h2 className="font-subtitle text-sm font-medium text-texto mb-4">Datas especiais: nova regra</h2>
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
                value={cutoffChoice}
                onChange={(e) => setLastTime(e.target.value)}
                className={inputClasses}
              >
                {times.slice(0, -1).map((t) => (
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
                  <p className="font-body text-xs text-texto/60">{describe(rule, times)}</p>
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
