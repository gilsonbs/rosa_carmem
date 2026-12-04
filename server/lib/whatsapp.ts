import { supabaseAdmin } from './supabase'
import { logger } from './logger'

/**
 * Aviso de nova compra no WhatsApp da loja, via CallMeBot
 * (https://www.callmebot.com/blog/free-api-whatsapp-messages/).
 *
 * Configuração no .env do servidor (sem elas o aviso é simplesmente pulado):
 *   WHATSAPP_NOTIFY_PHONE=5522999999999   (só dígitos, com 55 e DDD)
 *   WHATSAPP_NOTIFY_APIKEY=123456          (chave enviada pelo CallMeBot)
 */
const phone = process.env.WHATSAPP_NOTIFY_PHONE?.replace(/\D/g, '')
const apiKey = process.env.WHATSAPP_NOTIFY_APIKEY?.trim()

const brl = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function formatDate(date: string | null): string {
  if (!date) return 'sem data'
  const [y, m, d] = date.split('-')
  return `${d}/${m}/${y}`
}

function formatPhone(raw: string | null | undefined): string {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (digits.length === 11) return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
  if (digits.length === 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`
  return raw ?? ''
}

interface OrderForMessage {
  id: string
  amount: number
  delivery_date: string | null
  delivery_time: string | null
  delivery_fee: number | null
  personal_message: string | null
  street: string
  number: string
  complement: string | null
  neighborhood: string
  city: string
  customer: { name: string; phone: string } | null
  zone: { municipality: string; zone_name: string } | null
  product: { name: string } | null
}

export async function buildNewOrderMessage(orderId: string): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select(
      'id, amount, delivery_date, delivery_time, delivery_fee, personal_message, street, number, complement, neighborhood, city, ' +
        'customer:customers(name, phone), zone:delivery_zones(municipality, zone_name), product:products(name)',
    )
    .eq('id', orderId)
    .single()

  if (error || !data) throw error ?? new Error(`Pedido ${orderId} não encontrado`)
  const order = data as unknown as OrderForMessage

  const { data: items } = await supabaseAdmin
    .from('order_items')
    .select('quantity, product:products(name)')
    .eq('order_id', orderId)

  const itemLines =
    items && items.length > 0
      ? items.map((i) => {
          const product = i.product as unknown as { name: string } | null
          return `• ${i.quantity}x ${product?.name ?? 'Produto'}`
        })
      : [`• 1x ${order.product?.name ?? 'Produto'}`]

  const address = [
    `${order.street}, ${order.number}${order.complement ? ` - ${order.complement}` : ''}`,
    `${order.neighborhood} - ${order.city}`,
  ].join(', ')

  const lines = [
    '🌹 *Nova compra paga!*',
    `Pedido #${order.id.slice(0, 8)} — *${brl(Number(order.amount))}*`,
    '',
    `👤 ${order.customer?.name ?? 'Cliente'} ${formatPhone(order.customer?.phone)}`.trim(),
    `📅 Entrega: ${formatDate(order.delivery_date)}${order.delivery_time ? ` às ${order.delivery_time.slice(0, 5)}` : ''}`,
    `📍 ${address}`,
  ]

  if (order.zone) {
    const fee = Number(order.delivery_fee ?? 0)
    lines.push(`🚚 ${order.zone.municipality} (${order.zone.zone_name})${fee > 0 ? ` — taxa ${brl(fee)}` : ''}`)
  }

  lines.push('', '🛍️ Itens:', ...itemLines)

  if (order.personal_message) {
    lines.push('', `💌 Cartão: "${order.personal_message}"`)
  }

  return lines.join('\n')
}

/**
 * Envia o aviso de nova compra. Nunca lança erro: uma falha no WhatsApp
 * não pode atrapalhar a confirmação do pagamento.
 */
export async function notifyNewOrder(orderId: string): Promise<void> {
  if (!phone || !apiKey) {
    logger.ignored('whatsapp notify skipped (WHATSAPP_NOTIFY_PHONE/APIKEY ausentes)', { order_id: orderId })
    return
  }

  try {
    const text = await buildNewOrderMessage(orderId)
    const url =
      'https://api.callmebot.com/whatsapp.php?' +
      new URLSearchParams({ phone, apikey: apiKey, text }).toString()

    const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
    const body = await response.text()

    if (!response.ok || /error|invalid|not\s+allowed/i.test(body)) {
      throw new Error(`CallMeBot HTTP ${response.status}: ${body.replace(/<[^>]+>/g, ' ').trim().slice(0, 200)}`)
    }

    logger.whatsappSent(orderId)
  } catch (error) {
    logger.error('whatsapp notify', error)
  }
}
