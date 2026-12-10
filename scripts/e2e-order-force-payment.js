/**
 * Order edit + forcePayment gating smoke test.
 * - Update with empty transactions must succeed
 * - forcePayment=false allows Edited without payment
 * - forcePayment=true blocks Edited until a payment exists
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
  console.log(`E2E order force-payment @ ${BASE}`);
  const login = await req('POST', '/signin', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.data.tokens?.accessToken;
  assert(Boolean(token), 'Login');

  const customers = await req('GET', '/customers?page=1&limit=1', { token });
  const customer = customers.data.customers?.[0];
  assert(Boolean(customer?.id), 'Customer available');

  let pricingList = (await req('GET', '/pricing/all', { token })).data;
  if (pricingList?.pricings) pricingList = pricingList.pricings;
  const pricing = Array.isArray(pricingList)
    ? pricingList.find((p) => p?.item?.id && p?.service?.id)
    : null;
  assert(Boolean(pricing?.id), 'Pricing available');

  const itemId = pricing.item.id;
  const serviceId = pricing.service.id;
  const uomId =
    pricing.uomId ||
    pricing.uom?.id ||
    pricing.item.defaultUomId ||
    pricing.baseUomId;
  assert(Boolean(uomId), 'UOM available');

  const suffix = Date.now().toString().slice(-6);
  const series = `E2E-FP-${suffix}`;
  const created = await req('POST', '/orders', {
    token,
    body: {
      series,
      customerId: customer.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: 'force payment e2e',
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
        forcePayment: true,
        transactions: [],
      },
    },
  });
  assert(Boolean(created.data?.id), 'Create order with empty transactions');
  const orderId = created.data.id;
  const orderItemId = created.data.orderItems?.[0]?.id;
  assert(Boolean(orderItemId), 'Order item id');

  // Edit without transactions must succeed
  const updated = await req('PATCH', `/orders/${orderId}`, {
    token,
    body: {
      series,
      customerId: customer.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: 'edited without payments',
      fileNames: [],
      orderItems: created.data.orderItems.map((item) => ({
        ...item,
        id: item.id,
        itemId: item.itemId || item.item?.id,
        serviceId: item.serviceId || item.service?.id,
        uomId: item.uomId || item.uom?.id,
      })),
      paymentTerm: [
        {
          id: created.data.paymentTerm?.[0]?.id || created.data.paymentTerm?.id,
          totalAmount: 0,
          remainingAmount: 100,
          status: 'Pending',
          forcePayment: true,
          transactions: [],
        },
      ],
    },
  });
  assert(updated.status === 200, 'Update order with empty payment transactions');

  // forcePayment=true + unpaid should block Edited
  const blocked = await req('PATCH', `/order-items/${orderItemId}`, {
    token,
    allowFail: true,
    body: {
      ...created.data.orderItems[0],
      id: orderItemId,
      orderId,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
    },
  });
  assert(
    blocked.status >= 400,
    'Edited blocked when forcePayment + unpaid',
    blocked.data?.message,
  );

  // Turn forcePayment off via order update
  await req('PATCH', `/orders/${orderId}`, {
    token,
    body: {
      series,
      customerId: customer.id,
      status: 'Pending',
      orderDate: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'In person',
      totalAmount: 100,
      tax: 0,
      grandTotal: 100,
      totalQuantity: 1,
      internalNote: 'force payment off',
      fileNames: [],
      orderItems: created.data.orderItems.map((item) => ({
        ...item,
        id: item.id,
        itemId: item.itemId || item.item?.id,
        serviceId: item.serviceId || item.service?.id,
        uomId: item.uomId || item.uom?.id,
      })),
      paymentTerm: [
        {
          id: created.data.paymentTerm?.[0]?.id || created.data.paymentTerm?.id,
          totalAmount: 0,
          remainingAmount: 100,
          status: 'Pending',
          forcePayment: false,
          transactions: [],
        },
      ],
    },
  });

  const allowed = await req('PATCH', `/order-items/${orderItemId}`, {
    token,
    body: {
      ...created.data.orderItems[0],
      id: orderItemId,
      orderId,
      status: 'Edited',
      itemId,
      serviceId,
      uomId,
    },
  });
  assert(
    allowed.status === 200 || allowed.data?.status === 'Edited',
    'Edited allowed when forcePayment is off',
  );

  console.log('All order force-payment e2e checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
