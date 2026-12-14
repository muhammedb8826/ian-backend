import { ConflictException } from '@nestjs/common';
import { CreateSaleItemDto } from './dto/create-sale-item.dto';
import { EntityManager } from 'typeorm';
import { convertStock } from '../stock-conversion';
export async function requestFields(
  manager: EntityManager,
  line: CreateSaleItemDto,
  saleId: string,
) {
  if (line.status && line.status !== 'Requested')
    throw new ConflictException('New or edited requests must be pending');
  return {
    saleId,
    itemId: line.itemId,
    uomId: line.uomId,
    ...(await convertStock(manager, line)),
    description: line.description,
    status: 'Requested',
  };
}
