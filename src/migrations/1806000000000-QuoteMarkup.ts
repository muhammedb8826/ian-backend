import { MigrationInterface, QueryRunner } from 'typeorm';

export class QuoteMarkup1806000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items']) {
      if (!await db.hasColumn(table,'quoteMarkup'))
        await db.query('ALTER TABLE '+table+' ADD quoteMarkup DECIMAL(8,2) NULL');
      // Preserve the pricing intent of old lines. Never change the agreed selling price.
      await db.query('UPDATE '+table+' SET quoteMarkup=ROUND(100*quoteMargin/(100-quoteMargin),2) WHERE quoteMargin IS NOT NULL AND quoteMarkup IS NULL');
    }
  }
  async down(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items']) {
      await db.query('UPDATE '+table+' SET quoteMargin=ROUND(100*quoteMarkup/(100+quoteMarkup),2)');
      await db.dropColumn(table,'quoteMarkup');
    }
  }
}
