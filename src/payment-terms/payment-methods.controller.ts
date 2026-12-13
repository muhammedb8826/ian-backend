import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Patch,
  Post,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PaymentMethod } from '../entities/payment-method.entity';
import { RequirePermissions } from '../decorators';

@Controller('payment-methods')
export class PaymentMethodsController {
  constructor(private readonly db: DataSource) {}
  @Get()
  list() {
    return this.db
      .getRepository(PaymentMethod)
      .find({ order: { name: 'ASC' } });
  }

  @Post()
  @RequirePermissions('settings.manage')
  async create(@Body('name') input: unknown) {
    const name =
      typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.length > 80)
      throw new BadRequestException(
        'Enter a payment method name up to 80 characters',
      );
    // Keep historical method values stable when a method is retired.
    try {
      await this.db.manager.insert(PaymentMethod, {
        code: name,
        name,
        active: true,
      });
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY')
        throw new ConflictException(
          'This method already exists. Reactivate it if disabled.',
        );
      throw e;
    }
    return this.list();
  }

  @Patch()
  @RequirePermissions('settings.manage')
  async toggle(@Body('code') code: string, @Body('active') active: boolean) {
    if (typeof code !== 'string' || typeof active !== 'boolean')
      throw new BadRequestException('Invalid method');
    return this.db.transaction(async (m) => {
      const rows = await m
        .createQueryBuilder(PaymentMethod, 'method')
        .setLock('pessimistic_write')
        .getMany();
      const row = rows.find((r) => r.code === code);
      if (!row) throw new BadRequestException('Unknown payment method');
      if (!active && !rows.some((r) => r.active && r.code !== code))
        throw new ConflictException('Keep at least one payment method active');
      row.active = active;
      return m.save(row);
    });
  }
}
