/**
 * Applies customerType + tin columns when TypeORM migration history is out of sync.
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
    // Mark stale migration as applied if the column already exists.
    if (
      (await columnExists(conn, 'proforma_invoices', 'pricesLocked')) &&
      !(await migrationRecorded(conn, 'AddProformaPriceLock1777901000000'))
    ) {
      await conn.query(
        `INSERT INTO migrations (timestamp, name) VALUES (?, ?)`,
        [1777901000000, 'AddProformaPriceLock1777901000000'],
      );
      console.log('Recorded missing migration: AddProformaPriceLock1777901000000');
    }

    if (!(await columnExists(conn, 'customers', 'customerType'))) {
      await conn.query(`
        ALTER TABLE customers
        ADD COLUMN customerType enum ('walk_in', 'company') NOT NULL DEFAULT 'walk_in'
      `);
      console.log('Added customers.customerType');
    } else {
      console.log('customers.customerType already exists');
    }

    if (!(await columnExists(conn, 'customers', 'tin'))) {
      await conn.query(`
        ALTER TABLE customers
        ADD COLUMN tin varchar(255) NULL
      `);
      console.log('Added customers.tin');
    } else {
      console.log('customers.tin already exists');
    }

    await conn.query(`
      UPDATE customers
      SET customerType = 'company'
      WHERE company IS NOT NULL AND TRIM(company) <> ''
        AND customerType = 'walk_in'
    `);
    console.log('Backfilled company customers from existing company names');

    if (!(await migrationRecorded(conn, 'AddCustomerTypeAndTin1778200000000'))) {
      await conn.query(
        `INSERT INTO migrations (timestamp, name) VALUES (?, ?)`,
        [1778200000000, 'AddCustomerTypeAndTin1778200000000'],
      );
      console.log('Recorded migration: AddCustomerTypeAndTin1778200000000');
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
