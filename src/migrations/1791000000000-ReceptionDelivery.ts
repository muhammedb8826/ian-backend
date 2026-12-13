import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReceptionDelivery1791000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await this.assign(q, ['RECEPTION'], ['SUPERVISOR', 'ADMIN']);
  }

  async down(q: QueryRunner) {
    await this.assign(q, ['SUPERVISOR', 'ADMIN'], ['RECEPTION']);
  }

  private async assign(q: QueryRunner, grant: string[], revoke: string[]) {
    const [permission] = await q.query(
      "SELECT id FROM rbac_permission WHERE code = 'jobs.deliver'",
    );
    if (!permission) throw new Error('Apply the job permission matrix first');
    for (const code of grant) {
      const [role] = await q.query('SELECT id FROM rbac_role WHERE code = ?', [code]);
      if (!role) throw new Error('Missing role ' + code);
      await q.query(
        'INSERT INTO rbac_role_permission (id, roleId, permissionId) SELECT UUID(), ?, ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM rbac_role_permission WHERE roleId = ? AND permissionId = ?)',
        [role.id, permission.id, role.id, permission.id],
      );
    }
    for (const code of revoke) {
      await q.query(
        'DELETE rp FROM rbac_role_permission rp JOIN rbac_role r ON r.id = rp.roleId WHERE r.code = ? AND rp.permissionId = ?',
        [code, permission.id],
      );
    }
  }
}
