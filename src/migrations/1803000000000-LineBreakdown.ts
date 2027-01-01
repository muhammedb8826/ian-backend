import { MigrationInterface, QueryRunner } from 'typeorm';

export class LineBreakdown1803000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['order_items', 'proforma_invoice_items']) {
      if (!await db.hasColumn(table, 'costBreakdown'))
        await db.query('ALTER TABLE '+table+' ADD costBreakdown TEXT NULL');
    }
  }
  async down(db: QueryRunner) {
    for (const table of ['order_items', 'proforma_invoice_items'])
      await db.dropColumn(table, 'costBreakdown');
  }
}
