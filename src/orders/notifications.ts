import { EntityManager } from 'typeorm';
import { Order } from '../entities/order.entity';
import {
  awaitingPickup,
  needsConfirmation,
  productionStatuses,
  Staff,
} from './handoff';

/** Open work only. One document can have several departments working on different quantities. */
export async function workflowNotifications(m: EntityManager, user: Staff) {
  const permissions = new Set(user.permissions);
  const can = (...keys: string[]) => keys.some((k) => permissions.has(k));
  const tasks = new Map<
    string,
    { id: string; series: string; title: string; path: string; updatedAt: Date }
  >();
  function add(
    doc: { id: string; series: string; updatedAt: Date },
    title: string,
    path: string,
  ) {
    const id = path + ':' + title;
    tasks.set(id, {
      id,
      series: doc.series,
      title,
      path,
      updatedAt: doc.updatedAt,
    });
  }
  if (can('proformas.read')) {
    const actions: Record<string, string> = {};
    if (can('jobs.approve')) actions.PendingApproval = 'Review proforma';
    if (can('proformas.workflow'))
      Object.assign(actions, {
        Approved: 'Send approved proforma',
        Sent: 'Await customer acceptance',
        Accepted: 'Convert to order',
        Rejected: 'Revise rejected proforma',
      });
    if (Object.keys(actions).length) {
      const rows = await m.query(
        'SELECT id,series,status,updatedAt FROM proforma_invoices WHERE convertedOrderId IS NULL AND status IN (?)',
        [Object.keys(actions)],
      );
      for (const row of rows)
        add(row, actions[row.status], 'proformas/' + row.id);
    }
  }
  if (
    can('orders.read') &&
    can(
      'jobs.release',
      'jobs.confirm',
      'payments.manage',
      'jobs.designProgress',
      'jobs.transfer',
      'jobs.progress',
      'jobs.finish',
      'jobs.approve',
      'jobs.deliver',
    )
  ) {
    const q = m
      .createQueryBuilder(Order, 'job')
      .innerJoin('job.orderItems', 'line')
      .select([
        'job.id',
        'job.series',
        'job.updatedAt',
        'job.handoff',
        'line.id',
        'line.status',
        'line.quantity',
        'line.quantityProduced',
        'line.quantityQualityControlled',
        'line.quantityDelivered',
      ])
      .where('job.adminApproval = true')
      .andWhere("job.status NOT IN ('Delivered','Cancelled','Rejected')")
      .andWhere('line.quantityDelivered < line.quantity');
    if (user.roles === 'OPERATOR') {
      q.innerJoin('line.item', 'material').innerJoin(
        'user_machine',
        'assignment',
        'assignment.machineId=material.machineId AND assignment.userId=:uid',
        { uid: user.id },
      );
    }
    for (const job of await q.getMany()) {
      const details = 'order/' + job.id;
      const action = 'notifications/' + job.id + '?tab=';
      if (!job.handoff?.released) {
        if (can('jobs.release', 'payments.manage'))
          add(job, 'Gate 1 · Review payment and release', details);
        continue;
      }
      for (const line of job.orderItems) {
        if (
          can('jobs.transfer', 'jobs.designProgress') &&
          ['Received', 'Rejected'].includes(line.status)
        )
          add(job, 'Design requested', action + 'proof-ready');
        if (
          can('jobs.progress', 'jobs.finish') &&
          productionStatuses.includes(line.status) &&
          line.quantityProduced < line.quantity
        )
          add(job, 'Production pending', action + 'print-ready');
        if (
          can('jobs.approve', 'jobs.progress', 'jobs.finish') &&
          line.quantityProduced > line.quantityQualityControlled
        )
          add(job, 'Quality control pending', action + 'quality-control');
        if (
          can('jobs.confirm', 'payments.manage') &&
          needsConfirmation(job, line)
        )
          add(job, 'Gate 2 · Confirm payment for delivery', details);
        if (can('jobs.deliver') && awaitingPickup(job, line))
          add(job, 'Ready for delivery', action + 'delivery');
      }
    }
  }
  if (
    can('purchases.read') &&
    can('purchases.update', 'payments.manage', 'jobs.issue')
  ) {
    const rows =
      await m.query(`SELECT p.id,p.series,l.status,l.updatedAt,p.purchaserId FROM purchases p JOIN purchase_items l ON l.purchaseId=p.id
     WHERE l.status IN ('Purchased','Approved','Returned') ORDER BY l.updatedAt`);
    for (const row of rows) {
      const path = 'purchase-notifications/' + row.id;
      if (row.status === 'Purchased' && can('payments.manage'))
        add(row, 'Approve purchase', path + '?tab=pending');
      if (row.status === 'Approved' && can('jobs.issue'))
        add(row, 'Receive purchase', path + '?tab=receive');
      if (
        row.status === 'Returned' &&
        can('purchases.update') &&
        (row.purchaserId === user.id || user.roles === 'ADMIN')
      )
        add(row, 'Revise returned purchase', 'inventory/purchases/' + row.id);
    }
  }
  if (
    can('store_requests.read') &&
    can('store_requests.manage', 'store_requests.create', 'jobs.issue')
  ) {
    const rows = await m.query(
      `SELECT s.id,s.series,l.status,l.updatedAt,s.operatorId FROM sales s JOIN sale_items l ON l.saleId=s.id
     WHERE l.status IN ('Requested','Approved','Rejected') AND (s.operatorId=? OR ?=1) ORDER BY l.updatedAt`,
      [user.id, Number(can('store_requests.manage', 'jobs.issue'))],
    );
    for (const row of rows) {
      const path = 'store-request-notifications/' + row.id;
      if (
        row.status === 'Requested' &&
        can('store_requests.manage') &&
        can('jobs.approve')
      )
        add(row, 'Review stock request', path + '?tab=pending');
      if (
        row.status === 'Approved' &&
        can('jobs.issue') &&
        row.operatorId !== user.id
      )
        add(row, 'Issue materials', path + '?tab=stock-out');
      if (row.status === 'Rejected' && row.operatorId === user.id)
        add(
          row,
          'Review rejected stock request',
          'inventory/store-request/' + row.id,
        );
    }
  }
  return [...tasks.values()].sort(
    (a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt),
  );
}
