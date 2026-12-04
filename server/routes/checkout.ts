import { randomUUID } from 'node:crypto'
import { Router } from 'express'
import { supabaseAdmin } from '../lib/supabase'
import { preferenceClient, paymentClient } from '../lib/mercadopago'
import { markOrderPaid } from '../lib/orderPayment'
import { logger } from '../lib/logger'

export const checkoutRouter = Router()

const frontendUrl = process.env.FRONTEND_URL ?? 'http://localhost:5173'
const apiUrl = process.env.API_URL ?? `http://localhost:${process.env.SERVER_PORT ?? 3001}`

interface CustomerInput {
  name: string
  email: string
  phone: string
}

interface AddressInput {
  street: string
  number: string
  complement?: string
  neighborhood: string
  city: string
  state: string
  zip_code: string
}

interface CartItemInput {
  product_id: string
  quantity: number
}

interface CreatePreferenceBody {
  items: CartItemInput[]
  customer: CustomerInput
  address: AddressInput
  delivery_date: string
  delivery_time: string
  delivery_zone_id: string
  personal_message?: string
}

const PERSONAL_MESSAGE_MAX = 300

function isValidBody(body: Partial<CreatePreferenceBody>): body is CreatePreferenceBody {
  return Boolean(
    Array.isArray(body.items) &&
      body.items.length > 0 &&
      body.items.every(
        (i) =>
          typeof i.product_id === 'string' &&
          i.product_id.length > 0 &&
          typeof i.quantity === 'number' &&
          i.quantity > 0,
      ) &&
      body.customer?.name &&
      body.customer?.email &&
      body.customer?.phone &&
      body.address?.street &&
      body.address?.number &&
      body.address?.neighborhood &&
      body.address?.city &&
      body.address?.state &&
      body.address?.zip_code &&
      body.delivery_date &&
      body.delivery_time &&
      typeof body.delivery_zone_id === 'string' &&
      body.delivery_zone_id.length > 0 &&
      (body.personal_message === undefined || typeof body.personal_message === 'string'),
  )
}

async function upsertCustomer(customer: CustomerInput) {
  const { data: existing } = await supabaseAdmin
    .from('customers')
    .select('id')
    .eq('email', customer.email)
    .maybeSingle()

  if (existing) {
    return supabaseAdmin
      .from('customers')
      .update({ name: customer.name, phone: customer.phone })
      .eq('id', existing.id)
      .select('id')
      .single()
  }

  return supabaseAdmin
    .from('customers')
    .insert({ name: customer.name, email: customer.email, phone: customer.phone })
    .select('id')
    .single()
}

