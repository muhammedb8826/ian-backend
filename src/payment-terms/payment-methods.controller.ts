import {
  accountLedger,
  postMovement,
  supplierCredit,
  validAmount,
} from './account-ledger';
import { Req } from '@nestjs/common';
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
  async list() {
    const methods = await this.db
      .getRepository(PaymentMethod)
      .find({ order: { name: 'ASC' } });
    const banks = await this.db.query(
      "SELECT code,bank,RIGHT(accountNumber,4) AS ending FROM payment_accounts WHERE kind='Bank'",
    );
    return methods.map((method) => {
      const profile = banks.find((row) => row.code === method.code);
      return {
        ...method,
        displayName: profile
          ? method.name + ' / ' + profile.bank + ' ...' + profile.ending
          : method.name,
      };
    });
  }

  @Get('ledger')
  @RequirePermissions('payments.manage', 'settings.manage')
  ledger() {
    return this.db.transaction((m) => accountLedger(m));
  }

  @Post('transactions')
  @RequirePermissions('payments.manage')
  post(@Body() body: Parameters<typeof postMovement>[1], @Req() req) {
    return this.db.transaction((m) => postMovement(m, body, req.user.id));
  }

  @Post('account')
  @RequirePermissions('settings.manage')
  async account(
    @Body()
    body: {
      code: string;
      kind: string;
      bank: string;
      holder: string;
      accountNumber: string;
      opening: number;
    },
    @Req() req,
  ) {
    const { code, kind } = body;
    if (
      typeof code !== 'string' ||
      !code ||
      !['Bank', 'Cash', 'Wallet', 'Other'].includes(kind) ||
      (await this.db.manager.findOneBy(PaymentMethod, { code }))?.code !== code
    )
      throw new BadRequestException('Choose a method and account type');
    const bank = kind === 'Bank';
    const details = [body.bank, body.holder, body.accountNumber].map((v) =>
      typeof v === 'string' ? v.trim() : '',
    );
    if (
      bank &&
      (details.some((v) => !v || v.length > 120) || details[2].length > 64)
    )
      throw new BadRequestException(
        'Provide bank name, account holder and account number',
      );
    try {
      await this.db.query(
        'INSERT INTO payment_accounts (code,kind,bank,holder,accountNumber,opening,actor) VALUES (?,?,?,?,?,?,?)',
        [
          code,
          kind,
          ...(bank ? details : [null, null, null]),
          validAmount(body.opening, true),
          req.user.id,
        ],
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY')
        throw new ConflictException(
          'Method already configured or bank account already exists',
        );
      throw e;
    }
    return { code };
  }

  @Post()
  @RequirePermissions('settings.manage')
  async create(@Body('name') input: unknown) {
    const name =
      typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
    if (!name || name.toLowerCase() === supplierCredit || name.length > 80)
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
