// node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/e2e-order-actors.js --units
// Independent numerical expectations. Only runs inside the actor test's temporary schema.
module.exports = async function audit({
  db,
  repo,
  add,
  call,
  ids,
  customerId,
  machineId,
  unitCategoryId,
  uomId,
  itemId,
  pricingId,
  line,
  date,
  later,
  R,
  S,
  F,
  D,
  O,
  W,
  A,
}) {
  if (
    !/^actor_test_[a-f0-9]{32}$/.test(db.options.database) ||
    db.options.port !== 33794
  )
    throw Error('Expected disposable actor database');
  let count = 0,
    fail = 0,
    n = 0;
  function check(label, actual, expected) {
    const ok = actual != null && Math.abs(Number(actual) - expected) < 0.00001;
    count++;
    if (!ok) fail++;
    console.log(
      'UNIT',
      ok ? 'PASS' : 'FAIL',
      label,
      'expected',
      expected,
      'got',
      actual,
    );
  }
  const vendorId = await add('vendors', {
    fullName: 'Unit supplier',
    phone: '0990000000',
  });
  const alt = await add('uom', {
    unitCategoryId,
    name: 'Pack',
    abbreviation: 'pk',
    conversionRate: 12,
    baseUnit: false,
  });
  await repo('unit_category').update(unitCategoryId, {
    constant: false,
    constantValue: 1,
  });
  await repo('uom').update(uomId, { conversionRate: 1 });
  await repo('pricing').update(pricingId, { costPrice: 2, sellingPrice: 5 });
  await call(A, 'post', 'user-machine', {
    machineId: [machineId],
    userId: ids[O],
  });
  const store = async () =>
    Number((await repo('items').findOneByOrFail({ id: itemId })).quantity);
  const operator = async () =>
    Number((await repo('operator_stock').findOneBy({ itemId }))?.quantity || 0);
  const reset = async () => {
    await repo('items').update(itemId, { quantity: 100 });
    await repo('operator_stock').update({ itemId }, { quantity: 0 });
  };
  async function purchase(quantity, unit) {
    const row = {
      ...line,
      uomId: alt,
      quantity,
      unit,
      unitPrice: 10,
      amount: quantity * 10,
      status: 'Purchased',
    };
    const p = await call(A, 'post', 'purchases', {
      vendorId,
      series: 'PO-' + ++n,
      status: 'Purchased',
      paymentMethod: 'supplier-credit',
      amount: quantity * 10,
      totalAmount: quantity * 10,
      orderDate: date,
      totalQuantity: quantity,
      purchaseItems: [row],
    });
    const saved = p.purchaseItems[0];
    return {
      saved,
      change: (status) =>
        call(A, 'patch', 'purchase-items/' + saved.id, { ...row, status }),
    };
  }
  async function issue(quantity, unit) {
    const request = {
      ...line,
      uomId: alt,
      quantity,
      unit,
      status: 'Requested',
    };
    const s = await call(O, 'post', 'sales', {
      series: 'REQ-' + ++n,
      operatorId: ids[O],
      status: 'Requested',
      orderDate: date,
      totalQuantity: quantity,
      saleItems: [request],
    });
    const url = 'sale-items/' + s.saleItems[0].id;
    await call(W, 'patch', url, { ...request, status: 'Stocked-out' });
    return () => call(W, 'patch', url, { ...request, status: 'Cancelled' });
  }
  async function job(fields, amount) {
    const input = {
      ...line,
      uomId: alt,
      ...fields,
      unitPrice: amount,
      listUnitPrice: amount,
      totalAmount: amount,
    };
    const pi = await call(R, 'post', 'proforma-invoices', {
      customerId,
      creditTerm: 'full_credit',
      issueDate: date,
      validUntil: later,
      orderSource: 'Test',
      totalAmount: amount,
      tax: 0,
      grandTotal: amount,
      totalQuantity: input.quantity,
      items: [input],
    });
    const path = 'proforma-invoices/' + pi.id + '/';
    for (const [role, step] of [
      [S, 'approve'],
      [R, 'send'],
      [R, 'accept'],
    ])
      await call(role, 'post', path + step, {});
    const { order } = await call(R, 'post', path + 'convert-to-order', {});
    const row = order.orderItems[0],
      item = 'order-items/' + row.id;
    await call(F, 'patch', 'orders/' + order.id + '/finance', {
      sign: true,
      customerId,
      creditTerm: 'full_credit',
      grandTotal: amount,
      transactions: [],
    });
    await call(D, 'patch', item, { orderId: order.id, status: 'Edited' });
    return {
      row,
      pi,
      print: () =>
        call(O, 'post', item + '/record-print', {
          mode: 'CUSTOM',
          quantity: 1,
        }),
    };
  }
  await reset();
  const first = await purchase(2, 24);
  check('stock before receiving', await store(), 100);
  await first.change('Approved');
  check('approval leaves warehouse unchanged', await store(), 100);
  await first.change('Received');
  check('2 packs of 12 received', await store(), 124);
  await first.change('Received');
  check('repeated receipt', await store(), 124);
  await reset();
  const concurrent = await purchase(2, 24);
  await Promise.all([
    concurrent.change('Received'),
    concurrent.change('Received'),
  ]);
  check('concurrent receipt posts once', await store(), 124);
  await concurrent.change('Cancelled');
  await concurrent.change('Cancelled');
  check('reverse receipt once', await store(), 100);
  const cancelled = await purchase(2, 24);
  await cancelled.change('Cancelled');
  check('cancel before receipt', await store(), 100);
  await reset();
  const reverse = await issue(2, 24);
  check('store issue', await store(), 76);
  check('operator issue', await operator(), 24);
  await reverse();
  check('returned to store', await store(), 100);
  check('operator return', await operator(), 0);
  await issue(2, 24);
  const pack = await job({ unit: 24, quantity: 2 }, 120);
  check('pack order base units', pack.row.unit, 24);
  check('pack order cost', pack.row.totalCost, 48);
  check('pack order sales', pack.row.sales, 120);
  await pack.print();
  check('first pack print', await operator(), 12);
  await pack.print();
  check('second pack print', await operator(), 0);
  await reset();
  const fractional = await purchase(1.5, 18);
  check('saved fractional purchase quantity', fractional.saved.quantity, 1.5);
  await fractional.change('Received');
  check('1.5 packs received', await store(), 118);
  await reset();
  const stale = await purchase(2, 2);
  await stale.change('Received');
  check('2 packs with stale client unit', await store(), 124);
  await reset();
  await issue(2, 2);
  check('issue 2 packs with stale client unit', await store(), 76);
  await reset();
  await repo('unit_category').update(unitCategoryId, {
    constant: true,
    constantValue: 1.5,
  });
  await repo('uom').update(alt, {
    conversionRate: 0.01,
    name: 'Centimetres',
    abbreviation: 'cm',
  });
  await repo('pricing').update(pricingId, {
    width: 1,
    height: 1,
    constant: true,
    costPrice: 40,
    sellingPrice: 100,
  });
  await repo('uom').update(alt, { abbreviation: 'm2', conversionRate: 1 });
  const square = await purchase(2.5, 2.5);
  await square.change('Received');
  check(
    'square metres do not get multiplied by roll width',
    await store(),
    102.5,
  );
  await reset();
  await repo('uom').update(alt, { abbreviation: 'cm', conversionRate: 0.01 });
  const roll = await purchase(400, 6);
  await roll.change('Received');
  check('400 cm times 1.5 m width', await store(), 106);
  await issue(400, 6);
  const banner = await job(
    { quantity: 2, width: 150, height: 100, unit: 3 },
    300,
  );
  check('two 150 x 100 cm banners in square metres', banner.row.unit, 3);
  check('banner cost', banner.row.totalCost, 120);
  check('banner sales', banner.row.sales, 300);
  await banner.print();
  check('6 m2 less one 1.5 m2 banner', await operator(), 4.5);
  await banner.print();
  check('6 m2 less both banners', await operator(), 3);
  const [usage] = await db.query(
    "SELECT COUNT(*) n FROM stock_movements WHERE location='operator_stock' AND delta=-1.5",
  );
  check('two partial prints in ledger', Number(usage.n), 2);
  await reset();
  await issue(100, 1.5);
  check('fractional issue store', await store(), 98.5);
  check('fractional issue operator', await operator(), 1.5);
  await reset();
  const decimal = await purchase(400, 6);
  await decimal.change('Received');
  check('decimal warehouse column 100 + 6', await store(), 106);
  await decimal.change('Received');
  check('decimal repeated receipt', await store(), 106);
  await reset();
  const pending = await purchase(400, 6);
  await pending.change('Cancelled');
  check('decimal cancel before receipt', await store(), 100);
  await reset();
  await issue(100, 1.5);
  check('decimal store issue', await store(), 98.5);
  const raw = Number(
    (await db.query('SELECT quantity FROM items WHERE id=?', [itemId]))[0]
      .quantity,
  );
  check('raw warehouse quantity', raw, 98.5);
  check('raw stock conservation', raw + (await operator()), 100);
  check(
    'decimal store + operator conservation',
    (await store()) + (await operator()),
    100,
  );
  const differences = await db.query('SELECT * FROM stock_discrepancies');
  check('movement ledger reconciles', differences.length, 0);
  console.log('UNIT RESULTS', count - fail, 'passed', fail, 'failed');
  if (fail) process.exitCode = 1;
};