checkoutRouter.post('/create-preference', async (req, res) => {
  const body = req.body as Partial<CreatePreferenceBody>

  if (!isValidBody(body)) {
    res.status(400).json({ error: 'Dados do pedido incompletos' })
    return
  }

  const { items: cartItems, customer, address, delivery_date, delivery_time, delivery_zone_id } = body
  const personalMessage = body.personal_message?.trim().slice(0, PERSONAL_MESSAGE_MAX) || null

  // Taxa de entrega sempre vem do banco — nunca confiar em valor enviado pelo cliente.
  const { data: zone, error: zoneError } = await supabaseAdmin
    .from('delivery_zones')
    .select('id, municipality, zone_name, fee, active')
    .eq('id', delivery_zone_id)
    .maybeSingle()

  if (zoneError || !zone || !zone.active) {
    res.status(400).json({ error: 'Zona de entrega inválida ou indisponível' })
    return
  }

  const deliveryFee = Number(zone.fee)

  // Carrega e valida cada produto (active + stock)
  const productIds = [...new Set(cartItems.map((i) => i.product_id))]

  const { data: products, error: productsError } = await supabaseAdmin
    .from('products')
    .select('id, name, price, active, stock')
    .in('id', productIds)

  if (productsError || !products) {
    res.status(500).json({ error: 'Erro ao buscar produtos' })
    return
  }

  const productMap = new Map(products.map((p) => [p.id, p]))

  for (const cartItem of cartItems) {
    const product = productMap.get(cartItem.product_id)
    if (!product || !product.active) {
      res.status(404).json({ error: `Produto não encontrado ou indisponível` })
      return
    }

    const stock = (product as unknown as { stock: number }).stock
    if (stock < cartItem.quantity) {
      res.status(400).json({ error: `Produto "${product.name}" não tem estoque suficiente` })
      return
    }
  }

  const { data: customerRow, error: customerError } = await upsertCustomer(customer)

  if (customerError || !customerRow) {
    res.status(500).json({ error: 'Erro ao salvar dados do cliente' })
    return
  }

  // Produto principal = primeiro item (para product_id da tabela orders — compat. com dados antigos)
  const firstProduct = productMap.get(cartItems[0].product_id)!
  const productsAmount = cartItems.reduce(
    (sum, i) => sum + Number(productMap.get(i.product_id)!.price) * i.quantity,
    0,
  )
  const totalAmount = Math.round((productsAmount + deliveryFee) * 100) / 100

  const { data: orderRow, error: orderError } = await supabaseAdmin
    .from('orders')
    .insert({
      customer_id: customerRow.id,
      product_id: firstProduct.id,
      amount: totalAmount,
      street: address.street,
      number: address.number,
      complement: address.complement || null,
      neighborhood: address.neighborhood,
      city: address.city,
      state: address.state,
      zip_code: address.zip_code,
      delivery_date,
      delivery_time,
      delivery_zone_id: zone.id,
      delivery_fee: deliveryFee,
      personal_message: personalMessage,
    })
    .select('id')
    .single()

  if (orderError || !orderRow) {
    res.status(500).json({ error: 'Erro ao criar pedido' })
    return
  }

  // Salva os itens do pedido
  const { error: itemsError } = await supabaseAdmin.from('order_items').insert(
    cartItems.map((i) => ({
      order_id: orderRow.id,
      product_id: i.product_id,
      quantity: i.quantity,
      unit_price: Number(productMap.get(i.product_id)!.price),
    })),
  )

  if (itemsError) {
    res.status(500).json({ error: 'Erro ao salvar itens do pedido' })
    return
  }

  try {
    const preference = await preferenceClient.create({
      body: {
        items: cartItems.map((i) => {
          const p = productMap.get(i.product_id)!
          return {
            id: p.id,
            title: p.name,
            quantity: i.quantity,
            unit_price: Number(p.price),
            currency_id: 'BRL',
          }
        }).concat(
          deliveryFee > 0
            ? [
                {
                  id: `delivery-${zone.id}`,
                  title: `Taxa de entrega — ${zone.municipality} (${zone.zone_name})`,
                  quantity: 1,
                  unit_price: deliveryFee,
                  currency_id: 'BRL',
                },
              ]
            : [],
        ),
        payer: {
          name: customer.name,
          email: customer.email,
          phone: { number: customer.phone },
        },
        back_urls: {
          success: `${frontendUrl}/checkout/success`,
          failure: `${frontendUrl}/checkout/failure`,
          pending: `${frontendUrl}/checkout/pending`,
        },
        ...(frontendUrl.startsWith('https://') ? { auto_return: 'approved' as const } : {}),
        notification_url: `${apiUrl}/api/webhook/mercadopago`,
        external_reference: orderRow.id,
        metadata: {
          order_id: orderRow.id,
          customer_id: customerRow.id,
          delivery_date,
          delivery_time,
          address,
          delivery_zone_id: zone.id,
          delivery_fee: deliveryFee,
          personal_message: personalMessage,
        },
      },
    })

    await supabaseAdmin
      .from('orders')
      .update({ mercadopago_preference_id: preference.id })
      .eq('id', orderRow.id)

    res.json({
      order_id: orderRow.id,
      preference_id: preference.id,
      init_point: preference.init_point,
      amount: totalAmount,
    })
  } catch (mpError) {
    console.error('Erro ao criar preferência no Mercado Pago:', mpError)
    res.status(500).json({ error: 'Erro ao criar preferência de pagamento' })
  }
})

/** Extrai uma mensagem legível do erro do SDK do Mercado Pago (que costuma rejeitar com objetos simples). */
function describeMpError(error: unknown): string {
  const e = error as { message?: string; cause?: Array<{ code?: string | number; description?: string }> }
  const cause = Array.isArray(e?.cause)
    ? e.cause.map((c) => `${c.code ?? ''} ${c.description ?? ''}`.trim()).join('; ')
    : ''
  return [e?.message, cause].filter(Boolean).join(' — ') || 'erro desconhecido'
}

type LoadedOrder =
  | { error: string; status: number }
  | { order: { id: string; amount: number; customer: { name: string; email: string } | null } }

