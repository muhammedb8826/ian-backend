const fs = require('fs');
const path = require('path');

const base = path.join(__dirname, '..', 'src');

const map = {
  'orders/orders.controller.ts': 'SALES_READ',
  'proforma-invoices/proforma-invoices.controller.ts': 'SALES_WRITE',
  'customers/customers.controller.ts': 'CRM_ACCESS',
  'sales-partners/sales-partners.controller.ts': 'CRM_ACCESS',
  'sales/sales.controller.ts': 'INVENTORY_OPS',
  'sale-items/sale-items.controller.ts': 'INVENTORY_OPS',
  'sale-item-notes/sale-item-notes.controller.ts': 'INVENTORY_OPS',
  'order-items/order-items.controller.ts': 'SALES_READ',
  'order-item-notes/order-item-notes.controller.ts': 'SALES_READ',
  'purchases/purchases.controller.ts': 'PURCHASE_ACCESS',
  'purchase-items/purchase-items.controller.ts': 'PURCHASE_ACCESS',
  'purchase-item-notes/purchase-item-notes.controller.ts': 'PURCHASE_ACCESS',
  'vendors/vendors.controller.ts': 'PURCHASE_ACCESS',
  'items/items.controller.ts': 'INVENTORY_MASTER',
  'machines/machines.controller.ts': 'INVENTORY_MASTER',
  'services/services.controller.ts': 'INVENTORY_MASTER',
  'bom/bom.controller.ts': 'INVENTORY_MASTER',
  'uom/uom.controller.ts': 'INVENTORY_MASTER',
  'unit-category/unit-category.controller.ts': 'INVENTORY_MASTER',
  'operator-stock/operator-stock.controller.ts': 'INVENTORY_OPS',
  'pricing/pricing.controller.ts': 'SETTINGS_ACCESS',
  'discounts/discounts.controller.ts': 'SETTINGS_ACCESS',
  'file-path/file-path.controller.ts': 'SETTINGS_ACCESS',
  'site-settings/site-settings.controller.ts': 'SETTINGS_ACCESS',
  'user-machine/user-machine.controller.ts': 'SETTINGS_ACCESS',
  'fixed-cost/fixed-cost.controller.ts': 'FINANCE_ACCESS',
  'reports/reports.controller.ts': 'FINANCE_ACCESS',
  'commissions/commissions.controller.ts': 'FINANCE_ACCESS',
  'commission-transactions/commission-transactions.controller.ts': 'FINANCE_ACCESS',
  'payment-terms/payment-terms.controller.ts': 'FINANCE_ACCESS',
  'payment-transactions/payment-transactions.controller.ts': 'FINANCE_ACCESS',
  'non-stock-services/non-stock-services.controller.ts': 'INVENTORY_MASTER',
  'file/file.controller.ts': 'SALES_READ',
};

