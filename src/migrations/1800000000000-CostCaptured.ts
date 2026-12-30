import { MigrationInterface, QueryRunner } from 'typeorm';

export class CostCaptured1800000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    await db.query('ALTER TABLE order_items ADD COLUMN costCaptured boolean NOT NULL DEFAULT false');
  }
  async down(db: QueryRunner) {
    await db.query('ALTER TABLE order_items DROP COLUMN costCaptured');
  }
}
