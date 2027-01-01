import { MigrationInterface, QueryRunner } from 'typeorm';

export class QuoteMargin1805000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items']) {
      if (!await db.hasColumn(table,'quoteMargin'))
        await db.query('ALTER TABLE '+table+' ADD quoteMargin DECIMAL(4,2) NULL');
    }
  }
  async down(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items'])
      await db.dropColumn(table,'quoteMargin');
  }
}
