import { supabaseAdmin } from './supabase'
import { decrementStock } from './stock'
import { logger } from './logger'

/**
 * Confirma o pagamento de um pedido de forma idempotente.
 *
 * Pode ser chamada pelo webhook, pelo process-payment (cartão aprovado na
 * hora) e pela consulta de status do Pix — quem chegar primeiro confirma e
 * baixa o estoque; as demais não fazem nada. A idempotência vem do UPDATE
 * condicional (`payment_status <> 'approved'`), que é atômico no banco.
 *
 * Retorna true se ESTA chamada foi a que confirmou o pedido.
 */
export async function confirmOrderPayment(
  orderId: string,
  paymentId: string,
  amount?: number,
): Promise<boolean> {
  const { data: confirmed, error } = await supabaseAdmin
    .from('orders')
    .update({
      payment_status: 'approved',
      order_status: 'confirmed',
      mercadopago_payment_id: paymentId,
      ...(amount != null ? { amount } : {}),
    })
    .eq('id', orderId)
    .neq('payment_status', 'approved')
    .select('id, product_id')

  if (error) throw error

  if (!confirmed || confirmed.length === 0) {
    logger.ignored('order already confirmed', { order_id: orderId, payment_id: paymentId })
    return false
  }

  const order = confirmed[0]
  logger.orderUpdated(order.id, order.product_id)

  const { data: orderItems } = await supabaseAdmin
    .from('order_items')
    .select('product_id, quantity')
    .eq('order_id', order.id)

  if (orderItems && orderItems.length > 0) {
    for (const oi of orderItems) {
      const stockResult = await decrementStock(oi.product_id, supabaseAdmin, oi.quantity)
      if (!stockResult.success) {
        logger.error('stock decrement', new Error(stockResult.error ?? 'erro desconhecido'))
      }
    }
  } else {
    const stockResult = await decrementStock(order.product_id, supabaseAdmin)
    if (!stockResult.success) {
      logger.error('stock decrement', new Error(stockResult.error ?? 'erro desconhecido'))
    }
  }

  return true
}
