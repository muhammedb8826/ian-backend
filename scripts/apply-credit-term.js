/**
 * Applies creditTerm column when TypeORM migration history is out of sync.
 */
require('dotenv').config({ path: '.env.local' });
require('dotenv').config();
const mysql = require('mysql2/promise');

async function columnExists(conn, table, column) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS cnt
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = ?
       AND COLUMN_NAME = ?`,
    [table, column],
  );
  return Number(rows[0].cnt) > 0;
}

async function migrationRecorded(conn, name) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) AS cnt FROM migrations WHERE name = ?`,
    [name],
  );
  return Number(rows[0].cnt) > 0;
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_DATABASE || 'ian',
    multipleStatements: true,
  });

  try {
    if (!(await columnExists(conn, 'payment_terms', 'creditTerm'))) {
      await conn.query(`
        ALTER TABLE payment_terms
        ADD COLUMN creditTerm enum ('full_credit', 'advance_30', 'advance_50', 'full_payment')
        NOT NULL DEFAULT 'full_payment'
      `);
      console.log('Added payment_terms.creditTerm');
    } else {
      console.log('payment_terms.creditTerm already exists');
    }

    await conn.query(`
      UPDATE payment_terms
      SET creditTerm = CASE
        WHEN forcePayment = 1 THEN 'full_payment'
        ELSE 'full_credit'
      END
      WHERE creditTerm = 'full_payment' OR creditTerm IS NOT NULL
    `);
    // Only remap rows that still look like defaults from forcePayment backfill intent
    await conn.query(`
      UPDATE payment_terms
      SET creditTerm = 'full_credit'
      WHERE forcePayment = 0 AND creditTerm = 'full_payment'
    `);
    console.log('Backfilled creditTerm from forcePayment');

    if (!(await migrationRecorded(conn, 'AddPaymentCreditTerm1778300000000'))) {
      await conn.query(
        `INSERT INTO migrations (timestamp, name) VALUES (?, ?)`,
        [1778300000000, 'AddPaymentCreditTerm1778300000000'],
      );
      console.log('Recorded migration: AddPaymentCreditTerm1778300000000');
    }

    console.log('Done.');
  } finally {
    await conn.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
