import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentAccounts1794000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      'CREATE TABLE IF NOT EXISTS document_sequences (prefix VARCHAR(32) PRIMARY KEY, counter BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB',
    );
    await q.query(`CREATE TABLE IF NOT EXISTS payment_accounts (
     code VARCHAR(80) PRIMARY KEY, kind VARCHAR(16) NOT NULL, bank VARCHAR(120), holder VARCHAR(120),
     accountNumber VARCHAR(64), opening DECIMAL(16,2) NOT NULL, actor VARCHAR(36) NOT NULL,
     createdAt DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), UNIQUE KEY bank_account(bank,accountNumber)
   ) ENGINE=InnoDB`);
    // Older installs have utf8mb3 IDs even when the database default is utf8mb4.
    const [id] = await q.query(
      "SELECT CHARACTER_SET_NAME charsetName,COLLATION_NAME collationName FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='purchases' AND column_name='id'",
    );
    if (
      !id ||
      ![id.charsetName, id.collationName].every(
        (v) => typeof v === 'string' && /^[a-z0-9_]+$/i.test(v),
      )
    )
      throw new Error('Cannot resolve purchases.id character set');
    await q.query(`CREATE TABLE IF NOT EXISTS account_movements (
     id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, code VARCHAR(80) NOT NULL,
     kind VARCHAR(24) NOT NULL, amount DECIMAL(16,2) NOT NULL, reference VARCHAR(120) NOT NULL,
     purchaseId VARCHAR(36) CHARACTER SET ${id.charsetName} COLLATE ${id.collationName}, actor VARCHAR(36) NOT NULL, day DATE NOT NULL,
     posted DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6), UNIQUE KEY posting(code,reference),
     INDEX purchase_payments(purchaseId), CONSTRAINT movement_purchase FOREIGN KEY(purchaseId) REFERENCES purchases(id) ON DELETE RESTRICT
   ) ENGINE=InnoDB`);
  }
  async down(q: QueryRunner) {
    for (const table of [
      'account_movements',
      'payment_accounts',
      'document_sequences',
    ]) {
      if ((await q.query('SELECT 1 FROM ' + table + ' LIMIT 1')).length)
        throw new Error('Cannot drop posted account or sequence data');
    }
    for (const table of [
      'account_movements',
      'payment_accounts',
      'document_sequences',
    ])
      await q.query('DROP TABLE ' + table);
  }
}
