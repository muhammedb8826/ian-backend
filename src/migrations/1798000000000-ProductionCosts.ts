import { MigrationInterface, QueryRunner } from 'typeorm';

export class ProductionCosts1798000000000 implements MigrationInterface {
  async up(db: QueryRunner) {
    const [id] = await db.query(
      "SHOW FULL COLUMNS FROM pricing WHERE Field='id'",
    );
    if (!/^\w+$/.test(id.Collation))
      throw new Error('Invalid pricing collation');
    await db.query(`CREATE TABLE production_costs (
    pricingId varchar(36) CHARACTER SET ${id.Collation.split('_')[0]} COLLATE ${id.Collation} PRIMARY KEY,
    rules JSON NOT NULL, updatedBy varchar(36) NOT NULL,
    updatedAt timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (pricingId) REFERENCES pricing(id) ON DELETE CASCADE
 ) ENGINE=InnoDB`);
  }
  async down(db: QueryRunner) {
    await db.query('DROP TABLE production_costs');
  }
}
