const mysql = require('mysql2/promise');
(async () => {
  const c = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: 'mame',
    database: 'ian',
  });
  for (const code of ['SUPERVISOR', 'RECEPTION']) {
    const [r] = await c.query(
      `SELECT p.code FROM rbac_role_permission rp
       JOIN rbac_role r ON r.id=rp.roleId
       JOIN rbac_permission p ON p.id=rp.permissionId
       WHERE r.code=? AND (p.code LIKE 'jobs.%' OR p.code LIKE 'proformas.%')
       ORDER BY p.code`,
      [code],
    );
    console.log(code, r.map((x) => x.code));
  }
  await c.end();
})();
