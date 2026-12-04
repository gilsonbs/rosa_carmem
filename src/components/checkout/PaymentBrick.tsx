import { useCallback, useMemo, useRef, useState } from 'react'
import type { ComponentProps, SyntheticEvent } from 'react'
import { initMercadoPago, CardPayment, Payment } from '@mercadopago/sdk-react'
import { MERCADOPAGO_PUBLIC_KEY } from '@/lib/mercadopago'

const frontendUrl = window.location.origin

let mpInitialized = false
function ensureInit() {
  if (!mpInitialized) {
    initMercadoPago(MERCADOPAGO_PUBLIC_KEY, { locale: 'pt-BR' })
    mpInitialized = true
  }
}

type Tab = 'card' | 'pix'
type CardParam = Parameters<ComponentProps<typeof CardPayment>['onSubmit']>[0]
type PixParam = Parameters<ComponentProps<typeof Payment>['onSubmit']>[0]

interface Props {
  orderId: string
  amount: number
  /** E-mail informado no checkout: vai pré-preenchido nos Bricks (o campo some). */
  payerEmail?: string
}

async function processPayment(orderId: string, formData: Record<string, unknown>) {
  const response = await fetch('/api/checkout/process-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ order_id: orderId, form_data: formData }),
  })

  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error ?? 'Erro ao processar pagamento')
  }

  const result = (await response.json()) as { status: string; payment_id: number }

  if (result.status === 'approved') {
    window.location.href = `${frontendUrl}/checkout/success?payment_id=${result.payment_id}`
  } else if (result.status === 'rejected') {
    throw new Error('Pagamento recusado. Verifique os dados do cartão e tente novamente.')
  }
  // pending (Pix) — brick exibe QR automaticamente
}

/**
 * Preenchimento automático (iPhone/Chrome/gerenciador de senhas) às vezes põe
 * o texto nos campos do Brick sem disparar 'input' — o Brick acha que estão
 * vazios e trava em "Preencha todos os dados para continuar". Antes do clique
 * em "Pagar", reenviamos um 'input' para cada campo preenchido.
 * (Só 'input': disparar change/blur junto faz o Brick rejeitar o valor.)
 */
function syncAutofilledFields(event: SyntheticEvent) {
  const target = event.target as HTMLElement | null
  if (!target?.closest?.('button')) return
  if (event.type === 'keydown' && (event as unknown as KeyboardEvent).key !== 'Enter') return
  event.currentTarget.querySelectorAll('input').forEach((el) => {
    if (el.value) el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

export function PaymentBrick({ orderId, amount, payerEmail }: Props) {
  ensureInit()
  const [tab, setTab] = useState<Tab>('card')

  // O Brick é destruído e recriado sempre que initialization/customization/
  // callbacks mudam de referência — por isso tudo aqui é memorizado.
  const orderIdRef = useRef(orderId)
  orderIdRef.current = orderId

  const email = payerEmail?.trim() || undefined
  const cardInitialization = useMemo(
    () => ({ amount, ...(email ? { payer: { email } } : {}) }),
    [amount, email],
  )
  const pixInitialization = useMemo(
    () => ({ amount, ...(email ? { payer: { email } } : {}) }),
    [amount, email],
  )
  const cardCustomization = useMemo(
    () => ({ paymentMethods: { minInstallments: 1, maxInstallments: 12 } }),
    [],
  )
  const pixCustomization = useMemo(() => ({ paymentMethods: { bankTransfer: 'all' as const } }), [])

  const handleCard = useCallback(async (param: CardParam) => {
    await processPayment(orderIdRef.current, param as unknown as Record<string, unknown>)
  }, [])

  const handlePix = useCallback(async (param: PixParam) => {
    await processPayment(orderIdRef.current, param.formData as unknown as Record<string, unknown>)
  }, [])

  const handleCardError = useCallback((error: unknown) => console.error('MP CardPayment error:', error), [])
  const handlePixError = useCallback((error: unknown) => console.error('MP Pix error:', error), [])

  return (
    <div>
      <div className="flex gap-1 mb-6 border-b border-blush/40">
        {(
          [
            { id: 'card', label: 'Cartão de crédito/débito' },
            { id: 'pix', label: 'Pix' },
          ] as { id: Tab; label: string }[]
        ).map(({ id, label }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`pb-3 px-3 font-subtitle text-sm transition-colors border-b-2 ${
              tab === id
                ? 'border-rosa text-rosa'
                : 'border-transparent text-texto/50 hover:text-texto'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div
        onPointerDownCapture={syncAutofilledFields}
        onTouchStartCapture={syncAutofilledFields}
        onMouseDownCapture={syncAutofilledFields}
        onKeyDownCapture={syncAutofilledFields}
      >
        {tab === 'card' && (
          <CardPayment
            initialization={cardInitialization}
            customization={cardCustomization}
            onSubmit={handleCard}
            onError={handleCardError}
          />
        )}

        {tab === 'pix' && (
          <Payment
            initialization={pixInitialization}
            customization={pixCustomization}
            onSubmit={handlePix}
            onError={handlePixError}
          />
        )}
      </div>
    </div>
  )
}