for (const [rel, group] of Object.entries(map)) {
  const file = path.join(base, rel);
  let src = fs.readFileSync(file, 'utf8');

  // Keep public GET for site-settings; strip other @Public usages
  if (rel === 'site-settings/site-settings.controller.ts') {
    // leave @Public on GET only — already present
  } else {
    src = src.replace(/@Public\(\)\s*\r?\n/g, '');
    src = src.replace(/import\s*\{\s*Public\s*\}\s*from\s*['"][^'"]+['"];?\s*\r?\n/g, '');
    src = src.replace(/,\s*Public\b/g, '');
    src = src.replace(/\bPublic\s*,\s*/g, '');
  }

  if (!src.includes("from '../rbac/role-groups'") && !src.includes('from "../rbac/role-groups"')) {
    const lines = src.split(/\r?\n/);
    let lastImport = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].startsWith('import ')) lastImport = i;
    }
    const inject = [];
    if (!src.includes("{ Roles }") && !src.includes('{Roles}')) {
      inject.push("import { Roles } from '../decorators';");
    }
    inject.push(`import { asRoles, ${group} } from '../rbac/role-groups';`);
    lines.splice(lastImport + 1, 0, ...inject);
    src = lines.join('\n');
  } else if (!src.includes(group)) {
    src = src.replace(
      /import \{([^}]+)\} from '\.\.\/rbac\/role-groups';/,
      (m, inner) => `import {${inner.includes(group) ? inner : `${inner}, ${group}`}} from '../rbac/role-groups';`,
    );
  }

  if (!src.includes('@Roles(')) {
    src = src.replace(
      /@Controller\(([^)]*)\)\s*\nexport class/,
      `@Controller($1)\n@Roles(...asRoles(${group}))\nexport class`,
    );
  }

  // Orders: tighten create/delete to SALES_WRITE
  if (rel === 'orders/orders.controller.ts') {
    if (!src.includes('SALES_WRITE')) {
      src = src.replace(
        "import { asRoles, SALES_READ } from '../rbac/role-groups';",
        "import { asRoles, SALES_READ, SALES_WRITE } from '../rbac/role-groups';",
      );
    }
    src = src.replace(
      /(@Post\(\)\s*\n\s*create\()/,
      `@Roles(...asRoles(SALES_WRITE))\n  $1`,
    );
    src = src.replace(
      /(@Post\('debug'\)\s*\n\s*async debugCreate\()/,
      `@Roles(...asRoles(SALES_WRITE))\n  $1`,
    );
    src = src.replace(
      /(@Delete\(':id'\)\s*\n\s*async remove\()/,
      `@Roles(...asRoles(SALES_WRITE))\n  $1`,
    );
  }

  // Pricing reads: allow catalog readers
  if (rel === 'pricing/pricing.controller.ts') {
    if (!src.includes('CATALOG_READ')) {
      src = src.replace(
        "import { asRoles, SETTINGS_ACCESS } from '../rbac/role-groups';",
        "import { asRoles, SETTINGS_ACCESS, CATALOG_READ } from '../rbac/role-groups';",
      );
    }
    src = src.replace(
      /(@Get\(\)\s*\n\s*findAll\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\('all'\)\s*\n\s*findAllPricing\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\('standard-cost-preview'\)\s*\n\s*standardCostPreview\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\(':id'\)\s*\n\s*findOne\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
  }

  // Non-stock services: allow catalog readers
  if (rel === 'non-stock-services/non-stock-services.controller.ts') {
    if (!src.includes('CATALOG_READ')) {
      src = src.replace(
        "import { asRoles, INVENTORY_MASTER } from '../rbac/role-groups';",
        "import { asRoles, INVENTORY_MASTER, CATALOG_READ } from '../rbac/role-groups';",
      );
    }
    src = src.replace(
      /(@Get\(\)\s*\n\s*findAll\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\('all'\)\s*\n\s*findAllNonStockServices\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\(':id'\)\s*\n\s*findOne\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
  }

  // Site settings: GET stays public; PATCH/admin writes use class Roles
  if (rel === 'site-settings/site-settings.controller.ts') {
    // ensure Public import remains for GET
    if (!src.includes('Public')) {
      src = src.replace(
        "import { Roles } from '../decorators';",
        "import { Public, Roles } from '../decorators';",
      );
    }
  }

  // Items/machines/services/uom: allow broader catalog read
  if (
    [
      'items/items.controller.ts',
      'machines/machines.controller.ts',
      'services/services.controller.ts',
      'uom/uom.controller.ts',
      'unit-category/unit-category.controller.ts',
    ].includes(rel)
  ) {
    if (!src.includes('CATALOG_READ')) {
      src = src.replace(
        "import { asRoles, INVENTORY_MASTER } from '../rbac/role-groups';",
        "import { asRoles, INVENTORY_MASTER, CATALOG_READ } from '../rbac/role-groups';",
      );
    }
    src = src.replace(
      /(@Get\(\)\s*\n\s*findAll\()/,
      `@Roles(...asRoles(CATALOG_READ))\n  $1`,
    );
    src = src.replace(
      /(@Get\('all'\)\s*\n\s*[^\n]+\()/,
      (m) => (m.includes('@Roles') ? m : `@Roles(...asRoles(CATALOG_READ))\n  ${m}`),
    );
    src = src.replace(
      /(@Get\(':id'\)\s*\n\s*[^\n]+\()/,
      (m) => (m.includes('@Roles') ? m : `@Roles(...asRoles(CATALOG_READ))\n  ${m}`),
    );
  }

  fs.writeFileSync(file, src);
  console.log('patched', rel, '->', group);
}

console.log('done');
