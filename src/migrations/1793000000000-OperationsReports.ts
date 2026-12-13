import { MigrationInterface, QueryRunner } from 'typeorm';
export class OperationsReports1793000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    for (const [column, type] of [
      ['actorId', 'VARCHAR(36)'],
      ['machineName', 'VARCHAR(255)'],
      ['deliveryNote', 'JSON'],
    ]) {
      if (!(await q.hasColumn('order_item_events', column)))
        await q.query(
          'ALTER TABLE order_item_events ADD ' + column + ' ' + type + ' NULL',
        );
    }
    await q.query(
      'CREATE TABLE IF NOT EXISTS operator_days (day DATE NOT NULL,actorId VARCHAR(36) NOT NULL,summary VARCHAR(1000) NOT NULL,blockers VARCHAR(500) NOT NULL,updatedAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),PRIMARY KEY(day,actorId)) ENGINE=InnoDB',
    );
  }
  async down() {
    throw new Error(
      'Preserve issued delivery notes and operator reports when rolling back',
    );
  }
}
