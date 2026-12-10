/**
 * Idempotent RBAC schema + seed.
 * Safe for deploy when migration history says "no pending" but roleId / rbac_* are missing.
 *
 * Usage (on server, from app root with .env loaded):
 *   node scripts/apply-dynamic-rbac.js
 *   npm run rbac:apply
 */
const mysql = require('mysql2/promise');
require('dotenv').config();
require('ts-node/register');

const {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLES,
} = require('../src/rbac/permission-catalog');

const CHARSET = 'CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci';

async function tableExists(c, name) {
  const [rows] = await c.query(
    `SELECT COUNT(*) AS c FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [name],
  );
  return Number(rows[0].c) > 0;
}

async function columnExists(c, table, column) {
  const [rows] = await c.query(
    `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column],
  );
  return Number(rows[0].c) > 0;
}

async function constraintExists(c, table, name) {
  const [rows] = await c.query(
    `SELECT COUNT(*) AS c FROM information_schema.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
       AND CONSTRAINT_NAME = ?`,
    [table, name],
  );
  return Number(rows[0].c) > 0;
}

async function main() {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    multipleStatements: true,
  });

  console.log(`Database: ${process.env.DB_DATABASE}`);

  if (!(await tableExists(c, 'rbac_permission'))) {
    console.log('Creating rbac_permission…');
    await c.query(`
      CREATE TABLE \`rbac_permission\` (
        \`id\` varchar(36) ${CHARSET} NOT NULL,
        \`code\` varchar(100) ${CHARSET} NOT NULL,
        \`name\` varchar(150) ${CHARSET} NOT NULL,
        \`module\` varchar(80) ${CHARSET} NOT NULL,
        \`description\` text ${CHARSET} NULL,
        \`isActive\` tinyint NOT NULL DEFAULT 1,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_permission_code\` (\`code\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);
  } else {
    console.log('rbac_permission already exists');
  }

  if (!(await tableExists(c, 'rbac_role'))) {
    console.log('Creating rbac_role…');
    await c.query(`
      CREATE TABLE \`rbac_role\` (
        \`id\` varchar(36) ${CHARSET} NOT NULL,
        \`code\` varchar(80) ${CHARSET} NOT NULL,
        \`name\` varchar(150) ${CHARSET} NOT NULL,
        \`description\` text ${CHARSET} NULL,
        \`isSystem\` tinyint NOT NULL DEFAULT 0,
        \`isActive\` tinyint NOT NULL DEFAULT 1,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_role_code\` (\`code\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);
  } else {
    console.log('rbac_role already exists');
  }

  if (!(await tableExists(c, 'rbac_role_permission'))) {
    console.log('Creating rbac_role_permission…');
    await c.query(`
      CREATE TABLE \`rbac_role_permission\` (
        \`id\` varchar(36) ${CHARSET} NOT NULL,
        \`roleId\` varchar(36) ${CHARSET} NOT NULL,
        \`permissionId\` varchar(36) ${CHARSET} NOT NULL,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_role_permission_unique\` (\`roleId\`, \`permissionId\`),
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`FK_rbac_rp_role\` FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`FK_rbac_rp_permission\` FOREIGN KEY (\`permissionId\`) REFERENCES \`rbac_permission\`(\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);
  } else {
    console.log('rbac_role_permission already exists');
  }

  if (!(await columnExists(c, 'user', 'roleId'))) {
    console.log('Adding user.roleId…');
    await c.query(
      `ALTER TABLE \`user\` ADD \`roleId\` varchar(36) ${CHARSET} NULL`,
    );
  } else {
    console.log('user.roleId already exists');
  }

  if (!(await constraintExists(c, 'user', 'FK_user_rbac_role'))) {
    console.log('Adding FK_user_rbac_role…');
    try {
      await c.query(`
        ALTER TABLE \`user\`
        ADD CONSTRAINT \`FK_user_rbac_role\`
        FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`)
        ON DELETE SET NULL
      `);
    } catch (err) {
      console.warn(
        'Could not add FK (collation mismatch is OK for runtime):',
        err.message,
      );
    }
  } else {
    console.log('FK_user_rbac_role already exists');
  }

  console.log('Seeding permissions…');
  for (const p of PERMISSION_CATALOG) {
    const [existing] = await c.query(
      `SELECT id FROM \`rbac_permission\` WHERE code = ? LIMIT 1`,
      [p.code],
    );
    if (!existing.length) {
      await c.query(
        `INSERT INTO \`rbac_permission\` (\`id\`, \`code\`, \`name\`, \`module\`, \`description\`, \`isActive\`)
         VALUES (UUID(), ?, ?, ?, ?, 1)`,
        [p.code, p.name, p.module, p.description || null],
      );
    }
  }

  console.log('Seeding system roles…');
  for (const r of SYSTEM_ROLES) {
    const [existing] = await c.query(
      `SELECT id FROM \`rbac_role\` WHERE code = ? LIMIT 1`,
      [r.code],
    );
    if (!existing.length) {
      await c.query(
        `INSERT INTO \`rbac_role\` (\`id\`, \`code\`, \`name\`, \`description\`, \`isSystem\`, \`isActive\`)
         VALUES (UUID(), ?, ?, ?, 1, 1)`,
        [r.code, r.name, r.description || null],
      );
    }
  }

  console.log('Seeding role permissions…');
  for (const [roleCode, codes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const [roleRows] = await c.query(
      `SELECT id FROM \`rbac_role\` WHERE code = ? LIMIT 1`,
      [roleCode],
    );
    if (!roleRows.length) continue;
    const roleId = roleRows[0].id;
    for (const code of codes) {
      const [permRows] = await c.query(
        `SELECT id FROM \`rbac_permission\` WHERE code = ? LIMIT 1`,
        [code],
      );
      if (!permRows.length) continue;
      const permissionId = permRows[0].id;
      const [link] = await c.query(
        `SELECT id FROM \`rbac_role_permission\` WHERE roleId = ? AND permissionId = ? LIMIT 1`,
        [roleId, permissionId],
      );
      if (!link.length) {
        await c.query(
          `INSERT INTO \`rbac_role_permission\` (\`id\`, \`roleId\`, \`permissionId\`)
           VALUES (UUID(), ?, ?)`,
          [roleId, permissionId],
        );
      }
    }
  }

  console.log('Backfilling user.roleId…');
  const [backfill] = await c.query(`
    UPDATE \`user\` u
    INNER JOIN \`rbac_role\` r ON r.code = CAST(u.roles AS CHAR)
    SET u.roleId = r.id
    WHERE u.roleId IS NULL
  `);
  console.log('Users linked:', backfill.affectedRows ?? backfill.changedRows ?? '?');

  const [mig] = await c.query(
    `SELECT id FROM migrations WHERE name = ? LIMIT 1`,
    ['AddDynamicRbac1778100000000'],
  );
  if (!mig.length) {
    await c.query(
      `INSERT INTO migrations (\`timestamp\`, \`name\`) VALUES (?, ?)`,
      [1778100000000, 'AddDynamicRbac1778100000000'],
    );
    console.log('Recorded migration AddDynamicRbac1778100000000');
  } else {
    console.log('Migration already recorded in migrations table');
  }

  const [permCount] = await c.query(`SELECT COUNT(*) AS c FROM rbac_permission`);
  const [roleCount] = await c.query(`SELECT COUNT(*) AS c FROM rbac_role`);
  const [linked] = await c.query(
    `SELECT COUNT(*) AS c FROM user WHERE roleId IS NOT NULL`,
  );
  console.log({
    permissions: permCount[0].c,
    roles: roleCount[0].c,
    usersWithRoleId: linked[0].c,
  });

  await c.end();
  console.log('Done. Re-run: npm run seed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
