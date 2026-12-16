import { MigrationInterface, QueryRunner } from 'typeorm';
export class CustomerCredit1796000000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE IF NOT EXISTS customer_credit_approvals (
 id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
 customerId VARCHAR(36) NOT NULL, amount DECIMAL(12,2) NOT NULL,
 actorId VARCHAR(36) NOT NULL, actorRole VARCHAR(32) NOT NULL,
 createdAt DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6),
 INDEX customer_approval(customerId,id)
 ) ENGINE=InnoDB`);
  }
  async down() {
    throw new Error(
      'Preserve customer credit approval history during rollback',
    );
  }
}
