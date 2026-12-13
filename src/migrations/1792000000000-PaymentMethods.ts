import { MigrationInterface, QueryRunner } from 'typeorm';
export class PaymentMethods1792000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      'CREATE TABLE IF NOT EXISTS payment_methods (code VARCHAR(80) PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE, active TINYINT(1) NOT NULL DEFAULT 1) ENGINE=InnoDB',
    );
    await q.query(
      "INSERT IGNORE INTO payment_methods (code,name) VALUES ('cash','Cash'),('bank-transfer','Bank Transfer'),('mobile-banking','Mobile Banking'),('check','Check'),('bank','Bank')",
    );
  }
  async down(q: QueryRunner) {
    await q.query('DROP TABLE payment_methods');
  }
}
