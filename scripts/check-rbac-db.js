const mysql = require('mysql2/promise');
require('dotenv').config();

(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  });
  const [rows] = await c.query(
    'SELECT id, timestamp, name FROM migrations ORDER BY id',
  );
  console.log('migrations:', rows);
  const [tables] = await c.query("SHOW TABLES LIKE 'rbac_%'");
  console.log('rbac tables:', tables);
  const [cols] = await c.query("SHOW COLUMNS FROM user LIKE 'roleId'");
  console.log('roleId col:', cols);
  await c.end();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
