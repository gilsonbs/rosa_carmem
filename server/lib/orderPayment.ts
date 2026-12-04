import { supabaseAdmin } from './supabase'
import { decrementStock } from './stock'
import { logger } from './logger'
import { notifyNewOrder } from './notify'

/**
 * Marca um pedido como pago. É o único lugar que faz a transição para
 * "approved", tanto no pagamento direto pelo Brick (cartão aprovado na hora,
 * server/routes/checkout.ts) quanto na confirmação via webhook (Pix e
 * Checkout Pro, server/routes/webhook.ts).
 *
 * A atualização é condicional (`payment_status <> 'approved'`): se o checkout
 * e o webhook chegarem ao mesmo tempo, só um deles "ganha" a transição — e só
 * esse baixa o estoque e avisa a loja no Telegram. Retorna true quando foi este
 * chamado que confirmou o pedido.
 */
export async function markOrderPaid(
  orderId: string,
  paymentId: string,
  amount?: number,
): Promise<boolean> {
  const { data: updated, error } = await supabaseAdmin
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

  const order = updated?.[0]
  if (!order) {
    logger.ignored('order already approved', { order_id: orderId, payment_id: paymentId })
    return false
  }

  logger.orderUpdated(order.id, order.product_id)
  await applyPaidOrderSideEffects(order.id, order.product_id)
  return true
}

/** Baixa de estoque + aviso no Telegram para um pedido recém-pago. */
export async function applyPaidOrderSideEffects(orderId: string, productId: string): Promise<void> {
  const { data: orderItems } = await supabaseAdmin
    .from('order_items')
    .select('product_id, quantity')
    .eq('order_id', orderId)

  if (orderItems && orderItems.length > 0) {
    for (const oi of orderItems) {
      const stockResult = await decrementStock(oi.product_id, supabaseAdmin, oi.quantity)
      if (!stockResult.success) {
        logger.error('stock decrement', new Error(stockResult.error ?? 'erro desconhecido'))
      }
    }
  } else {
    // Fallback para pedidos antigos sem order_items
    const stockResult = await decrementStock(productId, supabaseAdmin)
    if (!stockResult.success) {
      logger.error('stock decrement', new Error(stockResult.error ?? 'erro desconhecido'))
    }
  }

  await notifyNewOrder(orderId)
}
