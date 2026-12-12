import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPaymentCreditTerm1778300000000 implements MigrationInterface {
  name = 'AddPaymentCreditTerm1778300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`payment_terms\`
      ADD COLUMN \`creditTerm\` enum ('full_credit', 'advance_30', 'advance_50', 'full_payment')
      NOT NULL DEFAULT 'full_payment'
    `);

    // Legacy forcePayment=true meant cash before work; map to full payment.
    // forcePayment=false meant pay later; map to full credit.
    await queryRunner.query(`
      UPDATE \`payment_terms\`
      SET \`creditTerm\` = CASE
        WHEN \`forcePayment\` = 1 THEN 'full_payment'
        ELSE 'full_credit'
      END
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`payment_terms\`
      DROP COLUMN \`creditTerm\`
    `);
  }
}
