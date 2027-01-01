import { MigrationInterface, QueryRunner } from 'typeorm';

export class LineCostsAndStamp1801000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items']) {
      if (!await db.hasColumn(table,'costOverride'))
        await db.query('ALTER TABLE '+table+' ADD costOverride DECIMAL(16,2) NULL');
    }
    if (!await db.hasColumn('site_settings','stampData'))
      await db.query('ALTER TABLE site_settings ADD stampData MEDIUMTEXT NULL');
  }

  async down(db: QueryRunner) {
    for (const table of ['order_items','proforma_invoice_items'])
      await db.dropColumn(table,'costOverride');
    await db.dropColumn('site_settings','stampData');
  }
}
