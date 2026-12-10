import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  SYSTEM_ROLES,
} from '../rbac/permission-catalog';

export class AddDynamicRbac1778100000000 implements MigrationInterface {
  name = 'AddDynamicRbac1778100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // utf8mb3 to match legacy `user` table collation for FK compatibility
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`rbac_permission\` (
        \`id\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`code\` varchar(100) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`name\` varchar(150) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`module\` varchar(80) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`description\` text CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NULL,
        \`isActive\` tinyint NOT NULL DEFAULT 1,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_permission_code\` (\`code\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`rbac_role\` (
        \`id\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`code\` varchar(80) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`name\` varchar(150) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`description\` text CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NULL,
        \`isSystem\` tinyint NOT NULL DEFAULT 0,
        \`isActive\` tinyint NOT NULL DEFAULT 1,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_role_code\` (\`code\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS \`rbac_role_permission\` (
        \`id\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`roleId\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`permissionId\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NOT NULL,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        UNIQUE INDEX \`IDX_rbac_role_permission_unique\` (\`roleId\`, \`permissionId\`),
        PRIMARY KEY (\`id\`),
        CONSTRAINT \`FK_rbac_rp_role\` FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`FK_rbac_rp_permission\` FOREIGN KEY (\`permissionId\`) REFERENCES \`rbac_permission\`(\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb3 COLLATE=utf8mb3_unicode_ci
    `);

    const hasRoleId = await queryRunner.query(`
      SELECT COUNT(*) AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user' AND COLUMN_NAME = 'roleId'
    `);
    if (Number(hasRoleId[0]?.c || 0) === 0) {
      await queryRunner.query(
        `ALTER TABLE \`user\` ADD \`roleId\` varchar(36) CHARACTER SET utf8mb3 COLLATE utf8mb3_unicode_ci NULL`,
      );
    }

    const hasFk = await queryRunner.query(`
      SELECT COUNT(*) AS c FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user'
        AND CONSTRAINT_NAME = 'FK_user_rbac_role'
    `);
    if (Number(hasFk[0]?.c || 0) === 0) {
      await queryRunner.query(`
        ALTER TABLE \`user\`
        ADD CONSTRAINT \`FK_user_rbac_role\`
        FOREIGN KEY (\`roleId\`) REFERENCES \`rbac_role\`(\`id\`)
        ON DELETE SET NULL
      `);
    }

    // Seed permissions
    for (const perm of PERMISSION_CATALOG) {
      const existing = await queryRunner.query(
        `SELECT id FROM \`rbac_permission\` WHERE code = ? LIMIT 1`,
        [perm.code],
      );
      if (!existing.length) {
        await queryRunner.query(
          `INSERT INTO \`rbac_permission\` (\`id\`, \`code\`, \`name\`, \`module\`, \`description\`, \`isActive\`)
           VALUES (UUID(), ?, ?, ?, ?, 1)`,
          [perm.code, perm.name, perm.module, perm.description ?? null],
        );
      }
    }

    // Seed roles
    for (const role of SYSTEM_ROLES) {
      const existing = await queryRunner.query(
        `SELECT id FROM \`rbac_role\` WHERE code = ? LIMIT 1`,
        [role.code],
      );
      if (!existing.length) {
        await queryRunner.query(
          `INSERT INTO \`rbac_role\` (\`id\`, \`code\`, \`name\`, \`description\`, \`isSystem\`, \`isActive\`)
           VALUES (UUID(), ?, ?, ?, 1, 1)`,
          [role.code, role.name, role.description],
        );
      }
    }

    // Seed role permissions
    for (const [roleCode, codes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      const roleRows = await queryRunner.query(
        `SELECT id FROM \`rbac_role\` WHERE code = ? LIMIT 1`,
        [roleCode],
      );
      if (!roleRows.length) continue;
      const roleId = roleRows[0].id;
      for (const code of codes) {
        const permRows = await queryRunner.query(
          `SELECT id FROM \`rbac_permission\` WHERE code = ? LIMIT 1`,
          [code],
        );
        if (!permRows.length) continue;
        const permissionId = permRows[0].id;
        const link = await queryRunner.query(
          `SELECT id FROM \`rbac_role_permission\` WHERE roleId = ? AND permissionId = ? LIMIT 1`,
          [roleId, permissionId],
        );
        if (!link.length) {
          await queryRunner.query(
            `INSERT INTO \`rbac_role_permission\` (\`id\`, \`roleId\`, \`permissionId\`)
             VALUES (UUID(), ?, ?)`,
            [roleId, permissionId],
          );
        }
      }
    }

    // Backfill user.roleId from legacy roles enum
    await queryRunner.query(`
      UPDATE \`user\` u
      INNER JOIN \`rbac_role\` r ON r.code = CAST(u.roles AS CHAR)
      SET u.roleId = r.id
      WHERE u.roleId IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`user\` DROP FOREIGN KEY \`FK_user_rbac_role\``,
    ).catch(() => undefined);
    await queryRunner.query(`ALTER TABLE \`user\` DROP COLUMN \`roleId\``).catch(
      () => undefined,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS \`rbac_role_permission\``);
    await queryRunner.query(`DROP TABLE IF EXISTS \`rbac_role\``);
    await queryRunner.query(`DROP TABLE IF EXISTS \`rbac_permission\``);
  }
}
