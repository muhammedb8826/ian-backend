import { ConflictException } from '@nestjs/common';
import { CreateSaleItemDto } from './dto/create-sale-item.dto';
export function requestFields(line: CreateSaleItemDto, saleId: string) {
  if (line.status && line.status !== 'Requested')
    throw new ConflictException('New or edited requests must be pending');
  const unit = Number(line.unit),
    quantity = Number(line.quantity);
  if (
    !Number.isFinite(unit) ||
    unit <= 0 ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  )
    throw new ConflictException('Request quantities must be positive');
  return {
    saleId,
    itemId: line.itemId,
    uomId: line.uomId,
    baseUomId: line.baseUomId,
    description: line.description,
    quantity,
    unit,
    status: 'Requested',
  };
}
