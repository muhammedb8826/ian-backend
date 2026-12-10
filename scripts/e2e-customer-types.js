/**
 * Smoke-test walk-in vs company customer create/validation.
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const PASSWORD = process.env.E2E_PASSWORD || 'password';

async function request(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!response.ok) {
    const message =
      (data && data.message) ||
      (typeof data === 'string' ? data : JSON.stringify(data));
    const error = new Error(`${method} ${path} -> ${response.status}: ${message}`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

async function main() {
  console.log(`E2E customer types @ ${BASE}`);
  const suffix = Date.now().toString().slice(-8);

  const login = await request('/signin', {
    method: 'POST',
    body: { email: EMAIL, password: PASSWORD },
  });
  const token = login.tokens?.accessToken || login.access_token || login.accessToken;
  if (!token) {
    throw new Error('Login succeeded but no access token returned');
  }
  console.log('Logged in');

  const walkIn = await request('/customers', {
    method: 'POST',
    token,
    body: {
      customerType: 'walk_in',
      fullName: `Walk In ${suffix}`,
      phone: `0911${suffix}`.slice(0, 12),
      company: 'ShouldNotPersist',
      tin: 'SHOULD-NOT-PERSIST',
    },
  });

  if (walkIn.customerType !== 'walk_in') {
    throw new Error(`Expected walk_in, got ${walkIn.customerType}`);
  }
  if (walkIn.company || walkIn.tin) {
    throw new Error('Walk-in customer should not keep company/TIN');
  }
  console.log('Walk-in create OK:', walkIn.id);

  let companyRejected = false;
  try {
    await request('/customers', {
      method: 'POST',
      token,
      body: {
        customerType: 'company',
        fullName: `Contact ${suffix}`,
        phone: `0912${suffix}`.slice(0, 12),
      },
    });
  } catch (error) {
    companyRejected = error.status === 400;
    console.log('Company without name rejected OK');
  }
  if (!companyRejected) {
    throw new Error('Expected company-without-name to fail');
  }

  const company = await request('/customers', {
    method: 'POST',
    token,
    body: {
      customerType: 'company',
      fullName: `Contact ${suffix}`,
      phone: `0913${suffix}`.slice(0, 12),
      company: `Abay ICT ${suffix}`,
      tin: `TIN${suffix}`,
    },
  });

  if (
    company.customerType !== 'company' ||
    company.company !== `Abay ICT ${suffix}`
  ) {
    throw new Error('Company customer fields incorrect');
  }
  if (company.tin !== `TIN${suffix}`) {
    throw new Error('Company TIN not saved');
  }
  console.log('Company create OK:', company.id);

  const listed = await request(
    `/customers?page=1&limit=20&search=${encodeURIComponent(`Abay ICT ${suffix}`)}`,
    { token },
  );
  const found = (listed.customers || []).some((row) => row.id === company.id);
  if (!found) {
    throw new Error('Company customer not found via search');
  }
  console.log('Company search OK');

  await request(`/customers/${walkIn.id}`, { method: 'DELETE', token });
  await request(`/customers/${company.id}`, { method: 'DELETE', token });
  console.log('Cleanup OK');
  console.log('All customer-type e2e checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
