import { MigrationInterface, QueryRunner } from 'typeorm';
export class CreditLevels1797000000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE IF NOT EXISTS credit_levels (
 id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(80) NOT NULL UNIQUE,
 amount DECIMAL(12,2) NOT NULL, blocked BOOLEAN NOT NULL DEFAULT FALSE,
 updatedBy VARCHAR(36), updatedAt DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)
 ) ENGINE=InnoDB`);
    if (!(await r.hasColumn('customer_credit_approvals', 'levelId')))
      await r.query(
        'ALTER TABLE customer_credit_approvals ADD levelId INT UNSIGNED NULL, ADD FOREIGN KEY(levelId) REFERENCES credit_levels(id)',
      );
    await r.query(`INSERT IGNORE INTO credit_levels(name,amount)
 SELECT CONCAT('Existing ETB ',amount),amount FROM customer_credit_approvals WHERE amount>0 AND levelId IS NULL GROUP BY amount ORDER BY amount`);
    await r.query(`UPDATE customer_credit_approvals a JOIN credit_levels l ON l.name=CONCAT('Existing ETB ',a.amount)
 SET a.levelId=l.id WHERE a.levelId IS NULL AND a.amount>0`);
  }
  async down() {
    throw new Error('Preserve assigned credit levels');
  }
}
