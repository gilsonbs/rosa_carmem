import { useEffect, useRef, useState } from 'react'
import { Copy, Check, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { Button } from '@/components/ui/Button'

interface PixData {
  payment_id: number
  qr_code: string
  qr_code_base64: string
  expires_at: string
}

interface Props {
  orderId: string
  amount: number
  onPaid: (paymentId: string) => void
}

const POLL_INTERVAL_MS = 4000

export function PixPayment({ orderId, amount, onPaid }: Props) {
  const [pix, setPix] = useState<PixData | null>(null)
  const [loading, setLoading] = useState(false)
  const [copied, setCopied] = useState(false)
  const onPaidRef = useRef(onPaid)
  onPaidRef.current = onPaid

  async function generate() {
    setLoading(true)
    try {
      const response = await fetch('/api/checkout/pix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_id: orderId }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok) throw new Error(body?.error ?? 'Erro ao gerar o Pix')
      setPix(body as PixData)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Erro ao gerar o Pix')
    } finally {
      setLoading(false)
    }
  }

  // Enquanto o QR Code estiver na tela, pergunta ao servidor se já foi pago.
  useEffect(() => {
    if (!pix) return
    let active = true

    const timer = setInterval(async () => {
      try {
        const response = await fetch(
          `/api/checkout/payment-status?order_id=${encodeURIComponent(orderId)}`,
        )
        if (!response.ok) return
        const data = (await response.json()) as { status: string; payment_id: string | null }
        if (active && data.status === 'approved' && data.payment_id) {
          clearInterval(timer)
          onPaidRef.current(data.payment_id)
        }
      } catch {
        // instabilidade de rede — tenta de novo no próximo ciclo
      }
    }, POLL_INTERVAL_MS)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [pix, orderId])

  async function copyCode() {
    if (!pix) return
    try {
      await navigator.clipboard.writeText(pix.qr_code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      toast.error('Não foi possível copiar. Selecione o código e copie manualmente.')
    }
  }

  if (!pix) {
    return (
      <div className="text-center">
        <p className="font-body text-texto/70 mb-1">Pague com Pix de forma rápida e segura.</p>
        <p className="font-body text-texto/50 text-sm mb-6">
          Total: R$ {amount.toFixed(2).replace('.', ',')}
        </p>
        <Button onClick={generate} size="lg" className="w-full" disabled={loading}>
          {loading ? 'Gerando QR Code...' : 'Gerar QR Code Pix'}
        </Button>
      </div>
    )
  }

  return (
    <div className="text-center">
      <p className="font-body text-texto/70 mb-4">
        Abra o app do seu banco e escaneie o QR Code para pagar.
      </p>
      <img
        src={`data:image/png;base64,${pix.qr_code_base64}`}
        alt="QR Code Pix"
        className="mx-auto w-56 h-56 rounded-xl bg-white p-2"
      />
      <p className="font-body text-texto/60 text-sm mt-4 mb-2">Ou use o Pix copia e cola:</p>
      <textarea
        readOnly
        value={pix.qr_code}
        rows={3}
        onFocus={(e) => e.currentTarget.select()}
        className="w-full rounded-lg border border-blush/40 bg-white/70 p-2 text-xs text-texto/70 resize-none"
      />
      <Button onClick={copyCode} variant="secondary" className="w-full mt-2">
        {copied ? (
          <span className="inline-flex items-center gap-2"><Check size={16} /> Código copiado</span>
        ) : (
          <span className="inline-flex items-center gap-2"><Copy size={16} /> Copiar código Pix</span>
        )}
      </Button>
      <p className="flex items-center justify-center gap-2 font-body text-texto/50 text-sm mt-5">
        <Loader2 size={14} className="animate-spin" /> Aguardando confirmação do pagamento…
      </p>
    </div>
  )
}
