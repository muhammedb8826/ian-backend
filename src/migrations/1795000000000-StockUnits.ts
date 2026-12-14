import { MigrationInterface, QueryRunner } from 'typeorm';
const fields = {
  items: [
    'reorder_level',
    'initial_stock',
    'updated_initial_stock',
    'quantity',
  ],
  operator_stock: ['quantity', 'unit'],
  order_items: [
    'width',
    'height',
    'quantity',
    'quantityProduced',
    'quantityPrinted',
    'quantityQualityControlled',
    'quantityDelivered',
    'unit',
  ],
  order_item_components: ['quantity'],
  order_item_events: ['quantity'],
  orders: ['totalQuantity'],
  purchases: ['totalQuantity'],
  purchase_items: ['quantity', 'unit'],
  sales: ['totalQuantity'],
  sale_items: ['quantity', 'unit'],
  proforma_invoices: ['totalQuantity'],
  proforma_invoice_items: ['width', 'height', 'quantity', 'unit'],
  uom: ['conversionRate'],
  unit_category: ['constantValue'],
};

export class StockUnits1795000000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    for (const [table, names] of Object.entries(fields)) {
      const metadata: Array<{
        name: string;
        typ: string;
        nullable: string;
        def: string | null;
      }> = await r.query(
        `SELECT COLUMN_NAME AS name,COLUMN_TYPE AS typ,IS_NULLABLE AS nullable,COLUMN_DEFAULT AS def
          FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name=?`,
        [table],
      );
      const changes: string[] = [];
      for (const name of names) {
        const column = metadata.find((c) => c.name === name);
        if (!column) throw new Error('Missing ' + table + '.' + name);
        const zeroDefault =
          (table === 'order_items' &&
            name.startsWith('quantity') &&
            name !== 'quantity') ||
          (table === 'proforma_invoice_items' &&
            ['unit', 'quantity'].includes(name)) ||
          (table === 'proforma_invoices' && name === 'totalQuantity');
        const def = column.def ?? (zeroDefault ? '0' : null);
        if (column.typ === 'decimal(18,6)' && def === column.def) continue;
        changes.push(
          'MODIFY COLUMN `' +
            name +
            '` DECIMAL(18,6) ' +
            (column.nullable === 'YES' ? 'NULL' : 'NOT NULL') +
            (def != null && Number.isFinite(Number(def))
              ? ' DEFAULT ' + Number(def)
              : ''),
        );
      }
      if (changes.length)
        await r.query('ALTER TABLE `' + table + '` ' + changes.join(', '));
    }
    // Record actual balance changes, including manual adjustments, in the writer's transaction.
    await r.query(`CREATE TABLE IF NOT EXISTS stock_movements (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, itemId varchar(36) NOT NULL,
    location varchar(24) NOT NULL, stockId varchar(36) NOT NULL,
    movement varchar(16) NOT NULL, delta decimal(18,6) NOT NULL,
    balance decimal(18,6) NOT NULL, recordedAt datetime(6) DEFAULT CURRENT_TIMESTAMP(6),
    INDEX stock_history (itemId,location,id), INDEX stock_balance (location,stockId,id)
  ) ENGINE=InnoDB`);
    const insert =
      'INSERT INTO stock_movements (itemId,location,stockId,movement,delta,balance)';
    for (const table of ['items', 'operator_stock']) {
      const key = table === 'items' ? 'id' : 'itemId';
      await r.query(`${insert} SELECT s.${key}, '${table}', s.id, 'opening', s.quantity, s.quantity
    FROM ${table} s WHERE NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.location='${table}' AND m.stockId=s.id)`);
      for (const action of ['INSERT', 'UPDATE', 'DELETE']) {
        const trigger = 'track_' + table + '_' + action;
        await r.query('DROP TRIGGER IF EXISTS ' + trigger);
        const row = action === 'DELETE' ? 'OLD' : 'NEW';
        const before = action === 'INSERT' ? '0' : 'OLD.quantity';
        const after = action === 'DELETE' ? '0' : 'NEW.quantity';
        await r.query(`CREATE TRIGGER ${trigger} AFTER ${action} ON ${table} FOR EACH ROW
       ${insert} SELECT ${row}.${key}, '${table}', ${row}.id, '${action}', ${after}-${before}, ${after}
       FROM DUAL WHERE ${after} <> ${before}`);
      }
    }
    await r.query(`CREATE OR REPLACE VIEW stock_discrepancies AS
    SELECT itemId,location,stockId,SUM(difference) AS difference FROM (
      SELECT id AS itemId,'items' AS location,id AS stockId,quantity AS difference FROM items
      UNION ALL SELECT itemId,'operator_stock',id,quantity FROM operator_stock
      UNION ALL SELECT itemId,location,stockId,-delta FROM stock_movements
    ) balances GROUP BY itemId,location,stockId HAVING SUM(difference)<>0`);
  }
  async down() {
    throw new Error(
      'Rollback would lose fractional balances and movement history. Restore the pre-migration backup.',
    );
  }
}
