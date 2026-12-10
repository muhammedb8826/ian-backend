/**
 * Dynamic RBAC: login returns permissions; admin can list/update roles.
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();

const BASE = process.env.E2E_API_URL || 'http://localhost:3001/api/v1';
const ADMIN_EMAIL = process.env.E2E_EMAIL || 'admin@ian.com';
const ADMIN_PASSWORD = process.env.E2E_PASSWORD || 'password';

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
  const login = await request('/signin', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  if (login.status !== 200) {
    console.error('Login failed', login);
    process.exit(1);
  }
  const token = login.data.tokens.accessToken;
  const perms = login.data.user.permissions || login.data.permissions || [];
  console.log('login permissions count:', perms.length);
  console.log('has roles.manage:', perms.includes('roles.manage'));
  console.log('roleId:', login.data.user.roleId);
  console.log('roleName:', login.data.user.roleName);

  const roles = await request('/rbac/roles', { token });
  console.log('roles status:', roles.status, 'count:', roles.data?.length);

  const permissions = await request('/rbac/permissions', { token });
  console.log(
    'permissions status:',
    permissions.status,
    'count:',
    permissions.data?.length,
  );

  const reception = (roles.data || []).find((r) => r.code === 'RECEPTION');
  if (!reception) {
    console.error('RECEPTION role missing');
    process.exit(1);
  }

  // Temporarily remove dashboard.view from RECEPTION then restore
  const withoutDashboard = (reception.permissionCodes || []).filter(
    (c) => c !== 'dashboard.view',
  );
  const put = await request(`/rbac/roles/${reception.id}/permissions`, {
    method: 'PUT',
    token,
    body: { permissionCodes: withoutDashboard },
  });
  console.log(
    'strip dashboard.view:',
    put.status,
    'still has?',
    (put.data?.permissionCodes || []).includes('dashboard.view'),
  );

  const restore = await request(`/rbac/roles/${reception.id}/permissions`, {
    method: 'PUT',
    token,
    body: { permissionCodes: reception.permissionCodes },
  });
  console.log(
    'restore permissions:',
    restore.status,
    'has dashboard.view?',
    (restore.data?.permissionCodes || []).includes('dashboard.view'),
  );

  const me = await request('/account/me', { token });
  console.log(
    'account/me permissions:',
    me.status,
    (me.data?.permissions || []).length,
  );

  const create = await request('/rbac/roles', {
    method: 'POST',
    token,
    body: {
      code: 'TEMP_QA',
      name: 'Temp QA',
      description: 'Smoke-test role',
      permissionCodes: ['dashboard.view', 'account.manage'],
    },
  });
  console.log('create custom role:', create.status, create.data?.code);
  if (create.data?.id) {
    const del = await request(`/rbac/roles/${create.data.id}`, {
      method: 'DELETE',
      token,
    });
    console.log('delete custom role:', del.status, del.data);
  }

  console.log('DONE');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
