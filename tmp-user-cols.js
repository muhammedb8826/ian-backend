const mysql = require('mysql2/promise');
(async () => {
  const c = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: 'mame',
    database: 'ian',
  });
  const [cols] = await c.query('DESCRIBE user');
  console.log(cols.map((x) => x.Field).join(', '));
  const [u] = await c.query(
    "SELECT id, email, roles FROM user WHERE email LIKE '%reception%' OR email LIKE 'cs@%' OR roles='RECEPTION'",
  );
  console.log(u);
  await c.end();
})();
