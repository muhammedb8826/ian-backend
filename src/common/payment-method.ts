import { BadRequestException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PaymentMethod } from '../entities/payment-method.entity';
export async function requirePaymentMethod(m: EntityManager, code: string) {
  const method =
    typeof code === 'string' && code
      ? await m.findOneBy(PaymentMethod, { code, active: true })
      : null;
  if (!method || method.code !== code)
    throw new BadRequestException('Select an active payment method');
}
