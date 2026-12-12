import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProformaCreditTerm1778400000000 implements MigrationInterface {
  name = 'AddProformaCreditTerm1778400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`proforma_invoices\`
      ADD \`creditTerm\` enum('full_credit','advance_30','advance_50','full_payment')
      NOT NULL DEFAULT 'full_payment'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`proforma_invoices\` DROP COLUMN \`creditTerm\``,
    );
  }
}
