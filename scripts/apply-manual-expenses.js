require('dotenv').config({ path: '.env.local' });
require('dotenv').config();
const mysql = require('mysql2/promise');

(async () => {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
    multipleStatements: true,
  });

  const [cols] = await conn.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'fixed_cost'`,
  );
  console.log(
    'before columns:',
    cols.map((c) => c.COLUMN_NAME).join(', '),
  );

  await conn.query('DELETE FROM fixed_cost');

  const [idx] = await conn.query(
    `SELECT DISTINCT INDEX_NAME
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'fixed_cost'
       AND INDEX_NAME <> 'PRIMARY'
       AND NON_UNIQUE = 0`,
  );

  for (const row of idx) {
    await conn.query(`ALTER TABLE fixed_cost DROP INDEX \`${row.INDEX_NAME}\``);
    console.log('dropped index', row.INDEX_NAME);
  }

  const names = new Set(cols.map((c) => c.COLUMN_NAME));
  if (!names.has('amount')) {
    await conn.query('ALTER TABLE fixed_cost ADD COLUMN amount float NULL');
  }
  if (!names.has('expenseDate')) {
    await conn.query('ALTER TABLE fixed_cost ADD COLUMN expenseDate date NULL');
  }
  if (!names.has('note')) {
    await conn.query('ALTER TABLE fixed_cost ADD COLUMN note text NULL');
  }

  if (names.has('monthlyFixedCost') || names.has('dailyFixedCost')) {
    await conn.query(`
      UPDATE fixed_cost
      SET
        amount = COALESCE(NULLIF(monthlyFixedCost, 0), NULLIF(dailyFixedCost, 0), 0),
        expenseDate = DATE(createdAt)
      WHERE amount IS NULL
    `);
  } else {
    await conn.query(`
      UPDATE fixed_cost
      SET
        amount = COALESCE(amount, 0),
        expenseDate = COALESCE(expenseDate, DATE(createdAt))
      WHERE amount IS NULL OR expenseDate IS NULL
    `);
  }

  await conn.query(`
    ALTER TABLE fixed_cost
      MODIFY COLUMN amount float NOT NULL,
      MODIFY COLUMN expenseDate date NOT NULL
  `);

  if (names.has('monthlyFixedCost')) {
    await conn.query('ALTER TABLE fixed_cost DROP COLUMN monthlyFixedCost');
  }
  if (names.has('dailyFixedCost')) {
    await conn.query('ALTER TABLE fixed_cost DROP COLUMN dailyFixedCost');
  }

  await conn.query(`
    INSERT INTO migrations (timestamp, name)
    SELECT 1778000000000, 'ConvertFixedCostToManualExpenses1778000000000'
    FROM DUAL
    WHERE NOT EXISTS (
      SELECT 1 FROM migrations
      WHERE name = 'ConvertFixedCostToManualExpenses1778000000000'
    )
  `);

  const [after] = await conn.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'fixed_cost'`,
  );
  console.log(
    'after columns:',
    after.map((c) => c.COLUMN_NAME).join(', '),
  );

  const [count] = await conn.query('SELECT COUNT(*) AS c FROM fixed_cost');
  console.log('expense rows:', count[0].c);

  await conn.end();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
