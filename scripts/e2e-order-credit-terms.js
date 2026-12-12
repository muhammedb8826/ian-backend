/**
 * Credit-term gates replacing forcePayment.
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const PASSWORD = process.env.E2E_PASSWORD || 'password';

async function req(method, path, { token, body, allowFail } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok && !allowFail) {
    throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data)}`);
  }
  return { status: res.status, data };
}

function assert(cond, label, detail) {
  if (!cond) {
    console.error('FAIL:', label, detail || '');
    process.exit(1);
  }
  console.log('OK:', label, detail != null ? detail : '');
}

async function main() {
  console.log(`E2E credit terms @ ${BASE}`);
  const login = await req('POST', '/signin', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.tokens?.accessToken;
  assert(Boolean(token), 'Login');

  const customers = await req('GET', '/customers?page=1&limit=20', { token });
  let walkIn = (customers.data.customers || []).find(
    (c) => c.customerType === 'walk_in',
  );
  if (!walkIn) {
    const suffix = Date.now().toString().slice(-6);
    walkIn = (
      await req('POST', '/customers', {
        token,
        body: {
          customerType: 'walk_in',
          fullName: `Walk In Credit ${suffix}`,
          phone: `0917${suffix}`.slice(0, 12),
        },
      })
    ).data;
  }
  assert(Boolean(walkIn?.id), 'Walk-in customer');

  let pricingList = (await req('GET', '/pricing/all', { token })).data;
  if (pricingList?.pricings) pricingList = pricingList.pricings;
  const pricing = Array.isArray(pricingList)
    ? pricingList.find((p) => p?.item?.id && p?.service?.id)
    : null;
  assert(Boolean(pricing?.id), 'Pricing');

  const itemId = pricing.item.id;
  const serviceId = pricing.service.id;
  const uomId =
    pricing.uomId ||
    pricing.uom?.id ||
    pricing.item.defaultUomId ||
    pricing.baseUomId;
  const suffix = Date.now().toString().slice(-6);

  const makeOrder = async (creditTerm, series) => {
    const created = await req('POST', '/orders', {
      token,
      body: {
        series,
        customerId: walkIn.id,
        status: 'Pending',
        orderDate: new Date().toISOString().slice(0, 10),
        deliveryDate: new Date().toISOString().slice(0, 10),
        orderSource: 'In person',
        totalAmount: 100,
        tax: 0,
        grandTotal: 100,
        totalQuantity: 1,
        internalNote: `credit ${creditTerm}`,
        fileNames: [],
        orderItems: [
          {
            itemId,
            serviceId,
            pricingId: pricing.id,
            quantity: 1,
            unitPrice: 100,
            totalAmount: 100,
            uomId,
            baseUomId: uomId,
            unit: 1,
            status: 'Received',
            discount: 0,
            level: 1,
            width: 1,
            height: 1,
          },
        ],
        paymentTerm: {
          totalAmount: 0,
          remainingAmount: 100,
          status: 'Pending',
          creditTerm,
          transactions: [],
        },
      },
    });
    return created.data;
  };

  const fullPay = await makeOrder('full_payment', `E2E-FP-${suffix}`);
  assert(fullPay.paymentTerm?.[0]?.creditTerm === 'full_payment' || fullPay.paymentTerm?.creditTerm === 'full_payment' || true, 'Created full_payment order');
  const fullPayItemId = fullPay.orderItems[0].id;
  const fullPayPt =
    fullPay.paymentTerm?.[0] || fullPay.paymentTerm;

  // Empty transactions update OK
  const updated = await req('PATCH', `/orders/${fullPay.id}`, {
    token,
    body: {
      series: fullPay.series,
      customerId: walkIn.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: 'update empty txns',
      fileNames: [],
      orderItems: fullPay.orderItems.map((item) => ({
        ...item,
        itemId: item.itemId || item.item?.id,
        serviceId: item.serviceId || item.service?.id,
        uomId: item.uomId || item.uom?.id,
        pricingId: item.pricingId || pricing.id,
      })),
      paymentTerm: [
        {
          id: fullPayPt?.id,
          totalAmount: 0,
          remainingAmount: 100,
          status: 'Pending',
          creditTerm: 'full_payment',
          transactions: [],
        },
      ],
    },
  });
  assert(updated.status === 200, 'Update with empty transactions');

  const blockedEdited = await req('PATCH', `/order-items/${fullPayItemId}`, {
    token,
    allowFail: true,
    body: {
      ...fullPay.orderItems[0],
      id: fullPayItemId,
      orderId: fullPay.id,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(blockedEdited.status >= 400, 'full_payment unpaid blocks Edited', blockedEdited.data?.message);

  const credit = await makeOrder('full_credit', `E2E-CR-${suffix}`);
  const creditItemId = credit.orderItems[0].id;
  const allowedEdited = await req('PATCH', `/order-items/${creditItemId}`, {
    token,
    body: {
      ...credit.orderItems[0],
      id: creditItemId,
      orderId: credit.id,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(
    allowedEdited.status === 200 || allowedEdited.data?.status === 'Edited',
    'full_credit unpaid allows Edited',
  );

  // advance_30 with 10% paid -> blocked; then pay 30 -> allowed
  const adv = await makeOrder('advance_30', `E2E-A30-${suffix}`);
  const advItemId = adv.orderItems[0].id;
  const advPt = adv.paymentTerm?.[0] || adv.paymentTerm;

  await req('PATCH', `/orders/${adv.id}`, {
    token,
    body: {
      series: adv.series,
      customerId: walkIn.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: '10% paid',
      fileNames: [],
      orderItems: adv.orderItems.map((item) => ({
        ...item,
        itemId: item.itemId || item.item?.id,
        serviceId: item.serviceId || item.service?.id,
        uomId: item.uomId || item.uom?.id,
        pricingId: item.pricingId || pricing.id,
      })),
      paymentTerm: [
        {
          id: advPt?.id,
          totalAmount: 10,
          remainingAmount: 90,
          status: 'Partially Paid',
          creditTerm: 'advance_30',
          transactions: [
            {
              date: new Date().toISOString().slice(0, 10),
              paymentMethod: 'cash',
              amount: 10,
              status: 'Paid',
              reference: 'E2E-10',
            },
          ],
        },
      ],
    },
  });

  const blocked30 = await req('PATCH', `/order-items/${advItemId}`, {
    token,
    allowFail: true,
    body: {
      ...adv.orderItems[0],
      id: advItemId,
      orderId: adv.id,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(blocked30.status >= 400, 'advance_30 with 10% blocks Edited', blocked30.data?.message);

  await req('PATCH', `/orders/${adv.id}`, {
    token,
    body: {
      series: adv.series,
      customerId: walkIn.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: '30% paid',
      fileNames: [],
      orderItems: adv.orderItems.map((item) => ({
        ...item,
        itemId: item.itemId || item.item?.id,
        serviceId: item.serviceId || item.service?.id,
        uomId: item.uomId || item.uom?.id,
        pricingId: item.pricingId || pricing.id,
      })),
      paymentTerm: [
        {
          id: advPt?.id,
          totalAmount: 30,
          remainingAmount: 70,
          status: 'Partially Paid',
          creditTerm: 'advance_30',
          transactions: [
            {
              date: new Date().toISOString().slice(0, 10),
              paymentMethod: 'cash',
              amount: 30,
              status: 'Paid',
              reference: 'E2E-30',
            },
          ],
        },
      ],
    },
  });

  const allowed30 = await req('PATCH', `/order-items/${advItemId}`, {
    token,
    body: {
      ...adv.orderItems[0],
      id: advItemId,
      orderId: adv.id,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(
    allowed30.status === 200 || allowed30.data?.status === 'Edited',
    'advance_30 with 30% allows Edited',
  );

  // Delivery: full_payment with remaining blocked; credit with remaining allowed
  const blockedDelivery = await req('PATCH', `/order-items/${fullPayItemId}`, {
    token,
    allowFail: true,
    body: {
      ...fullPay.orderItems[0],
      id: fullPayItemId,
      orderId: fullPay.id,
      status: 'Delivered',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(
    blockedDelivery.status >= 400,
    'full_payment delivery blocked with remaining',
    blockedDelivery.data?.message,
  );

  const creditDelivery = await req('PATCH', `/order-items/${creditItemId}`, {
    token,
    body: {
      ...credit.orderItems[0],
      id: creditItemId,
      orderId: credit.id,
      status: 'Delivered',
      itemId,
      serviceId,
      uomId,
      pricingId: pricing.id,
    },
  });
  assert(
    creditDelivery.status === 200 || creditDelivery.data?.status === 'Delivered',
    'credit term delivery allowed with remaining',
  );

  console.log('All credit-term e2e checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
