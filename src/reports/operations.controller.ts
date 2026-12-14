import { ConflictException, NotFoundException } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { businessDay, statements } from './statement';
import { checkCustomer, record } from '../orders/handoff';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { RequirePermissions } from '../decorators';
import { OrderItemEvent } from '../entities/order-item-event.entity';
import { OperatorDay } from '../entities/operator-day.entity';
import { User } from '../entities/user.entity';
import { Order } from '../entities/order.entity';

const dayKey = (date: Date) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Nairobi' }).format(date);
function dayStart(day: string) {
  const date = new Date(day + 'T00:00:00+03:00');
  if (!Number.isFinite(date.getTime()) || dayKey(date) !== day)
    throw new BadRequestException('Invalid report date');
  return date;
}
const tomorrow = (day: string) => new Date(dayStart(day).getTime() + 86400000);
const money = (n: number) => Math.round(Number(n) * 100) / 100;

@Controller('reports')
export class OperationsController {
  constructor(
    private readonly db: DataSource,
    private readonly reports: ReportsService,
  ) {}

  @Get('operator-day')
  @RequirePermissions('jobs.progress', 'jobs.finish', 'jobs.approve')
  async daily(@Req() req, @Query('day') day = dayKey(new Date())) {
    const all = req.permissionCodes.includes('jobs.approve');
    const qb = this.db
      .getRepository(OrderItemEvent)
      .createQueryBuilder('event')
      .innerJoinAndSelect('event.orderItem', 'line')
      .innerJoinAndSelect('line.order', 'job')
      .leftJoinAndSelect('line.item', 'material')
      .leftJoinAndSelect('line.uom', 'unit')
      .where('event.createdAt >= :start AND event.createdAt < :end', {
        start: dayStart(day),
        end: tomorrow(day),
      })
      .andWhere('event.type IN (:...types)', { types: ['PRINT', 'PRODUCTION'] })
      .orderBy('event.createdAt', 'DESC');
    if (!all)
      qb.andWhere('(event.actorId = :id OR event.actorId IS NULL)', {
        id: req.user.id,
      });
    const events = (await qb.getMany()).filter((event) => {
      // Older events have no actor column. Use the matching order audit entry only
      // when the action, line and time identify one unambiguous handoff.
      if (!event.actorId) {
        const action =
          (event.type === 'PRINT' ? 'Print' : 'Production') +
          ' / ' +
          event.orderItemId;
        const matches = event.orderItem.order.handoff?.history?.filter(
          (entry) =>
            entry.action === action &&
            Math.abs(Date.parse(entry.at) - event.createdAt.getTime()) < 1000,
        );
        if (matches?.length === 1) event.actorId = matches[0].actor;
      }
      return all || event.actorId === req.user.id;
    });
    const reports = await this.db.manager.findBy(
      OperatorDay,
      all ? { day } : { day, actorId: req.user.id },
    );
    const ids = [
      ...new Set([...reports, ...events].map((x) => x.actorId).filter(Boolean)),
    ];
    const staff = await this.db.manager.find(User, {
      where: { id: In(ids) },
      select: ['id', 'first_name', 'last_name', 'email'],
    });
    const names = new Map(
      staff.map((u) => [
        u.id,
        [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email,
      ]),
    );
    const name = (id: string) => names.get(id) || id || 'Unattributed';
    return {
      day,
      reports: reports.map((r) => ({ ...r, operator: name(r.actorId) })),
      events: events.map((e) => ({
        id: e.id,
        actorId: e.actorId,
        operator: name(e.actorId),
        time: e.createdAt,
        series: e.orderItem.order.series,
        orderId: e.orderItem.orderId,
        item: e.orderItem.item?.name || e.orderItem.description,
        machine: e.machineName,
        quantity: e.quantity,
        unit: e.orderItem.uom?.abbreviation,
        status: e.orderItem.status,
      })),
    };
  }

  @Put('operator-day')
  @RequirePermissions('jobs.progress', 'jobs.finish')
  async submit(
    @Req() req,
    @Body() body: { day: string; summary: string; blockers?: string },
  ) {
    const { day, summary, blockers = '' } = body;
    dayStart(day);
    if (
      day > dayKey(new Date()) ||
      typeof summary !== 'string' ||
      !summary.trim() ||
      summary.length > 1000 ||
      typeof blockers !== 'string' ||
      blockers.length > 500
    )
      throw new BadRequestException(
        'Enter a shift summary for today or an earlier date',
      );
    await this.db.manager.upsert(
      OperatorDay,
      {
        day,
        actorId: req.user.id,
        summary: summary.trim(),
        blockers: blockers.trim(),
      },
      ['day', 'actorId'],
    );
    return { day };
  }

  @Get('delivery-notes/:orderId')
  @RequirePermissions('jobs.deliver', 'jobs.approve')
  async notes(@Param('orderId') orderId: string) {
    const events = await this.db
      .getRepository(OrderItemEvent)
      .createQueryBuilder('event')
      .addSelect('event.deliveryNote')
      .innerJoin('event.orderItem', 'line')
      .where('line.orderId=:orderId', { orderId })
      .andWhere("event.type='DELIVERY' AND event.deliveryNote IS NOT NULL")
      .orderBy('event.createdAt', 'DESC')
      .getMany();
    return events.map((e) => ({
      ...e.deliveryNote,
      id: e.id,
      number: 'DN-' + e.id.toUpperCase(),
      date: e.createdAt,
      quantity: e.quantity,
    }));
  }

  @Put('receivables/:id/due-date')
  @RequirePermissions('payments.manage', 'jobs.payment')
  async dueDate(
    @Param('id') id: string,
    @Body() body: { date: string; customerId: string; version: string },
    @Req() req,
  ) {
    if (typeof body?.date !== 'string' || !body.customerId)
      throw new BadRequestException('Customer and date are required');
    dayStart(body.date);
    return this.db.transaction(async (m) => {
      const job = await m.findOne(Order, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!job) throw new NotFoundException('Unknown order');
      checkCustomer(job, body.customerId);
      if (
        !job.adminApproval ||
        ['Cancelled', 'Canceled', 'Void', 'Rejected'].includes(job.status)
      )
        throw new ConflictException('Order is not active');
      if (body.date < businessDay(job.orderDate))
        throw new BadRequestException('Due date cannot precede the order');
      const changes = job.handoff?.dueDates ?? [];
      if ((changes[changes.length - 1]?.at || '') !== body.version)
        throw new ConflictException('Due date changed. Refresh the statement.');
      record(job, req.user, 'Agreed payment due ' + body.date);
      job.handoff.dueDates = [
        ...changes,
        { date: body.date, actor: req.user.id, at: new Date().toISOString() },
      ];
      await m.save(job);
      return { date: body.date };
    });
  }

  @Get('statements')
  @RequirePermissions('reports.read')
  async statement(
    @Query('start') start = '',
    @Query('end') end = '',
    @Query('search') search = '',
  ) {
    end = end || businessDay(new Date());
    dayStart(end);
    if (start) dayStart(start);
    if (start > end) throw new BadRequestException('Invalid date range');
    if (typeof search !== 'string')
      throw new BadRequestException('Invalid customer search');
    const qb = this.db
      .getRepository(Order)
      .createQueryBuilder('job')
      .innerJoinAndSelect('job.customer', 'customer')
      .leftJoinAndSelect('job.paymentTerm', 'term')
      .leftJoinAndSelect('term.transactions', 'receipt')
      .where('job.adminApproval = true')
      .andWhere('job.status NOT IN (:...excluded)', {
        excluded: ['Cancelled', 'Canceled', 'Void', 'Rejected'],
      })
      .orderBy('job.orderDate', 'ASC')
      .addOrderBy('job.id', 'ASC');
    if (search.trim())
      qb.andWhere(
        '(customer.fullName LIKE :text OR customer.company LIKE :text OR customer.phone LIKE :text)',
        { text: '%' + search.trim() + '%' },
      );
    const orders = await qb.getMany();
    const actors = new Set<string>();
    for (const order of orders)
      for (const id of Object.values(order.handoff?.receiptActors ?? {}))
        actors.add(id);
    const staff = actors.size
      ? await this.db
          .getRepository(User)
          .find({
            select: {
              id: true,
              first_name: true,
              last_name: true,
              email: true,
            },
            where: { id: In([...actors]) },
          })
      : [];
    const names = new Map(
      staff.map((u) => [
        u.id,
        [u.first_name, u.last_name].filter(Boolean).join(' ') || u.email,
      ]),
    );
    // Load cost lines separately so each receipt isn't repeated for every component.
    const period = orders.filter(
      (o) =>
        businessDay(o.orderDate) >= start && businessDay(o.orderDate) <= end,
    );
    for (let i = 0; i < period.length; i += 250) {
      const batch = period.slice(i, i + 250);
      const details = await this.db.getRepository(Order).find({
        where: { id: In(batch.map((o) => o.id)) },
        relations: {
          orderItems: {
            components: true,
            pricing: true,
            item: { unitCategory: true },
          },
          commission: { transactions: true },
        },
      });
      const byId = new Map(details.map((o) => [o.id, o]));
      for (const order of batch) {
        const detail = byId.get(order.id);
        if (!detail)
          throw new ConflictException(
            'Order changed while preparing statement',
          );
        order.orderItems = detail.orderItems;
        order.commission = detail.commission;
      }
    }
    return statements(orders, start, end, names, (o) =>
      this.reports.customerEconomics(o),
    );
  }

  @Get('customer-financials')
  @RequirePermissions('reports.read')
  async financials(
    @Query('start') start?: string,
    @Query('end') end?: string,
    @Query('search') search?: string,
  ) {
    if (start && end && start > end)
      throw new BadRequestException('End date must follow start date');
    const qb = this.db
      .getRepository(Order)
      .createQueryBuilder('job')
      .innerJoinAndSelect('job.customer', 'customer')
      .leftJoinAndSelect('job.paymentTerm', 'term')
      .where('job.adminApproval = true')
      .andWhere('job.status NOT IN (:...excluded)', {
        excluded: ['Cancelled', 'Canceled', 'Void', 'Rejected'],
      })
      .orderBy('customer.fullName', 'ASC')
      .addOrderBy('job.orderDate', 'DESC');
    if (start)
      qb.andWhere('job.orderDate >= :start', { start: dayStart(start) });
    if (end) qb.andWhere('job.orderDate < :end', { end: tomorrow(end) });
    if (search?.trim())
      qb.andWhere(
        '(customer.fullName LIKE :text OR customer.company LIKE :text OR customer.phone LIKE :text)',
        { text: '%' + search.trim() + '%' },
      );
    const orders = await qb.getMany();
    const groups = new Map<
      string,
      {
        id: string;
        customer: string;
        phone: string;
        total: number;
        paid: number;
        balance: number;
        credit: number;
        orders: ReturnType<typeof row>[];
      }
    >();
    function row(o: Order) {
      const term = o.paymentTerm?.[0],
        total = money(o.grandTotal),
        paid = money(term?.totalAmount ?? 0);
      return {
        id: o.id,
        series: o.series,
        date: o.orderDate,
        status: o.status,
        total,
        paid,
        balance: money(total - paid),
        term: term?.creditTerm,
      };
    }
    for (const order of orders) {
      const line = row(order);
      const group = groups.get(order.customerId) ?? {
        id: order.customerId,
        customer: order.customer.company || order.customer.fullName,
        phone: order.customer.phone,
        total: 0,
        paid: 0,
        balance: 0,
        credit: 0,
        orders: [],
      };
      group.orders.push(line);
      group.total = money(group.total + line.total);
      group.paid = money(group.paid + line.paid);
      group.balance = money(group.balance + line.balance);
      if (line.term === 'full_credit')
        group.credit = money(group.credit + line.balance);
      groups.set(group.id, group);
    }
    return [...groups.values()].sort((a, b) => b.balance - a.balance);
  }
}
