import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProformaPriceLock1777901000000 implements MigrationInterface {
  name = 'AddProformaPriceLock1777901000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoices\` ADD \`pricesLocked\` tinyint NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoices\` ADD \`pricesLockedAt\` datetime NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoice_items\` ADD \`listUnitPrice\` float NOT NULL DEFAULT 0`,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoice_items\` ADD \`isPriceOverridden\` tinyint NOT NULL DEFAULT 0`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoice_items\` DROP COLUMN \`isPriceOverridden\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoice_items\` DROP COLUMN \`listUnitPrice\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoices\` DROP COLUMN \`pricesLockedAt\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoices\` DROP COLUMN \`pricesLocked\``,
    );
  }
}
