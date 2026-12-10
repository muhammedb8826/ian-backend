/**
 * Replace hardcoded @Roles(...asRoles(GROUP)) with @RequirePermissions('code')
 */
const fs = require('fs');
const path = require('path');

const base = path.join(__dirname, '..', 'src');

const GROUP_TO_PERMS = {
  ADMIN_ONLY: ['users.manage'],
  USERS_ACCESS: ['users.manage'],
  SALES_READ: ['orders.read'],
  SALES_WRITE: ['orders.create', 'orders.update'],
  CRM_ACCESS: ['customers.read', 'customers.manage', 'proformas.read'],
  PURCHASE_ACCESS: ['purchases.read', 'purchases.create', 'purchases.update'],
  INVENTORY_OPS: [
    'store_requests.read',
    'store_requests.manage',
    'operator_stock.read',
    'operator_stock.manage',
    'stock.read',
  ],
  INVENTORY_MASTER: ['items.manage', 'machines.manage', 'services.manage', 'item_bom.manage'],
  CATALOG_READ: ['catalog.read', 'items.read', 'services.read', 'machines.read'],
  SETTINGS_ACCESS: ['settings.manage'],
  FINANCE_ACCESS: ['reports.read', 'expenses.read', 'expenses.manage', 'commissions.read'],
};

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (entry.name.endsWith('.controller.ts')) files.push(full);
  }
  return files;
}

const controllers = walk(base);
let changed = 0;

for (const file of controllers) {
  let src = fs.readFileSync(file, 'utf8');
  const original = src;

  // Remove role-groups imports
  src = src.replace(
    /import\s*\{[^}]*\}\s*from\s*['"]\.\.\/rbac\/role-groups['"];?\s*\n/g,
    '',
  );
  src = src.replace(
    /import\s*\{\s*Role\s*\}\s*from\s*['"][^'"]*role\.enum['"];?\s*\n/g,
    '',
  );

  // Ensure RequirePermissions import
  if (src.includes('@Roles(') || src.includes('RequirePermissions')) {
    if (!src.includes('RequirePermissions')) {
      if (src.includes("from '../decorators'")) {
        src = src.replace(
          /import\s*\{([^}]*)\}\s*from\s*['"]\.\.\/decorators['"]/,
          (m, inner) => {
            if (inner.includes('RequirePermissions')) return m;
            const cleaned = inner.replace(/\bRoles\b\s*,?\s*/, '').replace(/,\s*,/g, ',');
            return `import { ${cleaned.trim().replace(/^,|,$/g, '')}${cleaned.trim() ? ', ' : ''}RequirePermissions } from '../decorators'`;
          },
        );
      } else if (src.includes('from "src/decorators"') || src.includes("from 'src/decorators'")) {
        src = src.replace(
          /import\s*\{([^}]*)\}\s*from\s*['"]src\/decorators['"]/,
          (m, inner) => {
            if (inner.includes('RequirePermissions')) return m;
            return `import { ${inner.trim()}, RequirePermissions } from 'src/decorators'`;
          },
        );
      } else {
        const lines = src.split(/\r?\n/);
        let lastImport = 0;
        lines.forEach((l, i) => {
          if (l.startsWith('import ')) lastImport = i;
        });
        lines.splice(
          lastImport + 1,
          0,
          "import { RequirePermissions } from '../decorators';",
        );
        src = lines.join('\n');
      }
    }
  }

  // Replace @Roles(...asRoles(GROUP))
  src = src.replace(
    /@Roles\(\.\.\.asRoles\(([A-Z_]+)\)\)/g,
    (_, group) => {
      const perms = GROUP_TO_PERMS[group];
      if (!perms) {
        console.warn('Unknown group', group, 'in', file);
        return `@RequirePermissions('dashboard.view')`;
      }
      return `@RequirePermissions(${perms.map((p) => `'${p}'`).join(', ')})`;
    },
  );

  // Replace @Roles(Role.X, Role.Y)
  src = src.replace(/@Roles\(([^)]+)\)/g, (full, inner) => {
    if (inner.includes('RequirePermissions') || inner.includes('asRoles')) return full;
    // Map common role lists to permissions
    if (inner.includes('ADMIN') && inner.includes('RECEPTION')) {
      return `@RequirePermissions('users.read', 'orders.read')`;
    }
    if (inner.includes('Role.ADMIN') && !inner.includes(',')) {
      return `@RequirePermissions('users.manage')`;
    }
    return `@RequirePermissions('dashboard.view')`;
  });

  // Clean unused Roles import
  src = src.replace(
    /import\s*\{\s*Roles\s*\}\s*from\s*['"][^'"]+['"];?\s*\n/g,
    '',
  );
  src = src.replace(/,\s*Roles\b/g, '');
  src = src.replace(/\bRoles\s*,\s*/g, '');

  if (src !== original) {
    fs.writeFileSync(file, src);
    changed += 1;
    console.log('updated', path.relative(base, file));
  }
}

console.log(`done, ${changed} files`);
