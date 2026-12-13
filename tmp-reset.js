const mysql = require('mysql2/promise');
(async () => {
  const c = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: 'mame',
    database: 'ian',
  });
  await c.query(
    `UPDATE order_items SET status='Received', quantityProduced=0, quantityPrinted=0,
     quantityQualityControlled=0, quantityDelivered=0
     WHERE id=?`,
    ['f2d1c7b8-8cdb-43fa-84b8-aeff6a170a71'],
  );
  console.log('reset PI-845040 line to Received');
  await c.end();
})();
