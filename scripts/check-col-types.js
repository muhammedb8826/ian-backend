require('dotenv').config();
const mysql = require('mysql2/promise');

(async () => {
  const c = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USERNAME,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_DATABASE,
  });
  const [a] = await c.query("SHOW FULL COLUMNS FROM user LIKE 'id'");
  const [b] = await c.query("SHOW FULL COLUMNS FROM user LIKE 'roleId'");
  const [d] = await c.query("SHOW FULL COLUMNS FROM rbac_role LIKE 'id'");
  console.log({
    userId: a[0] && { type: a[0].Type, collation: a[0].Collation },
    roleId: b[0] && { type: b[0].Type, collation: b[0].Collation },
    rbacId: d[0] && { type: d[0].Type, collation: d[0].Collation },
  });
  await c.end();
})();