async function loadPayableOrder(orderId: string): Promise<LoadedOrder> {
  const { data, error } = await supabaseAdmin
    .from('orders')
    .select('id, amount, payment_status, customer:customers(name, email)')
    .eq('id', orderId)
    .maybeSingle()

  if (error || !data) return { error: 'Pedido não encontrado', status: 404 }
  if (data.payment_status === 'approved') return { error: 'Este pedido já foi pago', status: 409 }

  const customer = data.customer as unknown as { name: string; email: string } | null
  return { order: { id: data.id as string, amount: Number(data.amount), customer } }
}

// Cartão de crédito/débito (Card Payment Brick envia o token do cartão).
checkoutRouter.post('/process-payment', async (req, res) => {
  const { order_id, form_data } = req.body as {
    order_id: string
    form_data: Record<string, unknown>
  }

  if (!order_id || !form_data) {
    res.status(400).json({ error: 'Dados incompletos' })
    return
  }

  // O valor cobrado é sempre o total salvo no pedido (produtos + entrega),
  // nunca o transaction_amount enviado pelo navegador.
  const loaded = await loadPayableOrder(order_id)
  if ('error' in loaded) {
    res.status(loaded.status).json({ error: loaded.error })
    return
  }
  const { order } = loaded

  try {
    const payment = await paymentClient.create({
      body: {
        ...form_data,
        transaction_amount: order.amount,
        description: `Pedido Rosa Carmem #${order.id.slice(0, 8)}`,
        notification_url: `${apiUrl}/api/webhook/mercadopago`,
        external_reference: order_id,
      } as Parameters<typeof paymentClient.create>[0]['body'],
      // Chave única por tentativa: com a chave fixa (order_id) o MP devolvia
      // sempre a mesma resposta recusada, impedindo o cliente de tentar de novo.
      requestOptions: { idempotencyKey: randomUUID() },
    })

    const paymentId = payment.id ? String(payment.id) : null

    if (payment.status === 'approved' && paymentId) {
      try {
        await markOrderPaid(order_id, paymentId, payment.transaction_amount ?? undefined)
      } catch (markError) {
        // Já foi aprovado no Mercado Pago: não devolvemos erro ao cliente; o webhook confirma de novo.
        logger.error('process-payment markOrderPaid', markError)
      }
    } else {
      const { error: updateError } = await supabaseAdmin
        .from('orders')
        .update({
          mercadopago_payment_id: paymentId,
          payment_status: payment.status === 'rejected' ? 'rejected' : 'pending',
        })
        .eq('id', order_id)
        .neq('payment_status', 'approved')

      if (updateError) logger.error('process-payment update', updateError)
    }

    res.json({
      status: payment.status,
      status_detail: payment.status_detail,
      payment_id: payment.id,
    })
  } catch (error) {
    console.error('Erro ao processar pagamento (cartão):', describeMpError(error), error)
    res.status(500).json({
      error: `Não foi possível processar o cartão (${describeMpError(error)}). Confira os dados e tente novamente.`,
    })
  }
})

// Pix: cria o pagamento no servidor e devolve o QR Code (imagem + copia-e-cola).
checkoutRouter.post('/pix', async (req, res) => {
  const { order_id } = req.body as { order_id?: string }

  if (!order_id) {
    res.status(400).json({ error: 'Dados incompletos' })
    return
  }

  const loaded = await loadPayableOrder(order_id)
  if ('error' in loaded) {
    res.status(loaded.status).json({ error: loaded.error })
    return
  }
  const { order } = loaded

  if (!order.customer?.email) {
    res.status(400).json({ error: 'Pedido sem e-mail do cliente' })
    return
  }

  const [firstName, ...rest] = order.customer.name.trim().split(/\s+/)
  const expiration = new Date(Date.now() + 30 * 60 * 1000)

  try {
    const payment = await paymentClient.create({
      body: {
        transaction_amount: order.amount,
        description: `Pedido Rosa Carmem #${order.id.slice(0, 8)}`,
        payment_method_id: 'pix',
        payer: {
          email: order.customer.email,
          first_name: firstName,
          last_name: rest.join(' ') || firstName,
        },
        date_of_expiration: expiration.toISOString().replace('Z', '-00:00'),
        notification_url: `${apiUrl}/api/webhook/mercadopago`,
        external_reference: order_id,
      },
      // Mesma chave por pedido: reabrir a aba Pix devolve o mesmo QR Code.
      requestOptions: { idempotencyKey: `${order_id}-pix` },
    })

    const tx = payment.point_of_interaction?.transaction_data

    if (!tx?.qr_code || !tx.qr_code_base64) {
      console.error('Pix criado sem QR Code:', JSON.stringify(payment))
      res.status(500).json({ error: 'O Mercado Pago não retornou o QR Code. Tente novamente.' })
      return
    }

    await supabaseAdmin
      .from('orders')
      .update({ mercadopago_payment_id: payment.id ? String(payment.id) : null })
      .eq('id', order_id)

    res.json({
      payment_id: payment.id,
      status: payment.status,
      qr_code: tx.qr_code,
      qr_code_base64: tx.qr_code_base64,
      expires_at: payment.date_of_expiration ?? expiration.toISOString(),
    })
  } catch (error) {
    console.error('Erro ao gerar Pix:', describeMpError(error), error)
    res.status(500).json({ error: `Não foi possível gerar o Pix (${describeMpError(error)}).` })
  }
})

