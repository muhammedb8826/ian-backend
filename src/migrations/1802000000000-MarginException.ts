import { MigrationInterface, QueryRunner } from 'typeorm';

export class MarginException1802000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('ALTER TABLE proforma_invoice_items ADD marginException BOOLEAN NOT NULL DEFAULT FALSE');
  }
  async down(db: QueryRunner) {
    await db.dropColumn('proforma_invoice_items','marginException');
  }
}
