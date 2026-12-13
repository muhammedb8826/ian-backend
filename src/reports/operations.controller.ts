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
  constructor(private readonly db: DataSource) {}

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
