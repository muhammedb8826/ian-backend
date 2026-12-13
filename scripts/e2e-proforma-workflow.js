/**
 * Proforma workflow with supervisor approval:
 * - Create → PendingApproval
 * - Approve → Accepted → Convert (adminApproval true)
 * - Reject without approve; accept/convert blocked until Approved
 * - Rejected reopen → PendingApproval; prices editable before Accept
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

async function expectFail(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return !res.ok;
}

function assert(cond, label, detail) {
  if (!cond) {
    console.error('FAIL:', label, detail || '');
    process.exit(1);
  }
  console.log('OK:', label, detail != null ? detail : '');
}

function lineItem({
  itemId,
  serviceId,
  pricingId,
  uomId,
  baseUomId,
  qty,
  unitPrice,
  listUnitPrice,
  totalAmount,
  description,
}) {
  return {
    itemId,
    serviceId,
    pricingId,
    uomId,
    baseUomId,
    quantity: qty,
    unit: qty,
    unitPrice,
    listUnitPrice,
    isPriceOverridden: unitPrice !== listUnitPrice,
    totalAmount,
    level: 1,
    description,
    isDiscounted: false,
    discount: 0,
  };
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
  const refs = { itemId, serviceId, pricingId: pricing.id, uomId, baseUomId, qty };

  console.log('\n1) Create → PendingApproval (ignore Draft)');
  const created = await req('POST', '/proforma-invoices', {
    token,
    body: {
      series,
      customerId: customer.id,
      status: 'Draft',
      issueDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date()),
      validUntil: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date()),
      orderSource: 'E2E',
      totalAmount: lineTotal,
      tax,
      grandTotal,
      totalQuantity: qty,
      items: [
        lineItem({
          ...refs,
          unitPrice,
          listUnitPrice: unitPrice,
          totalAmount: lineTotal,
          description: 'Workflow test line',
        }),
      ],
    },
  });
  assert(
    created.status === 'PendingApproval',
    'Created as PendingApproval',
    created.status,
  );

  console.log('\n2) Accept/convert blocked before supervisor approve');
  assert(
    await expectFail('POST', `/proforma-invoices/${created.id}/accept`, {
      token,
    }),
    'Accept blocked while PendingApproval',
  );
  assert(
    await expectFail(
      'POST',
      `/proforma-invoices/${created.id}/convert-to-order`,
      { token },
    ),
    'Convert blocked while PendingApproval',
  );
  assert(
    await expectFail('POST', `/proforma-invoices/${created.id}/send`, {
      token,
    }),
    'Send blocked while PendingApproval',
  );

  console.log('\n3) Edit while PendingApproval');
  const editedPending = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 300,
      tax: 45,
      grandTotal: 345,
      items: [
        lineItem({
          ...refs,
          unitPrice: 150,
          listUnitPrice: unitPrice,
          totalAmount: 300,
          description: 'Revised pending price',
        }),
      ],
    },
  });
  assert(
    almostEqual(editedPending.grandTotal, 345),
    'PendingApproval price editable',
    editedPending.grandTotal,
  );

  console.log('\n4) Reject → reopen → PendingApproval');
  const rejected = await req('POST', `/proforma-invoices/${created.id}/reject`, {
    token,
  });
  assert(rejected.status === 'Rejected', 'Rejected from PendingApproval');

  const reopened = await req('POST', `/proforma-invoices/${created.id}/reopen`, {
    token,
    body: { status: 'PendingApproval' },
  });
  assert(
    reopened.status === 'PendingApproval',
    'Reopened as PendingApproval',
    reopened.status,
  );

  const revised = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 500,
      tax: 75,
      grandTotal: 575,
      items: [
        lineItem({
          ...refs,
          unitPrice: 250,
          listUnitPrice: unitPrice,
          totalAmount: 500,
          description: 'Post-reject revision',
        }),
      ],
    },
  });
  assert(almostEqual(revised.grandTotal, 575), 'Reopened quote prices editable');

  console.log('\n5) Supervisor approve → Sent → Accept → Convert');
  const approved = await req(
    'POST',
    `/proforma-invoices/${created.id}/approve`,
    { token },
  );
  assert(approved.status === 'Approved', 'Supervisor approved', approved.status);

  const sent = await req('POST', `/proforma-invoices/${created.id}/send`, {
    token,
  });
  assert(sent.status === 'Sent', 'Marked Sent after Approved');

  const editedSent = await req('PATCH', `/proforma-invoices/${created.id}`, {
    token,
    body: {
      totalAmount: 500,
      tax: 75,
      grandTotal: 575,
      items: [
        lineItem({
          ...refs,
          unitPrice: 250,
          listUnitPrice: unitPrice,
          totalAmount: 500,
          description: 'Ready to accept',
        }),
      ],
    },
  });
  assert(almostEqual(editedSent.grandTotal, 575), 'Sent still editable');

  const accepted = await req('POST', `/proforma-invoices/${created.id}/accept`, {
    token,
  });
  assert(accepted.status === 'Accepted', 'Accepted');
  assert(accepted.pricesLocked === true, 'Prices locked');

  assert(
    await expectFail('PATCH', `/proforma-invoices/${created.id}`, {
      token,
      body: { internalNote: 'should fail' },
    }),
    'Accepted proforma is not editable',
  );

  const converted = await req(
    'POST',
    `/proforma-invoices/${created.id}/convert-to-order`,
    { token },
  );
  const order = converted.order;
  assert(Boolean(order?.id), 'Converted to order', order?.id);
  assert(Number(order.grandTotal) > 0, 'Converted order grandTotal > 0', order.grandTotal);
  assert(
    order.adminApproval === true || order.adminApproval === 1,
    'Converted order adminApproval true',
    order.adminApproval,
  );

  const full = await req('GET', `/orders/${order.id}`, { token });
  assert(
    full.adminApproval === true || full.adminApproval === 1,
    'Order adminApproval persisted',
    full.adminApproval,
  );
  const oi = full.orderItems?.[0];
  assert(Boolean(oi), 'Order has items');
  assert(
    oi.adminApproval === true || oi.adminApproval === 1,
    'Order item adminApproval true',
    oi.adminApproval,
  );
  assert(
    Number(oi.sales) > 0 || Number(oi.totalAmount) > 0 || Number(oi.unitPrice) > 0,
    'Order line revenue preserved',
    { sales: oi.sales, totalAmount: oi.totalAmount, unitPrice: oi.unitPrice },
  );

  console.log('\n6) Second quote: approve then accept without Sent');
  const series2 = `E2E-PF-AP-${Date.now().toString().slice(-6)}`;
  const created2 = await req('POST', '/proforma-invoices', {
    token,
    body: {
      series: series2,
      customerId: customer.id,
      issueDate: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date()),
      validUntil: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date()),
      orderSource: 'E2E',
      totalAmount: lineTotal,
      tax,
      grandTotal,
      totalQuantity: qty,
      items: [
        lineItem({
          ...refs,
          unitPrice,
          listUnitPrice: unitPrice,
          totalAmount: lineTotal,
          description: 'Direct approve→accept',
        }),
      ],
    },
  });
  await req('POST', `/proforma-invoices/${created2.id}/approve`, { token });
  const accepted2 = await req(
    'POST',
    `/proforma-invoices/${created2.id}/accept`,
    { token },
  );
  assert(
    accepted2.status === 'Accepted',
    'Accept from Approved without Sent',
  );

  console.log('\nALL PROFORMA WORKFLOW CHECKS PASSED');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
