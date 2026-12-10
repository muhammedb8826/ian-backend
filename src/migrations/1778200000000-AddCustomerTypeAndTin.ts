import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCustomerTypeAndTin1778200000000 implements MigrationInterface {
  name = 'AddCustomerTypeAndTin1778200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`customers\`
      ADD COLUMN \`customerType\` enum ('walk_in', 'company') NOT NULL DEFAULT 'walk_in'
    `);

    await queryRunner.query(`
      ALTER TABLE \`customers\`
      ADD COLUMN \`tin\` varchar(255) NULL
    `);

    // Existing rows with a company name become company customers.
    await queryRunner.query(`
      UPDATE \`customers\`
      SET \`customerType\` = 'company'
      WHERE \`company\` IS NOT NULL AND TRIM(\`company\`) <> ''
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`customers\`
      DROP COLUMN \`tin\`
    `);

    await queryRunner.query(`
      ALTER TABLE \`customers\`
      DROP COLUMN \`customerType\`
    `);
  }
}
