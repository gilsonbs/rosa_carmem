import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { redirectToCheckout } from '@/lib/mercadopago'

interface Props {
  /** Link do checkout hospedado pelo Mercado Pago, criado junto com o pedido. */
  initPoint: string | null
  amount: number
}

export function MercadoPagoPayment({ initPoint, amount }: Props) {
  if (!initPoint) {
    return (
      <p className="text-center font-body text-texto/70">
        Não foi possível abrir o pagamento. Volte e tente finalizar o pedido novamente.
      </p>
    )
  }

  return (
    <div className="text-center">
      <p className="font-body text-texto/70 mb-1">Total do pedido</p>
      <p className="font-title text-3xl text-texto mb-6">R$ {amount.toFixed(2).replace('.', ',')}</p>

      <Button type="button" size="lg" className="w-full" onClick={() => redirectToCheckout(initPoint)}>
        Pagar com Mercado Pago
      </Button>

      <p className="flex items-center justify-center gap-2 font-body text-sm text-texto/50 mt-5">
        <Lock size={14} /> Pague com cartão de crédito, débito ou Pix em ambiente seguro do Mercado Pago.
      </p>
    </div>
  )
}
