import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
} from '../rbac/permission-catalog';

/**
 * Seed matrix-aligned job permissions and ensure each system role has the
 * grants from DEFAULT_ROLE_PERMISSIONS (additive — does not revoke custom grants).
 */
export class AlignPermissionMatrix1790000000000 implements MigrationInterface {
  name = 'AlignPermissionMatrix1790000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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
  }

  public async down(): Promise<void> {
    // Additive migration — keep grants.
  }
}
