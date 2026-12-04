import { supabaseAdmin } from './supabase'
import { logger } from './logger'

/**
 * Aviso de nova compra paga para a loja, via bot do Telegram
 * (API oficial: https://core.telegram.org/bots/api#sendmessage).
 *
 * Configuração no .env do servidor (sem elas o aviso é simplesmente pulado):
 *   TELEGRAM_BOT_TOKEN=123456:ABC...   (token dado pelo @BotFather)
 *   TELEGRAM_CHAT_ID=123456789         (chat que recebe; vários separados por vírgula)
 */
const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim()
const chatIds = (process.env.TELEGRAM_CHAT_ID ?? '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean)

const brl = (value: number) =>
  value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Escapa texto para parse_mode=HTML do Telegram. */
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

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

/** Monta a mensagem (HTML do Telegram) com os dados do pedido. */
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
          return `• ${i.quantity}x ${esc(product?.name ?? 'Produto')}`
        })
      : [`• 1x ${esc(order.product?.name ?? 'Produto')}`]

  const address = [
    `${order.street}, ${order.number}${order.complement ? ` - ${order.complement}` : ''}`,
    `${order.neighborhood} - ${order.city}`,
  ].join(', ')

  const phone = formatPhone(order.customer?.phone)
  const lines = [
    '🌹 <b>Nova compra paga!</b>',
    `Pedido #${order.id.slice(0, 8)} — <b>${brl(Number(order.amount))}</b>`,
    '',
    `👤 ${esc(order.customer?.name ?? 'Cliente')}${phone ? ` ${esc(phone)}` : ''}`,
    `📅 Entrega: ${formatDate(order.delivery_date)}${order.delivery_time ? ` às ${order.delivery_time.slice(0, 5)}` : ''}`,
    `📍 ${esc(address)}`,
  ]

  if (order.zone) {
    const fee = Number(order.delivery_fee ?? 0)
    lines.push(
      `🚚 ${esc(order.zone.municipality)} (${esc(order.zone.zone_name)})${fee > 0 ? ` — taxa ${brl(fee)}` : ''}`,
    )
  }

  lines.push('', '🛍️ <b>Itens:</b>', ...itemLines)

  if (order.personal_message) {
    lines.push('', `💌 Cartão: "${esc(order.personal_message)}"`)
  }

  return lines.join('\n')
}

/** Envia um texto (HTML) para todos os chats configurados. Lança erro se algum falhar. */
export async function sendStoreMessage(html: string): Promise<void> {
  if (!botToken || chatIds.length === 0) {
    throw new Error('TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID não configurados')
  }

  for (const chatId of chatIds) {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    })
    const body = (await response.json().catch(() => null)) as { ok?: boolean; description?: string } | null
    if (!response.ok || !body?.ok) {
      throw new Error(`Telegram HTTP ${response.status} (chat ${chatId}): ${body?.description ?? 'sem resposta'}`)
    }
  }
}

/**
 * Avisa a loja sobre um pedido recém-pago. Nunca lança erro: uma falha no
 * aviso não pode atrapalhar a confirmação do pagamento.
 */
export async function notifyNewOrder(orderId: string): Promise<void> {
  if (!botToken || chatIds.length === 0) {
    logger.ignored('notify skipped (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID ausentes)', { order_id: orderId })
    return
  }

  try {
    await sendStoreMessage(await buildNewOrderMessage(orderId))
    logger.notifySent(orderId)
  } catch (error) {
    logger.error('telegram notify', error)
  }
}
