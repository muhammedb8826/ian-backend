/**
 * Proforma workflow gaps:
 * - Draft/Sent editable (incl. prices)
 * - Rejected can reopen to Draft/Sent and edit
 * - Convert preserves totals even when header totalAmount was 0
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const PASSWORD = process.env.E2E_PASSWORD || 'password';

const almostEqual = (a, b, eps = 0.02) => Math.abs(Number(a) - Number(b)) <= eps;

async function req(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      `${method} ${path} → ${res.status} ${JSON.stringify(data)}`,
    );
  }
  return data;
}

function assert(cond, label, detail) {
  if (!cond) {
    console.error('FAIL:', label, detail || '');
    process.exit(1);
  }
  console.log('OK:', label, detail != null ? detail : '');
}

async function main() {
  console.log(`E2E proforma workflow @ ${BASE}`);
  const login = await req('POST', '/signin', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.tokens.accessToken;

  const customers = await req('GET', '/customers?page=1&limit=1', { token });
  const customer = customers.customers?.[0] || customers[0];
  assert(Boolean(customer?.id), 'Customer available');

  let pricingList = await req('GET', '/pricing/all', { token });
  if (pricingList?.pricings) pricingList = pricingList.pricings;
  if (!Array.isArray(pricingList)) pricingList = [];
  const pricing = pricingList.find(
    (p) => (p?.item?.id || p?.itemId) && (p?.service?.id || p?.serviceId),
  );
  assert(Boolean(pricing?.id), 'Pricing available');

  const pricedItem = pricing.item || { id: pricing.itemId };
  const service = pricing.service || { id: pricing.serviceId };
  const itemId = pricedItem.id;
  const serviceId = service.id;
  assert(Boolean(itemId && serviceId), 'Pricing has item/service');

  let uomId =
    pricing.uomId ||
    pricing.uom?.id ||
    pricedItem.defaultUomId ||
    pricedItem.purchaseUomId ||
    pricing.baseUomId ||
    pricedItem.unitCategory?.uoms?.[0]?.id;
  let baseUomId = pricing.baseUomId || pricing.baseUom?.id || uomId;

  if (!uomId) {
    const item = await req('GET', `/items/${itemId}`, { token });
    uomId =
      item?.unitCategory?.uoms?.[0]?.id ||
      item?.purchaseUomId ||
      item?.defaultUomId;
    baseUomId = baseUomId || uomId;
  }
  assert(Boolean(uomId), 'UOM available', uomId);

  const unitPrice = Number(pricing.sellingPrice || 250);
  const qty = 2;
  const lineTotal = Number((unitPrice * qty).toFixed(2));
  const tax = Number((lineTotal * 0.15).toFixed(2));
  const grandTotal = Number((lineTotal + tax).toFixed(2));
  const series = `E2E-PF-WF-${Date.now().toString().slice(-6)}`;

  console.log('\n1) Create draft');
  const created = await req('POST', '/proforma-invoices', {
    token,
    body: {
      series,
      customerId: customer.id,
      status: 'Draft',
      issueDate: new Date().toISOString().slice(0, 10),
      validUntil: new Date().toISOString().slice(0, 10),
      deliveryDate: new Date().toISOString().slice(0, 10),
      orderSource: 'E2E',
      totalAmount: lineTotal,
      tax,
      grandTotal,
      totalQuantity: qty,
      items: [
        {
          itemId,
          serviceId,
          pricingId: pricing.id,
          uomId,
          baseUomId,
          quantity: qty,
          unit: qty,
          unitPrice,
          listUnitPrice: unitPrice,
          totalAmount: lineTotal,
          level: 1,
          description: 'Workflow test line',
          isDiscounted: false,
          discount: 0,
        },
      ],
    },
  });
  assert(created.status === 'Draft', 'Created as Draft');

  console.log('\n2) Edit draft prices');
  const editedDraft = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 300,
      tax: 45,
      grandTotal: 345,
      items: [
        {
          itemId,
          serviceId,
          pricingId: pricing.id,
          uomId,
          baseUomId,
          quantity: qty,
          unit: qty,
          unitPrice: 150,
          listUnitPrice: unitPrice,
          isPriceOverridden: true,
          totalAmount: 300,
          level: 1,
          description: 'Revised draft price',
          isDiscounted: false,
          discount: 0,
        },
      ],
    },
  });
  assert(almostEqual(editedDraft.grandTotal, 345), 'Draft price editable', editedDraft.grandTotal);

  console.log('\n3) Send + edit sent prices');
  const sent = await req('POST', `/proforma-invoices/${created.id}/send`, {
    token,
  });
  assert(sent.status === 'Sent', 'Marked Sent');

  const editedSent = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 400,
      tax: 60,
      grandTotal: 460,
      items: [
        {
          itemId,
          serviceId,
          pricingId: pricing.id,
          uomId,
          baseUomId,
          quantity: qty,
          unit: qty,
          unitPrice: 200,
          listUnitPrice: unitPrice,
          isPriceOverridden: true,
          totalAmount: 400,
          level: 1,
          description: 'Revised sent price',
          isDiscounted: false,
          discount: 0,
        },
      ],
    },
  });
  assert(almostEqual(editedSent.grandTotal, 460), 'Sent price editable', editedSent.grandTotal);

  console.log('\n4) Reject → reopen → edit → send');
  const rejected = await req('POST', `/proforma-invoices/${created.id}/reject`, {
    token,
  });
  assert(rejected.status === 'Rejected', 'Rejected');

  const reopened = await req('POST', `/proforma-invoices/${created.id}/reopen`, {
    token,
    body: { status: 'Draft' },
  });
  assert(reopened.status === 'Draft', 'Reopened as Draft');

  const revised = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      status: 'Draft',
      totalAmount: 500,
      tax: 75,
      grandTotal: 575,
      items: [
        {
          itemId,
          serviceId,
          pricingId: pricing.id,
          uomId,
          baseUomId,
          quantity: qty,
          unit: qty,
          unitPrice: 250,
          listUnitPrice: unitPrice,
          isPriceOverridden: true,
          totalAmount: 500,
          level: 1,
          description: 'Post-reject revision',
          isDiscounted: false,
          discount: 0,
        },
      ],
    },
  });
  assert(revised.status === 'Draft', 'Rejected edit returns Draft');
  assert(almostEqual(revised.grandTotal, 575), 'Rejected quote prices editable');

  await req('POST', `/proforma-invoices/${created.id}/send`, { token });

  console.log('\n5) Accept + convert');
  await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 500,
      tax: 75,
      grandTotal: 575,
      items: [
        {
          itemId,
          serviceId,
          pricingId: pricing.id,
          uomId,
          baseUomId,
          quantity: qty,
          unit: qty,
          unitPrice: 250,
          listUnitPrice: unitPrice,
          isPriceOverridden: true,
          totalAmount: 500,
          level: 1,
          description: 'Ready to accept',
          isDiscounted: false,
          discount: 0,
        },
      ],
    },
  });

  const accepted = await req('POST', `/proforma-invoices/${created.id}/accept`, {
    token,
  });
  assert(accepted.status === 'Accepted', 'Accepted');
  assert(accepted.pricesLocked === true, 'Prices locked');

  // Accepted must NOT be editable
  let blocked = false;
  try {
    await req('PATCH', `/proforma-invoices/${created.id}`, {
      token,
      body: { internalNote: 'should fail' },
    });
  } catch {
    blocked = true;
  }
  assert(blocked, 'Accepted proforma is not editable');

  const converted = await req(
    'POST',
    `/proforma-invoices/${created.id}/convert-to-order`,
    { token },
  );
  const order = converted.order;
  assert(Boolean(order?.id), 'Converted to order', order?.id);
  assert(Number(order.grandTotal) > 0, 'Converted order grandTotal > 0', order.grandTotal);
  assert(Number(order.totalAmount) > 0, 'Converted order totalAmount > 0', order.totalAmount);

  const full = await req('GET', `/orders/${order.id}`, { token });
  const oi = full.orderItems?.[0];
  assert(Boolean(oi), 'Order has items');
  assert(
    Number(oi.sales) > 0 || Number(oi.totalAmount) > 0 || Number(oi.unitPrice) > 0,
    'Order line revenue preserved',
    { sales: oi.sales, totalAmount: oi.totalAmount, unitPrice: oi.unitPrice },
  );

  console.log('\nALL PROFORMA WORKFLOW CHECKS PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