// Consulta usada pelo navegador enquanto espera o Pix ser pago. Pergunta
// direto ao Mercado Pago, então funciona mesmo se o webhook não chegar.
checkoutRouter.get('/payment-status', async (req, res) => {
  const orderId = req.query.order_id

  if (typeof orderId !== 'string' || !orderId) {
    res.status(400).json({ error: 'order_id é obrigatório' })
    return
  }

  const { data: order } = await supabaseAdmin
    .from('orders')
    .select('id, payment_status, mercadopago_payment_id')
    .eq('id', orderId)
    .maybeSingle()

  if (!order) {
    res.status(404).json({ error: 'Pedido não encontrado' })
    return
  }

  if (order.payment_status !== 'approved' && order.mercadopago_payment_id) {
    try {
      const payment = await paymentClient.get({ id: Number(order.mercadopago_payment_id) })
      if (payment.status === 'approved') {
        await markOrderPaid(order.id, order.mercadopago_payment_id)
        res.json({ status: 'approved', payment_id: order.mercadopago_payment_id })
        return
      }
      res.json({ status: payment.status ?? 'pending', payment_id: order.mercadopago_payment_id })
      return
    } catch (error) {
      console.error('Erro ao consultar pagamento:', describeMpError(error))
    }
  }

  res.json({ status: order.payment_status, payment_id: order.mercadopago_payment_id })
})

// Usada pela página /checkout/success para exibir os dados do pedido.
checkoutRouter.get('/order-by-payment', async (req, res) => {
  const paymentId = req.query.payment_id

  if (typeof paymentId !== 'string' || !paymentId) {
    res.status(400).json({ error: 'payment_id é obrigatório' })
    return
  }

  const orderColumns =
    'id, order_status, delivery_date, delivery_time, street, number, complement, neighborhood, city, state, product:products(name)'

  let { data: order, error } = await supabaseAdmin
    .from('orders')
    .select(orderColumns)
    .eq('mercadopago_payment_id', paymentId)
    .maybeSingle()

  // Checkout Pro: o cliente volta do Mercado Pago antes do webhook chegar.
  // Perguntamos o pagamento direto ao MP e confirmamos o pedido por aqui
  // (markOrderPaid é idempotente, então o webhook depois não repete nada).
  if (!order && /^\d+$/.test(paymentId)) {
    try {
      const payment = await paymentClient.get({ id: Number(paymentId) })
      if (payment.status === 'approved' && payment.external_reference) {
        await markOrderPaid(
          payment.external_reference,
          paymentId,
          payment.transaction_amount ?? undefined,
        )
        ;({ data: order, error } = await supabaseAdmin
          .from('orders')
          .select(orderColumns)
          .eq('id', payment.external_reference)
          .maybeSingle())
      }
    } catch (mpError) {
      logger.error('order-by-payment fallback', mpError)
    }
  }

  if (error || !order) {
    res.status(404).json({ error: 'Pedido não encontrado' })
    return
  }

  const product = order.product as unknown as { name: string } | null

  res.json({
    id: order.id,
    order_status: order.order_status,
    delivery_date: order.delivery_date,
    delivery_time: order.delivery_time?.slice(0, 5),
    street: order.street,
    number: order.number,
    complement: order.complement,
    neighborhood: order.neighborhood,
    city: order.city,
    state: order.state,
    product_name: product?.name ?? '',
  })
})
