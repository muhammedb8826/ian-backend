/**
 * Auth + RBAC smoke test against a running API.
 * Usage: node scripts/test-rbac-auth.js
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const ADMIN_EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const ADMIN_PASSWORD = process.env.E2E_PASSWORD || 'password';

const results = [];
const ok = (name, detail) => {
  results.push({ name, pass: true, detail });
  console.log(`OK  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, detail) => {
  results.push({ name, pass: false, detail });
  console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
};

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

async function main() {
  console.log(`Testing ${BASE}\n`);

  // 1) Unauthenticated denied
  {
    const { status } = await request('/orders');
    if (status === 401 || status === 403) ok('Unauthenticated /orders blocked', `status ${status}`);
    else fail('Unauthenticated /orders blocked', `status ${status}`);
  }

  // 2) Bad password
  {
    const { status } = await request('/signin', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: 'wrong-password' },
    });
    if (status === 403 || status === 401) ok('Bad password rejected', `status ${status}`);
    else fail('Bad password rejected', `status ${status}`);
  }

  // 3) Admin signin
  let adminToken = null;
  let adminUser = null;
  {
    const { status, data } = await request('/signin', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    });
    if (status === 200 && data?.tokens?.accessToken && data?.user?.roles === 'ADMIN') {
      adminToken = data.tokens.accessToken;
      adminUser = data.user;
      if (data.user.password || data.user.passwordRT) {
        fail('Admin signin sanitizes secrets', 'password fields present');
      } else {
        ok('Admin signin', `role=${data.user.roles}`);
      }
    } else {
      fail('Admin signin', `status ${status} ${JSON.stringify(data)}`);
      process.exit(1);
    }
  }

  // 4) Admin can access users + reports
  {
    const users = await request('/users?page=1&limit=5', { token: adminToken });
    if (users.status === 200) ok('ADMIN can GET /users');
    else fail('ADMIN can GET /users', `status ${users.status}`);

    const reports = await request(
      '/reports/company-profit?startDate=2026-11-01&endDate=2026-12-10',
      { token: adminToken },
    );
    if (reports.status === 200) ok('ADMIN can GET company profit report');
    else fail('ADMIN can GET company profit report', `status ${reports.status}`);
  }

  // 5) Create temporary RECEPTION + OPERATOR users (or reuse if exist)
  const stamp = Date.now().toString().slice(-6);
  const receptionEmail = `rbac.reception.${stamp}@ian.test`;
  const operatorEmail = `rbac.operator.${stamp}@ian.test`;
  const financeEmail = `rbac.finance.${stamp}@ian.test`;
  const tempPassword = 'Password123!';

  async function createUser(payload) {
    return request('/users', {
      method: 'POST',
      token: adminToken,
      body: payload,
    });
  }

  const baseUser = {
    password: tempPassword,
    confirm_password: tempPassword,
    address: 'RBAC test',
    first_name: 'Rbac',
    middle_name: 'Test',
    gender: 'MALE',
    is_active: 'true',
  };

  const receptionCreate = await createUser({
    ...baseUser,
    email: receptionEmail,
    phone: `+2519${stamp}01`,
    last_name: 'Reception',
    roles: 'RECEPTION',
  });
  if (receptionCreate.status === 201 || receptionCreate.status === 200) {
    ok('Create RECEPTION user');
  } else {
    fail('Create RECEPTION user', `status ${receptionCreate.status} ${JSON.stringify(receptionCreate.data)}`);
  }

  const operatorCreate = await createUser({
    ...baseUser,
    email: operatorEmail,
    phone: `+2519${stamp}02`,
    last_name: 'Operator',
    roles: 'OPERATOR',
  });
  if (operatorCreate.status === 201 || operatorCreate.status === 200) {
    ok('Create OPERATOR user');
  } else {
    fail('Create OPERATOR user', `status ${operatorCreate.status} ${JSON.stringify(operatorCreate.data)}`);
  }

  const financeCreate = await createUser({
    ...baseUser,
    email: financeEmail,
    phone: `+2519${stamp}03`,
    last_name: 'Finance',
    roles: 'FINANCE',
  });
  if (financeCreate.status === 201 || financeCreate.status === 200) {
    ok('Create FINANCE user');
  } else {
    fail('Create FINANCE user', `status ${financeCreate.status} ${JSON.stringify(financeCreate.data)}`);
  }

  async function login(email) {
    const { status, data } = await request('/signin', {
      method: 'POST',
      body: { email, password: tempPassword },
    });
    if (status !== 200) throw new Error(`login failed ${email} ${status}`);
    return data.tokens.accessToken;
  }

  const receptionToken = await login(receptionEmail);
  const operatorToken = await login(operatorEmail);
  const financeToken = await login(financeEmail);
  ok('Role users can sign in');

  // 6) RECEPTION denied users / reports, allowed orders list
  {
    const deniedUsers = await request('/users', { token: receptionToken });
    if (deniedUsers.status === 403) ok('RECEPTION denied /users');
    else fail('RECEPTION denied /users', `status ${deniedUsers.status}`);

    const deniedReports = await request(
      '/reports/company-profit?startDate=2026-11-01&endDate=2026-12-10',
      { token: receptionToken },
    );
    if (deniedReports.status === 403) ok('RECEPTION denied reports');
    else fail('RECEPTION denied reports', `status ${deniedReports.status}`);

    const orders = await request('/orders?page=1&limit=5', { token: receptionToken });
    if (orders.status === 200) ok('RECEPTION can list orders');
    else fail('RECEPTION can list orders', `status ${orders.status}`);
  }

  // 7) OPERATOR denied users + purchases, can list orders
  {
    const denied = await request('/users', { token: operatorToken });
    if (denied.status === 403) ok('OPERATOR denied /users');
    else fail('OPERATOR denied /users', `status ${denied.status}`);

    const purchases = await request('/purchases?page=1&limit=5', { token: operatorToken });
    if (purchases.status === 403) ok('OPERATOR denied /purchases');
    else fail('OPERATOR denied /purchases', `status ${purchases.status}`);

    const orders = await request('/orders?page=1&limit=5', { token: operatorToken });
    if (orders.status === 200) ok('OPERATOR can list orders');
    else fail('OPERATOR can list orders', `status ${orders.status}`);
  }

  // 8) FINANCE can reports, denied user create surface
  {
    const reports = await request(
      '/reports/company-profit?startDate=2026-11-01&endDate=2026-12-10',
      { token: financeToken },
    );
    if (reports.status === 200) ok('FINANCE can read reports');
    else fail('FINANCE can read reports', `status ${reports.status}`);

    const users = await request('/users', { token: financeToken });
    if (users.status === 403) ok('FINANCE denied /users');
    else fail('FINANCE denied /users', `status ${users.status}`);
  }

  // 9) Public signup blocked for anonymous
  {
    const signup = await request('/signup', {
      method: 'POST',
      body: {
        email: `anon.${stamp}@ian.test`,
        password: tempPassword,
        phone: `+2519${stamp}99`,
        address: 'x',
      },
    });
    if (signup.status === 401 || signup.status === 403) {
      ok('Public signup disabled', `status ${signup.status}`);
    } else {
      fail('Public signup disabled', `status ${signup.status}`);
    }
  }

  // 10) Site settings GET still public
  {
    const settings = await request('/site-settings');
    if (settings.status === 200) ok('Public GET /site-settings');
    else fail('Public GET /site-settings', `status ${settings.status}`);
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  if (failed.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
