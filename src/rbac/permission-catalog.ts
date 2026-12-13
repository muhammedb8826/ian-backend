export type PermissionDef = {
  code: string;
  name: string;
  module: string;
  description?: string;
};

/** Canonical permission catalog — seeded into DB; UI and guards use codes only. */
export const PERMISSION_CATALOG: PermissionDef[] = [
  { code: 'dashboard.view', name: 'View dashboard', module: 'dashboard' },
  { code: 'account.manage', name: 'Manage own account', module: 'account' },

  { code: 'orders.read', name: 'View orders', module: 'orders' },
  { code: 'orders.create', name: 'Create orders', module: 'orders' },
  { code: 'orders.update', name: 'Update orders', module: 'orders' },
  { code: 'orders.delete', name: 'Delete orders', module: 'orders' },

  { code: 'proformas.read', name: 'View proformas', module: 'proformas' },
  { code: 'proformas.create', name: 'Create proformas', module: 'proformas' },
  { code: 'proformas.update', name: 'Update proformas', module: 'proformas' },
  { code: 'proformas.delete', name: 'Delete proformas', module: 'proformas' },
  { code: 'proformas.workflow', name: 'Send / accept / convert proformas', module: 'proformas' },

  { code: 'customers.read', name: 'View customers', module: 'customers' },
  { code: 'customers.manage', name: 'Manage customers', module: 'customers' },

  { code: 'sales_partners.read', name: 'View sales partners', module: 'sales_partners' },
  { code: 'sales_partners.manage', name: 'Manage sales partners', module: 'sales_partners' },

  { code: 'commissions.read', name: 'View commissions', module: 'commissions' },
  { code: 'commissions.manage', name: 'Manage commissions', module: 'commissions' },

  { code: 'purchases.read', name: 'View purchases', module: 'purchases' },
  { code: 'purchases.create', name: 'Create purchases', module: 'purchases' },
  { code: 'purchases.update', name: 'Update purchases', module: 'purchases' },
  { code: 'purchases.delete', name: 'Delete purchases', module: 'purchases' },

  { code: 'vendors.read', name: 'View vendors', module: 'vendors' },
  { code: 'vendors.manage', name: 'Manage vendors', module: 'vendors' },

  { code: 'stock.read', name: 'View stock', module: 'inventory' },
  { code: 'operator_stock.read', name: 'View operator stock', module: 'inventory' },
  { code: 'operator_stock.manage', name: 'Manage operator stock', module: 'inventory' },
  { code: 'store_requests.read', name: 'View store requests', module: 'inventory' },
  { code: 'store_requests.create', name: 'Create store requests', module: 'inventory' },
  { code: 'store_requests.manage', name: 'Manage store requests', module: 'inventory' },

  { code: 'items.read', name: 'View items', module: 'catalog' },
  { code: 'items.manage', name: 'Manage items', module: 'catalog' },
  { code: 'item_bom.manage', name: 'Manage item BOMs', module: 'catalog' },
  { code: 'machines.read', name: 'View machines', module: 'catalog' },
  { code: 'machines.manage', name: 'Manage machines', module: 'catalog' },
  { code: 'services.read', name: 'View services', module: 'catalog' },
  { code: 'services.manage', name: 'Manage services', module: 'catalog' },
  { code: 'catalog.read', name: 'Read pricing / UOM / discounts for forms', module: 'catalog' },

  { code: 'reports.read', name: 'View financial reports', module: 'reports' },
  { code: 'expenses.read', name: 'View expenses', module: 'finance' },
  { code: 'expenses.manage', name: 'Manage expenses', module: 'finance' },
  { code: 'payments.manage', name: 'Manage payments', module: 'finance' },

  { code: 'settings.manage', name: 'Manage site settings & masters', module: 'settings' },
  { code: 'users.read', name: 'View users', module: 'users' },
  { code: 'users.manage', name: 'Manage users', module: 'users' },
  { code: 'roles.manage', name: 'Manage roles & permissions', module: 'users' },
  { code: 'files.read', name: 'Access files', module: 'files' },
];

/** Default grants for seeded system roles (editable later in UI). */
export const DEFAULT_ROLE_PERMISSIONS: Record<string, string[]> = {
  ADMIN: PERMISSION_CATALOG.map((p) => p.code),
  USER: ['account.manage', 'dashboard.view'],
  SUPERVISOR: ['dashboard.view','account.manage','orders.read','orders.update','proformas.read','proformas.update','proformas.workflow','customers.read','items.read','catalog.read','services.read','machines.read','files.read','stock.read','store_requests.read'],
  RECEPTION: [
    'dashboard.view',
    'account.manage',
    'orders.read',
    'orders.create',
    'orders.update',
    'proformas.read',
    'proformas.create',
    'proformas.update',
    'proformas.workflow',
    'customers.read',
    'customers.manage',
    'sales_partners.read',
    'sales_partners.manage',
    'items.read',
    'services.read',
    'machines.read',
    'catalog.read',
    'files.read',
  ],
  FINANCE: [
    'dashboard.view',
    'account.manage',
    'orders.read',
    'proformas.read',
    'customers.read',
    'sales_partners.read',
    'commissions.read',
    'commissions.manage',
    'purchases.read',
    'vendors.read',
    'items.read',
    'catalog.read',
    'reports.read',
    'expenses.read',
    'expenses.manage',
    'payments.manage',
    'files.read',
  ],
  OPERATOR: [
    'dashboard.view',
    'account.manage',
    'orders.read',
    'orders.update',
    'operator_stock.read',
    'operator_stock.manage',
    'store_requests.read',
    'store_requests.create',
    'stock.read',
    'items.read',
    'services.read',
    'machines.read',
    'catalog.read',
    'files.read',
  ],
  GRAPHIC_DESIGNER: [
    'dashboard.view',
    'account.manage',
    'orders.read',
    'orders.update',
    'items.read',
    'services.read',
    'catalog.read',
    'files.read',
  ],
  STORE_REPRESENTATIVE: [
    'dashboard.view',
    'account.manage',
    'purchases.read',
    'vendors.read',
    'stock.read',
    'store_requests.read',
    'store_requests.manage',
    'items.read',
    'catalog.read',
    'files.read',
  ],
  PURCHASER: [
    'dashboard.view',
    'account.manage',
    'purchases.read',
    'purchases.create',
    'purchases.update',
    'vendors.read',
    'vendors.manage',
    'stock.read',
    'items.read',
    'catalog.read',
    'files.read',
  ],
};

export const SYSTEM_ROLES: Array<{
  code: string;
  name: string;
  description: string;
}> = [
  { code: 'SUPERVISOR', name:'Supervisor',description:'Order approvals and handover' },
  { code: 'ADMIN', name: 'Administrator', description: 'Full system access' },
  { code: 'USER', name: 'User', description: 'Minimal access' },
  { code: 'RECEPTION', name: 'Reception', description: 'Sales desk' },
  { code: 'FINANCE', name: 'Finance', description: 'Financial operations' },
  { code: 'OPERATOR', name: 'Operator', description: 'Production operator' },
  {
    code: 'GRAPHIC_DESIGNER',
    name: 'Graphic designer',
    description: 'Prepress / design',
  },
  {
    code: 'STORE_REPRESENTATIVE',
    name: 'Store representative',
    description: 'Warehouse / store',
  },
  { code: 'PURCHASER', name: 'Purchaser', description: 'Procurement' },
];
