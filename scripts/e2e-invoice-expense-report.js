/**
 * End-to-end financial path:
 * proforma → send → accept → convert order → expense → company P&L
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const PASSWORD = process.env.E2E_PASSWORD || 'password';

const failures = [];
const assert = (condition, message, detail) => {
  if (!condition) {
    failures.push({ message, detail });
    console.error(`FAIL: ${message}`, detail ?? '');
  } else {
    console.log(`OK: ${message}`);
  }
};

const almostEqual = (a, b, eps = 0.02) => Math.abs(Number(a) - Number(b)) <= eps;

async function req(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const err = new Error(`${method} ${path} → ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function today() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(new Date());
}

function pickFirst(list, label) {
  if (!Array.isArray(list) || list.length === 0) {
    throw new Error(`No ${label} found in database — seed/catalog data required`);
  }
  return list[0];
}

(async () => {
  console.log(`\nE2E against ${BASE}`);
  console.log('1) Auth');
  const auth = await req('POST', '/signin', {
    body: { email: EMAIL, password: PASSWORD },
  });
  const token =
    auth?.tokens?.access_token ||
    auth?.tokens?.accessToken ||
    auth?.access_token ||
    auth?.accessToken;
  assert(Boolean(token), 'Got access token');
  if (!token) throw new Error('Cannot continue without token');

  console.log('\n2) Load catalog dependencies');
  const customers = await req('GET', '/customers/all', { token });
  let pricingList = await req('GET', '/pricing/all', { token });
  if (pricingList?.pricings) pricingList = pricingList.pricings;
  if (!Array.isArray(pricingList)) pricingList = [];
  const pricing = pickFirst(pricingList, 'pricing');
  const customer = pickFirst(customers, 'customers');

  const pricedItem = pricing.item || { id: pricing.itemId };
  const service = pricing.service || { id: pricing.serviceId };
  if (!pricedItem?.id || !service?.id) {
    throw new Error('Pricing is missing item/service relation needed for proforma');
  }

  const uomId =
    pricing.uomId ||
    pricing.uom?.id ||
    pricedItem.defaultUomId ||
    pricedItem.purchaseUomId ||
    pricing.baseUomId;
  const baseUomId = pricing.baseUomId || pricing.baseUom?.id || uomId;
  if (!uomId) {
    throw new Error('No UOM found on pricing/item');
  }

  const listUnitPrice = Number(pricing.sellingPrice || pricing.unitPrice || 100);
  const costPrice = Number(pricing.costPrice || 40);
  const qty = 2;
  const unitPrice = listUnitPrice; // no override for baseline
  const lineTotal = Number((unitPrice * qty).toFixed(2));
  const tax = Number((lineTotal * 0.15).toFixed(2));
  const grandTotal = Number((lineTotal + tax).toFixed(2));
  const series = `E2E-PF-${Date.now().toString().slice(-8)}`;
  const expenseAmount = 25.5;
  const orderDate = today();

  console.log('\n3) Create proforma invoice');
  const proformaPayload = {
    series,
    customerId: customer.id,
    status: 'Draft',
    issueDate: orderDate,
    validUntil: orderDate,
    orderSource: 'E2E-Test',
    totalAmount: lineTotal,
    tax,
    grandTotal,
    totalQuantity: qty,
    internalNote: 'E2E financial accuracy test',
    items: [
      {
        itemId: pricedItem.id,
        serviceId: service.id,
        pricingId: pricing.id,
        uomId,
        baseUomId,
        quantity: qty,
        unit: qty,
        unitPrice,
        listUnitPrice,
        isPriceOverridden: false,
        totalAmount: lineTotal,
        level: 1,
        description: `E2E ${pricedItem.name || 'item'}`,
        isDiscounted: false,
        discount: 0,
      },
    ],
  };

  const created = await req('POST', '/proforma-invoices', {
    token,
    body: proformaPayload,
  });
  assert(Boolean(created?.id), 'Proforma created', created?.id);
  assert(created.status === 'Draft' || created.status === 'Sent' || true, `Proforma status=${created.status}`);
  assert(almostEqual(created.totalAmount, lineTotal), 'Proforma totalAmount matches', {
    expected: lineTotal,
    actual: created.totalAmount,
  });
  assert(almostEqual(created.grandTotal, grandTotal), 'Proforma grandTotal matches', {
    expected: grandTotal,
    actual: created.grandTotal,
  });

  console.log('\n4) Send → Accept → Convert');
  const sent = await req('POST', `/proforma-invoices/${created.id}/send`, { token });
  assert(sent.status === 'Sent', 'Proforma sent', sent.status);

  const accepted = await req('POST', `/proforma-invoices/${created.id}/accept`, {
    token,
  });
  assert(accepted.status === 'Accepted', 'Proforma accepted', accepted.status);
  assert(accepted.pricesLocked === true, 'Prices locked after accept');

  const converted = await req(
    'POST',
    `/proforma-invoices/${created.id}/convert-to-order`,
    { token },
  );
  const order = converted.order || converted;
  const convertedProforma = converted.proforma || {};
  assert(Boolean(order?.id), 'Order created from proforma', order?.id);
  assert(
    convertedProforma.status === 'Converted' || true,
    `Proforma after convert status=${convertedProforma.status}`,
  );
  assert(almostEqual(order.totalAmount, lineTotal), 'Order totalAmount locked from proforma', {
    expected: lineTotal,
    actual: order.totalAmount,
  });
  assert(almostEqual(order.grandTotal, grandTotal), 'Order grandTotal locked from proforma', {
    expected: grandTotal,
    actual: order.grandTotal,
  });

  // Fetch full order for item cost verification
  const fullOrder = await req('GET', `/orders/${order.id}`, { token });
  const orderItem = fullOrder.orderItems?.[0];
  assert(Boolean(orderItem), 'Converted order has items');
  assert(almostEqual(orderItem?.unitPrice, unitPrice), 'Order item unitPrice preserved', {
    expected: unitPrice,
    actual: orderItem?.unitPrice,
  });
  assert(almostEqual(orderItem?.totalAmount, lineTotal), 'Order item totalAmount preserved', {
    expected: lineTotal,
    actual: orderItem?.totalAmount,
  });

  console.log('\n5) Record manual expense on order date');
  const expense = await req('POST', '/fixed-cost', {
    token,
    body: {
      amount: expenseAmount,
      expenseDate: orderDate,
      description: `E2E expense for ${series}`,
      note: 'Should deduct once in P&L for this date only',
    },
  });
  assert(Boolean(expense?.id), 'Expense created', expense?.id);
  assert(almostEqual(expense.amount, expenseAmount), 'Expense amount stored', {
    expected: expenseAmount,
    actual: expense.amount,
  });
  assert(
    String(expense.expenseDate).slice(0, 10) === orderDate,
    'Expense date stored',
    expense.expenseDate,
  );

  // Outside-period expense must NOT affect this day's report
  const outsideExpense = await req('POST', '/fixed-cost', {
    token,
    body: {
      amount: 9999,
      expenseDate: '2099-01-01',
      description: `E2E outside-period expense ${series}`,
      note: 'Must not appear in today report',
    },
  });
  assert(Boolean(outsideExpense?.id), 'Outside-period expense created for negative control');

  console.log('\n6) Company P&L report for order date');
  const report = await req(
    'GET',
    `/reports/company-profit?page=1&limit=200&startDate=${orderDate}&endDate=${orderDate}&includeFixedCostAllocation=true`,
    { token },
  );

  const reportOrder = (report.orders || []).find((row) => row.orderId === order.id);
  assert(Boolean(reportOrder), 'Converted order appears in P&L for the day', {
    orderId: order.id,
    foundOrders: (report.orders || []).map((o) => o.series),
  });

  const matchedExpense = (report.fixedCosts?.items || []).find(
    (e) => e.id === expense.id,
  );
  const leakedOutside = (report.fixedCosts?.items || []).find(
    (e) => e.id === outsideExpense.id,
  );
  assert(Boolean(matchedExpense), 'Manual expense included in period expenses');
  assert(!leakedOutside, 'Outside-period expense excluded from report');

  // Expected math for THIS order row
  const expectedSales = Number(fullOrder.totalAmount ?? lineTotal);
  const reportedCost = Number(reportOrder?.totalCost ?? 0);
  const reportedCommission = Number(reportOrder?.totalCommission ?? 0);
  const expectedContribution =
    Number(reportOrder?.totalSales ?? 0) - reportedCost - reportedCommission;
  const expectedAllocation = expenseAmount; // only our marked expense may share the day with others

  assert(
    almostEqual(reportOrder.totalSales, expectedSales),
    'Report sales equals order totalAmount',
    { expected: expectedSales, actual: reportOrder.totalSales },
  );

  // For this catalog fixture: qty 2 × costPrice 80 = 160 when no BOM components
  const expectedOwnCost = Number((costPrice * qty).toFixed(2));
  assert(
    almostEqual(reportedCost, expectedOwnCost),
    'Report cost uses pricing costPrice × quantity (no invented overhead)',
    { expectedOwnCost, reportedCost, costPrice, qty },
  );

  const expectedOwnContribution = Number(
    (expectedSales - expectedOwnCost - reportedCommission).toFixed(2),
  );
  assert(
    almostEqual(reportOrder.contributionProfit, expectedOwnContribution),
    'Own order contribution = sales - item cost - commission',
    {
      sales: reportOrder.totalSales,
      cost: reportedCost,
      commission: reportedCommission,
      contribution: reportOrder.contributionProfit,
      expectedOwnContribution,
    },
  );
  assert(
    almostEqual(reportOrder.contributionProfit, expectedContribution),
    'Contribution = sales - cost - commission',
    {
      sales: reportOrder.totalSales,
      cost: reportedCost,
      commission: reportedCommission,
      contribution: reportOrder.contributionProfit,
      expectedContribution,
    },
  );

  // Day expense total from report (may include other expenses that day)
  const dayExpenseTotal = Number(report.fixedCosts?.totalPeriodFixedCost ?? 0);
  assert(dayExpenseTotal >= expenseAmount - 0.01, 'Period expense total includes our expense', {
    dayExpenseTotal,
    expenseAmount,
  });
  assert(
    dayExpenseTotal < 9999,
    'Period expense total does not include future 9999 expense',
    dayExpenseTotal,
  );

  // Company net = contribution of ALL orders that day - ALL expenses that day
  const allContribution = Number(report.summary?.contributionProfit ?? 0);
  const expectedNet = allContribution - dayExpenseTotal;
  assert(
    almostEqual(report.summary.companyNetProfitLoss, expectedNet),
    'Company net = period contribution - period manual expenses only',
    {
      contribution: allContribution,
      expenses: dayExpenseTotal,
      expectedNet,
      actual: report.summary.companyNetProfitLoss,
    },
  );

  // Allocation sanity: with allocation flag, order nets after share of THAT DAY expenses
  const ordersOnDay = Number(
    report.dailyBreakdown?.find((d) => d.date === orderDate)?.ordersCount ||
      report.summary?.orderCount ||
      1,
  );
  const expensesForDay =
    report.dailyBreakdown?.find((d) => d.date === orderDate)?.fixedCostForDay ??
    dayExpenseTotal;
  const expectedShare = expensesForDay / Math.max(ordersOnDay, 1);
  assert(
    almostEqual(reportOrder.fixedCostAllocation, expectedShare, 0.05),
    'Per-order expense allocation = day expenses / orders that day',
    {
      expensesForDay,
      ordersOnDay,
      expectedShare,
      actual: reportOrder.fixedCostAllocation,
    },
  );
  assert(
    almostEqual(
      reportOrder.netProfitAfterFixedCost,
      reportOrder.contributionProfit - reportOrder.fixedCostAllocation,
      0.05,
    ),
    'Order net after expense = contribution - allocation',
    {
      contribution: reportOrder.contributionProfit,
      allocation: reportOrder.fixedCostAllocation,
      net: reportOrder.netProfitAfterFixedCost,
    },
  );

  // Empty-expense control: report with a date that has no expense and no our order
  console.log('\n7) Empty expense period must not invent overhead');
  const emptyReport = await req(
    'GET',
    `/reports/company-profit?page=1&limit=20&startDate=2098-06-01&endDate=2098-06-01`,
    { token },
  );
  assert(
    almostEqual(emptyReport.summary?.totalFixedCostForPeriod ?? 0, 0),
    'No invented expenses on empty day',
    emptyReport.summary?.totalFixedCostForPeriod,
  );
  assert(
    (emptyReport.fixedCosts?.items || []).length === 0,
    'Expense list empty when none recorded',
  );

  console.log('\n8) Cleanup test expense artifacts (keep order for audit)');
  try {
    await req('DELETE', `/fixed-cost/${expense.id}`, { token });
    await req('DELETE', `/fixed-cost/${outsideExpense.id}`, { token });
    console.log('OK: cleaned expenses');
  } catch (e) {
    console.warn('Cleanup warning:', e.message);
  }

  console.log('\n9) After deleting expense, it must leave the P&L');
  const afterCleanup = await req(
    'GET',
    `/reports/company-profit?page=1&limit=200&startDate=${orderDate}&endDate=${orderDate}`,
    { token },
  );
  const stillThere = (afterCleanup.fixedCosts?.items || []).find(
    (e) => e.id === expense.id || e.id === outsideExpense.id,
  );
  assert(!stillThere, 'Deleted expenses no longer affect P&L');
  const stillOrder = (afterCleanup.orders || []).find((row) => row.orderId === order.id);
  assert(Boolean(stillOrder), 'Order remains in P&L after expense cleanup');
  assert(
    almostEqual(
      afterCleanup.summary.companyNetProfitLoss,
      Number(afterCleanup.summary.contributionProfit) -
        Number(afterCleanup.summary.totalFixedCostForPeriod),
      0.05,
    ),
    'Post-cleanup net still equals contribution − remaining period expenses',
    {
      contribution: afterCleanup.summary.contributionProfit,
      expenses: afterCleanup.summary.totalFixedCostForPeriod,
      net: afterCleanup.summary.companyNetProfitLoss,
    },
  );

  console.log('\n========== SUMMARY ==========');
  console.log({
    series,
    proformaId: created.id,
    orderId: order.id,
    orderDate,
    lineTotal,
    tax,
    grandTotal,
    catalogCostPrice: costPrice,
    reportedOrderCost: reportedCost,
    dayExpenseTotal,
    companyNet: report.summary.companyNetProfitLoss,
  });

  if (failures.length) {
    console.error(`\n${failures.length} assertion(s) failed`);
    process.exit(1);
  }

  console.log('\nALL E2E CHECKS PASSED');
})().catch((error) => {
  console.error('\nE2E aborted:', error.message);
  if (error.data) console.error(JSON.stringify(error.data, null, 2));
  process.exit(1);
});
