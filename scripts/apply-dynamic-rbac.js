/**
 * Apply AddDynamicRbac migration when TypeORM history is out of sync
 * (e.g. renamed InitialSchema blocking later migrations).
 */
const mysql = require('mysql2/promise');
require('dotenv').config();
require('ts-node/register');

const {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLES,
} = require('../src/rbac/permission-catalog');

async function main() {
  const catalog = PERMISSION_CATALOG;
  const defaults = DEFAULT_ROLE_PERMISSIONS;
  const systemRoles = SYSTEM_ROLES;

  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    multipleStatements: true,
  });

  console.log('Recreating RBAC tables with utf8mb3_unicode_ci…');
  await c.query(`SET FOREIGN_KEY_CHECKS = 0`);
  await c.query(`DROP TABLE IF EXISTS \`rbac_role_permission\``);
  await c.query(`DROP TABLE IF EXISTS \`rbac_permission\``);
  await c.query(`DROP TABLE IF EXISTS \`rbac_role\``);
  await c.query(`SET FOREIGN_KEY_CHECKS = 1`);

  const charset = 'CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci';

  await c.query(`
    CREATE TABLE \`rbac_permission\` (
      \`id\` varchar(36) ${charset} NOT NULL,
      \`code\` varchar(100) ${charset} NOT NULL,
      \`name\` varchar(150) ${charset} NOT NULL,
      \`module\` varchar(80) ${charset} NOT NULL,
      \`description\` text ${charset} NULL,
      \`isActive\` tinyint NOT NULL DEFAULT 1,
      \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE INDEX \`IDX_rbac_permission_code\` (\`code\`),
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
  `);

  await c.query(`
    CREATE TABLE \`rbac_role\` (
      \`id\` varchar(36) ${charset} NOT NULL,
      \`code\` varchar(80) ${charset} NOT NULL,
      \`name\` varchar(150) ${charset} NOT NULL,
      \`description\` text ${charset} NULL,
      \`isSystem\` tinyint NOT NULL DEFAULT 0,
      \`isActive\` tinyint NOT NULL DEFAULT 1,
      \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE INDEX \`IDX_rbac_role_code\` (\`code\`),
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
  `);

  await c.query(`
    CREATE TABLE \`rbac_role_permission\` (
      \`id\` varchar(36) ${charset} NOT NULL,
      \`roleId\` varchar(36) ${charset} NOT NULL,
      \`permissionId\` varchar(36) ${charset} NOT NULL,
      \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      UNIQUE INDEX \`IDX_rbac_role_permission_unique\` (\`roleId\`, \`permissionId\`),
      PRIMARY KEY (\`id\`),
      CONSTRAINT \`FK_rbac_rp_role\` FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`) ON DELETE CASCADE,
      CONSTRAINT \`FK_rbac_rp_permission\` FOREIGN KEY (\`permissionId\`) REFERENCES \`rbac_permission\`(\`id\`) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
  `);

  const [roleIdCols] = await c.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'roleId'`,
  );
  if (!roleIdCols.length) {
    console.log('Adding user.roleId…');
    await c.query(
      `ALTER TABLE \`user\` ADD \`roleId\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NULL`,
    );
  }

  const [fks] = await c.query(
    `SELECT CONSTRAINT_NAME FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user'
       AND CONSTRAINT_NAME = 'FK_user_rbac_role'`,
  );
  if (!fks.length) {
    console.log('Adding FK_user_rbac_role…');
    await c.query(`
      ALTER TABLE \`user\`
      ADD CONSTRAINT \`FK_user_rbac_role\`
      FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`)
      ON DELETE SET NULL
    `);
  }

  console.log('Seeding permissions…');
  for (const p of catalog) {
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
  for (const r of systemRoles) {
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
  for (const [roleCode, codes] of Object.entries(defaults)) {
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
  await c.query(`
    UPDATE \`user\` u
    INNER JOIN \`rbac_role\` r ON r.code = CAST(u.roles AS CHAR)
    SET u.roleId = r.id
    WHERE u.roleId IS NULL
  `);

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
  }

  // Prevent TypeORM from re-running renamed InitialSchema
  const [init] = await c.query(
    `SELECT id FROM migrations WHERE name = ? LIMIT 1`,
    ['InitialSchema1754991977951'],
  );
  if (!init.length) {
    await c.query(
      `INSERT INTO migrations (\`timestamp\`, \`name\`) VALUES (?, ?)`,
      [1754991977951, 'InitialSchema1754991977951'],
    );
    console.log('Marked InitialSchema1754991977951 as applied');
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
  console.log('Done.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
