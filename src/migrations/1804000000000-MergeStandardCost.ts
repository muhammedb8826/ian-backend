import { MigrationInterface, QueryRunner } from 'typeorm';

export class MergeStandardCost1804000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items']) {
      if (!await db.hasColumn(table,'mergeStandardCost'))
        await db.query('ALTER TABLE '+table+' ADD mergeStandardCost BOOLEAN NOT NULL DEFAULT FALSE');
    }
  }
  async down(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items'])
      await db.dropColumn(table,'mergeStandardCost');
  }
}
