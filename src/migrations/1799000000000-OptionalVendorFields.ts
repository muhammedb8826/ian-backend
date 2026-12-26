import { MigrationInterface, QueryRunner } from 'typeorm';

export class OptionalVendorFields1799000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query(`ALTER TABLE vendors
      MODIFY COLUMN company VARCHAR(255) NULL,
      MODIFY COLUMN address VARCHAR(255) NULL,
      MODIFY COLUMN \`reference\` VARCHAR(255) NULL`);
  }

  async down(db: QueryRunner) {
    const [missing] = await db.query(`SELECT 1 FROM vendors
      WHERE company IS NULL OR address IS NULL OR \`reference\` IS NULL LIMIT 1`);
    if (missing) {
      throw new Error('Complete missing vendor company, address and reference values before rollback.');
    }
    await db.query(`ALTER TABLE vendors
      MODIFY COLUMN company VARCHAR(255) NOT NULL,
      MODIFY COLUMN address VARCHAR(255) NOT NULL,
      MODIFY COLUMN \`reference\` VARCHAR(255) NOT NULL`);
  }
}
