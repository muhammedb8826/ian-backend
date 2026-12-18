// Run via node -r ts-node/register/transpile-only -r tsconfig-paths/register scripts/e2e-order-actors.js
// Requires a disposable local MySQL instance on 33794. Only uses a fresh random schema.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const database = 'actor_test_' + randomUUID().replaceAll('-', '');
Object.assign(process.env, {
  DB_HOST: '127.0.0.1',
  DB_PORT: '33794',
  DB_USERNAME: 'root',
  DB_PASSWORD: '',
  DB_DATABASE: database,
  DB_LOGGING: 'false',
});
const { DataSource } = require('typeorm');
const { AppModule } = require('../src/app.module');
const { NestFactory } = require('@nestjs/core');
const { ValidationPipe } = require('@nestjs/common');
const {
  PERMISSION_CATALOG,
  DEFAULT_ROLE_PERMISSIONS,
} = require('../src/rbac/permission-catalog');
const http = require('supertest');
async function run() {
  const conn = await require('mysql2/promise').createConnection({
    host: '127.0.0.1',
    port: 33794,
    user: 'root',
  });
  await conn.query('CREATE DATABASE ' + database);
  let app;
  try {
    app = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
    });
    const db = app.get(DataSource);
    assert.equal(db.options.database, database);
    assert.equal(db.options.port, 33794);
    await db.synchronize();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
    const repo = (t) => db.getRepository(t);
    async function add(t, fields = {}) {
      const row = { id: randomUUID(), ...fields };
      for (const c of repo(t).metadata.columns) {
        if (
          c.isNullable ||
          c.default !== undefined ||
          c.isGenerated ||
          c.isCreateDate ||
          c.isUpdateDate ||
          c.propertyName in row
        )
          continue;
        row[c.propertyName] =
          c.enum?.[0] ??
          (c.type === String || c.type === 'varchar' ? 'Test' : 1);
      }
      await repo(t).insert(row);
      return row.id;
    }
    const tokens = {},
      ids = {};
    async function call(role, method, path, body, deny = false) {
      const req = http(app.getHttpServer())[method]('/' + path);
      if (tokens[role]) req.set('Authorization', 'Bearer ' + tokens[role]);
      const res = await req.send(body);
      const ok = deny
        ? [400, 403, 409].includes(res.status)
        : res.status >= 200 && res.status < 300;
      console.log(
        ok ? 'PASS' : 'FAIL',
        role,
        path.replace(/[0-9a-f-]{36}/g, 'id'),
        res.status,
        deny ? res.body.message : '',
      );
      if (!ok)
        throw Error(
          deny ? 'Expected rejection' : JSON.stringify(res.body).slice(0, 400),
        );
      return res.body;
    }
    const perms = {};
    for (const p of PERMISSION_CATALOG)
      perms[p.code] = await add('rbac_permission', p);
    const password = randomUUID(),
      hash = await require('bcrypt').hash(password, 4);
    const R = 'RECEPTION',
      S = 'SUPERVISOR',
      F = 'FINANCE',
      D = 'GRAPHIC_DESIGNER',
      O = 'OPERATOR',
      W = 'STORE_REPRESENTATIVE',
      A = 'ADMIN';
    for (const roles of [R, S, F, D, O, W, A, 'PURCHASER', 'USER']) {
      const roleId = await add('rbac_role', {
        code: roles,
        name: roles,
        isActive: true,
      });
      const codes = DEFAULT_ROLE_PERMISSIONS[roles];
      await repo('rbac_role_permission').insert(
        [...new Set(codes)].map((code) => ({
          id: randomUUID(),
          roleId,
          permissionId: perms[code],
        })),
      );
      const email = roles.toLowerCase() + '@example.com';
      ids[roles] = await add('user', {
        roleId,
        roles,
        email,
        password: hash,
        is_active: true,
        phone: '090000000' + Object.keys(ids).length,
      });
      tokens[roles] = (
        await call(roles, 'post', 'signin', { email, password })
      ).tokens.accessToken;
    }
    const {
      ReceptionDelivery1791000000000,
    } = require('../src/migrations/1791000000000-ReceptionDelivery');
    const migration = new ReceptionDelivery1791000000000();
    const runner = db.createQueryRunner();
    try {
      const {
        OperationsReports1793000000000,
      } = require('../src/migrations/1793000000000-OperationsReports');
      const operationsMigration = new OperationsReports1793000000000();
      await operationsMigration.up(runner);
      const {PaymentAccounts1794000000000}=require('../src/migrations/1794000000000-PaymentAccounts');
      const accountsMigration=new PaymentAccounts1794000000000();
      await accountsMigration.up(runner);
      const {StockUnits1795000000000}=require('../src/migrations/1795000000000-StockUnits');
      await runner.query('ALTER TABLE operator_stock MODIFY quantity INT NOT NULL');
      await new StockUnits1795000000000().up(runner);
      const {CustomerCredit1796000000000}=require('../src/migrations/1796000000000-CustomerCredit');
      await new CustomerCredit1796000000000().up(runner);
      const {CreditLevels1797000000000}=require('../src/migrations/1797000000000-CreditLevels');
      await new CreditLevels1797000000000().up(runner);
      await accountsMigration.down(runner);
      await accountsMigration.up(runner);
      const deliveryRoles = async () =>
        (
          await runner.query(
            "SELECT r.code FROM rbac_role r JOIN rbac_role_permission rp ON r.id=rp.roleId JOIN rbac_permission p ON p.id=rp.permissionId WHERE p.code='jobs.deliver' ORDER BY r.code",
          )
        ).map((row) => row.code);
      assert.deepEqual(await deliveryRoles(), [R]);
      const {
        PaymentMethods1792000000000,
      } = require('../src/migrations/1792000000000-PaymentMethods');
      await new PaymentMethods1792000000000().up(runner);
      await migration.down(runner);
      assert.deepEqual(await deliveryRoles(), [A, S]);
      await migration.up(runner);
      await migration.up(runner);
      assert.deepEqual(await deliveryRoles(), [R]);
      console.log('PASS delivery migration and rollback');
    } finally {
      await runner.release();
    }
    const customerId = await add('customers', {
      customerType: 'walk_in',
      fullName: 'Test Customer',
      phone: '0911111111',
    });
    const machineId = await add('machine'),
      unitCategoryId = await add('unit_category'),
      uomId = await add('uom', { unitCategoryId, baseUnit: true });
    const itemId = await add('items', {
      machineId,
      unitCategoryId,
      defaultUomId: uomId,
      purchaseUomId: uomId,
      quantity: 100,
    });
    const serviceId = await add('services', { machineId, itemId });
    const pricingId = await add('pricing', {
      serviceId,
      itemId,
      baseUomId: uomId,
      sellingPrice: 100,
    });
    const date = new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Africa/Nairobi',
      }).format(new Date()),
      later = new Date(Date.parse(date) + 86400000 * 5)
        .toISOString()
        .slice(0, 10);
    const line = {
      itemId,
      serviceId,
      pricingId,
      uomId,
      baseUomId: uomId,
      quantity: 2,
      unit: 2,
      unitPrice: 200,
      listUnitPrice: 200,
      totalAmount: 200,
      level: 1,
      description: 'Print',
      isDiscounted: false,
      discount: 0,
    };
    const facility='customers/'+customerId+'/credit';
    const levels='customers/credit-levels';
    const levelIds={};
    const makeLevel=(amount,blocked=false)=>call(A,'post',levels,{id:levelIds[amount],name:'Level '+amount,limit:amount,blocked});
    await call(S,'post',levels,{name:'No',limit:1,blocked:false},true);
    await call(A,'post',levels,{name:'Too much',limit:300001,blocked:false},true);
    for(const amount of [100,100001,100000,300000,500,229,230,400])levelIds[amount]=(await makeLevel(amount)).id;
    const limit=(actor,amount,deny=false)=>call(actor,'patch',facility,{levelId:levelIds[amount]??99999},deny);
    await limit(R,100,true);
    await limit(S,100001,true);
    await limit(A,300001,true);
    await limit(S,100000);
    await limit(A,300000);
    await limit(S,500,true);
    if (process.argv.includes('--units')) {
      return await require('./audit-units')({
        db,repo,add,call,ids,customerId,machineId,unitCategoryId,uomId,itemId,
        pricingId,line,date,later,R,S,F,D,O,W,A
      });
    }
    for (const [creditTerm, advance] of [
      ['advance_30', 69],
      ['advance_50', 115],
      ['full_payment', 230],
      ['full_credit', 0],
    ]) {
      console.log('SCENARIO', creditTerm);
      const split=creditTerm==='full_credit';
      const quote = {
        customerId,
        series: 'PF-' + creditTerm,
        creditTerm,
        issueDate: date,
        validUntil: later,
        orderSource: 'Test',
        totalAmount: 200,
        tax: 30,
        grandTotal: 230,
        totalQuantity: 2,
        items: [line],
      };
      if (creditTerm === 'advance_30') {
        await call(
          R,
          'post',
          'proforma-invoices',
          { ...quote, issueDate: '2001-01-01' },
          true,
        );
        await call(
          R,
          'post',
          'proforma-invoices',
          { ...quote, issueDate: later, validUntil: date },
          true,
        );
        await call(
          R,
          'post',
          'proforma-invoices',
          { ...quote, validUntil: undefined },
          true,
        );
      }
      await call(R,'post','orders',{...quote,orderItems:[line],orderDate:date,deliveryDate:later,internalNote:'Walk in',adminApproval:true},true);
      const reduced={...quote,items:[{...line,unitPrice:150,listUnitPrice:1,totalAmount:150}]};
      await call(R,'post','proforma-invoices',reduced,true);
      const pi = await call(R, 'post', 'proforma-invoices', quote);
      await call(R,'patch','proforma-invoices/'+pi.id,reduced,true);
      await call(S,'patch','proforma-invoices/'+pi.id,reduced);
      await call(A,'patch','proforma-invoices/'+pi.id,quote);
      const notice = async (role,title,expected=true,series=pi.series) => {
        const rows=await call(role,'get','orders/notifications');
        assert.equal(rows.some(row=>row.series===series && row.title.includes(title)),expected,role+' '+title+' '+JSON.stringify(rows));
      };
      await notice(S,'Review proforma');
      await notice(A,'Review proforma');
      assert.deepEqual(await call('USER','get','orders/notifications'),[]);
      await notice(D,'Review proforma',false);
      assert.equal(pi.series, 'PI-'+String(['advance_30','advance_50','full_payment','full_credit'].indexOf(creditTerm)+1).padStart(4,'0')+'-'+date.slice(0,4));
      assert.equal(pi.deliveryDate ?? null, null);
      assert.equal(pi.fileNames?.length ?? 0, 0);
      assert.equal(
        (Date.parse(pi.validUntil) - Date.parse(pi.issueDate)) / 86400000,
        5,
      );
      const path = 'proforma-invoices/' + pi.id + '/';
      await call(R, 'post', path + 'accept', {}, true);
      await call(R, 'post', path + 'approve', {}, true);
      await call(S, 'post', path + 'approve', {});
      await call(R, 'post', path + 'send', {});
      await call(R, 'post', path + 'accept', {});
      await notice(R,'Convert to order');
      if(split){
        await limit(A,229);
        await call(R,'post',path+'convert-to-order',{},true);
        await limit(S,230);
        await call(A,'post',levels,{id:levelIds[230],name:'Level 230',limit:215,blocked:false});
        assert.equal((await call(S,'get',facility)).available,215);
        await makeLevel(230,true);
        await limit(S,400,true);
        assert.equal((await call(S,'get',facility)).available,0);
        await call(R,'post',path+'convert-to-order',{},true);
        await makeLevel(230,false);
      }
      const { order } = await call(R, 'post', path + 'convert-to-order', {});
      if(split)assert.deepEqual(await call(S,'get',facility),{levelId:levelIds[230],level:'Level 230',blocked:false,limit:230,used:230,available:0});
      assert.equal(order.series, pi.series);
      assert.equal(order.orderItems[0].description,'Print');
      await notice(F,'Gate 1');
      await notice(D,'Design',false);
      await notice(R,'Convert to order',false);
      await call(R, 'post', path + 'convert-to-order', {}, true);
      const job = 'orders/' + order.id,
        item = 'order-items/' + order.orderItems[0].id;
      const state = async () => {
        const o = await call(F, 'get', job);
        console.log(o.nextDepartment);
        return o;
      };
      const design = { orderId: order.id, status: 'Edited' };
      await call(D, 'patch', item, design, true);
      const finance = {
        sign: true,
        customerId,
        creditTerm,
        grandTotal: 230,
        transactions: [],
      };
      const sign = (deny = false) =>
        call(F, 'patch', job + '/finance', finance, deny);
      await call(R, 'patch', job + '/finance', finance, true);
      await call(
        F,
        'patch',
        job + '/finance',
        { ...finance, customerId: randomUUID() },
        true,
      );
      const receipt = (amount) => ({
        amount,
        status: 'Paid',
        paymentMethod: 'cash',
        date,
        reference: 'receipt-' + amount,
      });
      if (advance) {
        finance.transactions = [{ ...receipt(advance), status: 'Pending' }];
        await sign(true);
        finance.transactions = [receipt(advance - 0.01)];
        await sign(true);
      }
      finance.transactions = advance ? [receipt(advance)] : [];
      await sign();
      finance.transactions = (await state()).paymentTerm[0].transactions;
      await sign(true);
      await notice(D,'Design');
      await call(D, 'patch', item, design);
      await notice(D,'Design',false);
      assert.equal((await state()).nextDepartment, 'Production');
      const queue = async () =>
        (await call(O, 'get', 'orders/all')).find((job) => job.id === order.id);
      const details = () => call(O, 'get', 'order-items/' + order.id);
      if (creditTerm === 'advance_30') {
        await notice(O,'Production',false);
        assert.equal(await queue(), undefined);
        assert.equal((await details()).length, 0);
      }
      const print = (deny = false) =>
        call(O, 'post', item + '/record-print', { mode: 'ALL' }, deny);
      if (creditTerm === 'advance_30') await print(true);
      if (creditTerm === 'advance_30')
        await call(A, 'post', 'user-machine', {
          machineId: [machineId],
          userId: ids[O],
        });
      assert.equal((await queue()).orderItems[0].id, order.orderItems[0].id);
      assert.equal((await details())[0].status, 'Edited');
      await print(true);
      const stock = async () =>
        Number((await repo('items').findOneByOrFail({ id: itemId })).quantity);
      const initial = await stock();
      const request = { ...line, status: 'Requested' };
      const sale = await call(O, 'post', 'sales', {
        series: 'ISSUE-' + creditTerm,
        operatorId: ids[O],
        status: 'Requested',
        orderDate: date,
        totalQuantity: 2,
        note: order.series,
        saleItems: [request],
      });
      assert.equal(await stock(), initial);
      const issue = 'sale-items/' + sale.saleItems[0].id;
      await notice(O,'Production');
      await notice(S,'Review stock request',true,sale.series);
      await call(S,'patch',issue,{...request,status:'Approved'});
      await notice(W,'Issue materials',true,sale.series);
      await call(W, 'patch', issue, { ...request, status: 'Stocked-out' });
      assert.equal(await stock(), initial - 2);
      await call(R, 'post', item + '/record-print', { mode: 'ALL' }, true);
      if(split)await call(O,'post',item+'/record-print',{mode:'CUSTOM',quantity:1});
      else await print();
      await notice(S,'Quality control');
      const daily = 'reports/operator-day?day=' + date;
      await call(F, 'get', daily, undefined, true);
      const activity = await call(O, 'get', daily);
      assert.ok(
        activity.events.some(
          (e) =>
            e.orderId === order.id &&
            e.actorId === ids[O] &&
            e.quantity === (split?1:2) &&
            e.machine,
        ),
      );
      await call(O, 'put', 'reports/operator-day', {
        day: date,
        summary: 'Printed ' + order.series,
        blockers: 'None',
      });
      const shifts = await call(S, 'get', daily);
      assert.equal(shifts.reports.length, 1);
      assert.equal(shifts.reports[0].summary, 'Printed ' + order.series);
      await call(
        R,
        'post',
        item + '/record-quality-control',
        { additionalQuantity: 1 },
        true,
      );
      await sign(true);
      const qc = () =>
        call(S, 'post', item + '/record-quality-control', {
          additionalQuantity: 1,
        });
      await qc();
      if(!split)await qc();
      await notice(F,'Gate 2');
      await notice(R,'Ready for delivery',false);
      assert.equal((await state()).nextDepartment, 'Finance (Gate 2)');
      const deliver = (role, deny) =>
        call(
          role,
          'post',
          item + '/record-delivery',
          { additionalQuantity: 2 },
          deny,
        );
      await deliver(R, true);
      assert.equal(
        (await call(R, 'get', 'reports/delivery-notes/' + order.id)).length,
        0,
      );
      if (advance > 0 && advance < 230) {
        await sign(true);
        finance.transactions.push(receipt(230 - advance));
      }
      await sign();
      finance.transactions = (await state()).paymentTerm[0].transactions;
      await sign(true);
      await deliver(O, true);
      await deliver(S, true);
      await deliver(A, true);
      await deliver(F, true);
      await deliver(D, true);
      await deliver(W, true);
      assert.equal((await state()).nextDepartment, 'Reception (Delivery)');
      assert.equal((await state()).status,'Ready for Delivery');
      assert.equal((await call(R,'get','orders?status=Ready%20for%20Delivery&limit=10')).total,1);
      await notice(R,'Ready for delivery');
      await notice(F,'Gate 2',false);
      const notes = 'reports/delivery-notes/' + order.id;
      assert.equal((await call(R, 'get', notes)).length, 0);
      await call(O, 'get', notes, undefined, true);
      const partial = await call(R, 'post', item + '/record-delivery', {
        additionalQuantity: 1,
      });
      const first = (await call(R, 'get', notes))[0];
      assert.equal(first.id, partial.deliveryEventId);
      assert.equal(first.remaining, 1);
      assert.equal(first.quantity, 1);
      if(split){
        assert.equal((await state()).nextDepartment,'Production');
        assert.equal((await state()).status,'Partially Delivered');
        await notice(R,'Ready for delivery',false);
        assert.equal((await call(F,'get','orders?status=Partially%20Delivered')).total,1);
        await call(R,'post',item+'/record-delivery',{additionalQuantity:1},true);
        assert.equal((await queue()).orderItems[0].status,'Until Delivery');
        assert.equal((await details()).length,1);
        await print();
        await qc();
        assert.equal((await state()).nextDepartment,'Finance (Gate 2)');
        await call(R,'post',item+'/record-delivery',{additionalQuantity:1},true);
        await sign();
        console.log('PASS separate Gate 2 per completed batch');
      }
      const last = await call(R, 'post', item + '/record-delivery', {
        additionalQuantity: 1,
      });
      const issued = await call(S, 'get', notes);
      assert.equal(issued.length, 2);
      assert.equal(
        issued.find((note) => note.id === last.deliveryEventId).remaining,
        0,
      );
      assert.deepEqual(
        issued.find((note) => note.id === partial.deliveryEventId),
        first,
      );
      await deliver(R, true);
      assert.equal((await call(R, 'get', notes)).length, 2);
      const final = await state();
      assert.equal(final.status, 'Delivered');
      await notice(R,'Ready for delivery',false);
      assert.equal(final.handoff.history.at(-1).actor, ids[R]);
      assert.equal(final.handoff.confirmed, true);
      assert.equal(
        Number(final.paymentTerm[0].remainingAmount),
        advance ? 0 : 230,
      );
      assert.equal(await stock(), initial - 2);
      console.log(
        'Delivered',
        creditTerm,
        final.handoff.history.map((e) => e.role).join(','),
      );
      if (creditTerm === 'full_credit') {
        const list = (query) => call(F, 'get', 'orders?limit=2&' + query);
        const first = await list('page=1&search=PI-');
        const second = await list('page=2&search=PI-');
        assert.equal(first.total, 4);
        assert.equal((await list('status=Delivered')).total,4);
        assert.equal((await list('status=Pending')).total,0);
        assert.equal(Number(first.grandTotalSum), 920);
        assert.equal(new Set([...first.orders, ...second.orders].map(row => row.id)).size, 4);
        const outstanding = await list('paymentStatus=Not%20Paid&search=PI-0004');
        assert.equal(outstanding.total, 1);
        assert.equal(outstanding.orders[0].id, order.id);
        assert.equal(Number(outstanding.grandTotalSum), 230);
        assert.equal((await list('deliveryDate=2000-01-01')).total, 0);
        assert.equal((await list('endDate=2000-01-01')).total, 0);
        assert.equal((await list('startDate=2099-01-01')).total, 0);
        for (const endpoint of [
          'services', 'non-stock-services', 'file-path', 'discounts', 'pricing',
          'user-machine', 'fixed-cost', 'unit-category', 'commissions', 'sales', 'purchase-items/all',
        ]) {
          const result = await call(A, 'get', endpoint + '?limit=2&search=no-such-record-123');
          assert.equal(result.total, 0, endpoint);
        }
        console.log('Pagination and filters passed');
        const report =
          'reports/customer-financials?start=' + date + '&end=' + date;
        await call(O, 'get', report, undefined, true);
        const customer = (await call(F, 'get', report))[0];
        assert.equal(customer.id, customerId);
        assert.equal(customer.orders.length, 4);
        assert.equal(customer.total, 920);
        assert.equal(customer.balance, 230);
        assert.equal(customer.credit, 230);
        const period = 'reports/statements?start=' + date + '&end=' + date;
        const schedule = 'reports/receivables/' + order.id + '/due-date';
        const agreement = {date: later, customerId, version: ''};
        await call(O, 'get', period, undefined, true);
        await call(O, 'put', schedule, agreement, true);
        await call(F, 'put', schedule, agreement);
        await call(F, 'put', schedule, agreement, true);
        const opening = (await call(F,'get',period))[0];
        assert.equal(opening.billed,920);
        assert.equal(opening.revenue,800);
        const pnl = await call(F,'get','reports/company-profit?startDate='+date+'&endDate='+date+'&page=1&limit=2');
        assert.equal(pnl.summary.totalSales, opening.revenue);
        assert.equal(pnl.summary.totalGrandTotal, opening.billed);
        assert.equal(pnl.summary.contributionProfit, opening.profit);
        assert.equal(pnl.orders.length,2);
        assert.equal(pnl.pagination.totalItems,4);
        assert.equal(opening.collected,690);
        assert.equal(opening.closing,230);
        assert.equal(opening.invoices.find(i=>i.id===order.id).due,later);
        assert.equal(opening.invoices.find(i=>i.id===order.id).bucket,'Current');
        const jobs = async (balance) =>
          (await call(F, 'get', 'payment-terms/credit/jobs?balance=' + balance))
            .jobs;
        assert.equal((await jobs('open'))[0].remainingAmount, 230);
        const path = 'payment-methods';
        await call(F, 'post', path, { name: 'test wallet' }, true);
        await call(A, 'post', path, { name: 'Test Wallet' });
        await call(A, 'post', path, { name: 'Test Wallet' }, true);
        const collect = (amount, method, deny = false) =>
          call(
            F,
            'patch',
            job + '/finance',
            {
              ...finance,
              sign: false,
              transactions: [
                ...finance.transactions,
                { ...receipt(amount), paymentMethod: method },
              ],
            },
            deny,
          );
        await collect(50, 'Unknown', true);
        assert.equal((await collect(50, 'Test Wallet')).balance, 180);
        await collect(50, 'Test Wallet', true);
        finance.transactions = (await state()).paymentTerm[0].transactions;
        await call(A, 'patch', path, { code: 'Test Wallet', active: false });
        await collect(10, 'Test Wallet', true);
        await collect(181, 'cash', true);
        assert.equal((await jobs('open'))[0].remainingAmount, 180);
        assert.equal((await collect(180, 'cash')).balance, 0);
        assert.equal((await jobs('open')).length, 0);
        assert.equal((await jobs('settled'))[0].orderId, order.id);
        const statement = (await call(F, 'get', report))[0];
        assert.equal(statement.paid, 920);
        assert.equal(statement.balance, 0);
        const closed = (await call(F,'get',period))[0];
        assert.equal(closed.closing,0);
        assert.equal(closed.ledger.at(-1).balance,0);
        assert.equal(closed.collected,920);
        assert.ok(closed.invoices.every(i=>i.difference===0));
        assert.ok(closed.ledger.some(e=>e.method==='Test Wallet'&&e.officer==='finance@example.com'));
        console.log('Statement, due dates and officer attribution passed');
        const settled = await state();
        assert.equal(settled.status, 'Delivered');
        assert.equal(settled.handoff.confirmed, true);
        assert.equal(settled.paymentTerm[0].transactions.length, 2);
        assert.equal(settled.paymentTerm[0].status, 'Fully Paid');
        assert.equal((await call(S,'get',facility)).available,230);
        await call(A, 'patch', path, { code: 'Test Wallet', active: true });
        console.log(
          'PASS full credit collection, settlement, payment methods and historical receipts',
        );
        const concurrent=await Promise.all([1,2,3].map(()=>call(R,'post','proforma-invoices',{...quote,series:undefined})));
        assert.deepEqual(concurrent.map(p=>p.series).sort(),[5,6,7].map(n=>'PI-000'+n+'-'+date.slice(0,4)));
        console.log('PASS concurrent sequential proformas');
        const ledger=()=>call(F,'get','payment-methods/ledger');
        const txn=(body,deny=false)=>call(F,'post','payment-methods/transactions',body,deny);
        await call(O,'get','payment-methods/ledger',undefined,true);
        const bank={code:'Test Wallet',kind:'Bank',bank:'Example',holder:'IAN',accountNumber:'00123',opening:500};
        await call(A,'post','payment-methods/account',bank);
        await call(A,'post','payment-methods/account',bank,true);
        const vendorId=await add('vendors',{fullName:'Sample supplier',phone:'0990000000'});
        const buy=(paymentMethod,series)=>call('PURCHASER','post','purchases',{vendorId,series,status:'Purchased',paymentMethod,reference:series,amount:200,totalAmount:200,orderDate:date,totalQuantity:2,purchaseItems:[{...line,status:'Purchased',amount:200}]});
        const cashPurchase=await buy(bank.code,'PO-1');
        await notice(F,'Approve purchase',true,'PO-1');
        await call(F,'patch','purchase-items/'+cashPurchase.purchaseItems[0].id,{status:'Returned'});
        await notice('PURCHASER','Revise returned purchase',true,'PO-1');
        const onCredit=await buy('supplier-credit','PO-2');
        await call(F,'patch','purchase-items/'+onCredit.purchaseItems[0].id,{status:'Approved'});
        await notice(W,'Receive purchase',true,'PO-2');
        const balanceOf=async()=> (await ledger()).accounts.find(a=>a.code===bank.code).balance;
        assert.equal(await balanceOf(),350);
        const payment={code:bank.code,kind:'Supplier payment',purchaseId:onCredit.id,amount:90,reference:'Supplier-1'};
        await txn(payment);
        await txn(payment,true);
        await txn({...payment,amount:111,reference:'Too much'},true);
        assert.equal((await ledger()).payables[0].balance,110);
        await txn({...payment,amount:110,reference:'Supplier-2'});
        assert.equal((await ledger()).payables[0].balance,0);
        assert.equal(await balanceOf(),150);
        await txn({code:'cash',target:bank.code,kind:'Transfer',amount:15,reference:'Move-1'});
        assert.equal(await balanceOf(),165);
        assert.equal((await ledger()).accounts.find(a=>a.code==='cash').balance,855);
        console.log('PASS payment accounts and supplier installments');
        const probe = await call(O, 'post', 'sales', {
          series: 'SEPARATION',
          operatorId: ids[O],
          status: 'Requested',
          orderDate: date,
          totalQuantity: 2,
          note: 'separation test',
          saleItems: [request],
        });
        const url = 'sale-items/' + probe.saleItems[0].id;
        const attempt = async (role) =>
          http(app.getHttpServer())
            .patch('/' + url)
            .set('Authorization', 'Bearer ' + tokens[role])
            .send({ ...request, status: 'Stocked-out' });
        const start = await stock();
        await call(
          O,
          'post',
          'operator-stocks',
          { itemId, quantity: 50 },
          true,
        );
        const self = await attempt(O);
        console.log('Operator self-issue', self.status, start, await stock());
        assert.equal(self.status, 403);
        assert.equal(await stock(), start);
        const operatorBalance = async () =>
          Number(
            (
              await repo('operator_stock').findOneByOrFail({
                itemId,
                status: 'Active',
              })
            ).quantity,
          );
        const prior = await operatorBalance();
        await call(A, 'patch', url, { ...request, status: 'Approved' });
        const race = await Promise.all([attempt(W), attempt(W)]);
        assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
        assert.equal(await stock(), start - 2);
        assert.equal(await operatorBalance(), prior + 2);
        const notes = await repo('sales_item_note').findBy({
          saleItemId: probe.saleItems[0].id,
          userId: ids[W],
        });
        assert.equal(notes.length, 1);
        await call(
          O,
          'patch',
          'sales/' + probe.id,
          { saleItems: [{ ...request, id: probe.saleItems[0].id }] },
          true,
        );
        await call(O, 'delete', url, undefined, true);
        await call(O, 'patch', url, { ...request, status: 'Cancelled' }, true);
        assert.equal(await stock(), start - 2);
        await call(W, 'patch', url, { ...request, status: 'Cancelled' });
        await call(W, 'patch', url, { ...request, status: 'Cancelled' }, true);
        assert.equal(await stock(), start);
        assert.equal(await operatorBalance(), prior);
        console.log(
          'PASS concurrent issue, request edits, audit and single reversal',
        );
        const pending = await call(O, 'post', 'sales', {
          series: 'DELETE',
          operatorId: ids[O],
          status: 'Requested',
          orderDate: date,
          totalQuantity: 2,
          saleItems: [request],
        });
        await call(O, 'delete', 'sale-items/' + pending.saleItems[0].id);
        assert.equal(await stock(), start);
        const retry = await call(O, 'post', 'sales', {
          series: 'RETRY',
          operatorId: ids[O],
          status: 'Requested',
          orderDate: date,
          totalQuantity: 2,
          note: 'repeat test',
          saleItems: [request],
        });
        const retryUrl = 'sale-items/' + retry.saleItems[0].id;
        await call(W, 'patch', retryUrl, { ...request, status: 'Stocked-out' });
        const before = await stock();
        const duplicate = await http(app.getHttpServer())
          .patch('/' + retryUrl)
          .set('Authorization', 'Bearer ' + tokens[W])
          .send({ ...request, status: 'Stocked-out' });
        assert.equal(duplicate.status, 409);
        console.log(
          'Repeat store issue',
          duplicate.status,
          before,
          await stock(),
        );
        assert.deepEqual(
          {
            operatorBlocked: self.status === 403,
            repeatDeduction: before - (await stock()),
          },
          { operatorBlocked: true, repeatDeduction: 0 },
          'Stock issue controls',
        );
        await limit(S,400);
        const pendingCredits=concurrent.slice(0,2).map(p=>'proforma-invoices/'+p.id+'/');
        for(const url of pendingCredits){
          await call(S,'post',url+'approve',{});
          await call(R,'post',url+'send',{});
          await call(R,'post',url+'accept',{});
        }
        const attempts=await Promise.all(pendingCredits.map(url=>http(app.getHttpServer())
          .post('/'+url+'convert-to-order').set('Authorization','Bearer '+tokens[R]).send({})));
        assert.deepEqual(attempts.map(a=>a.status).sort(),[201,409]);
        assert.deepEqual(await call(S,'get',facility),{levelId:levelIds[400],level:'Level 400',blocked:false,limit:400,used:230,available:170});
        console.log('PASS concurrent credit orders share one customer limit');
      }
    }
  } finally {
    if (app) await app.close();
    await conn.query('DROP DATABASE ' + database);
    await conn.end();
  }
}
run().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
