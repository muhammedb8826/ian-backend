import { ConflictException } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { Item } from './entities/item.entity';
import { roundUnits } from './stock-units';

type Input = {
  itemId: string;
  uomId: string;
  quantity: unknown;
  status?: string;
};
export async function convertStock(
  manager: EntityManager,
  input: Input,
  dimensions?: { width?: unknown; height?: unknown },
  purpose?: 'purchase',
) {
  if (!input.itemId || !input.uomId)
    throw new ConflictException('Select an item and unit');
  const item = await manager.findOne(Item, {
    where: { id: input.itemId },
    relations: { unitCategory: { uoms: true } },
  });
  if (purpose === 'purchase' && item?.can_be_purchased !== true)
    throw new ConflictException((item?.name ?? 'This item') + ' cannot be purchased');
  const category = item?.unitCategory;
  const selected = category?.uoms.find((u) => u.id === input.uomId);
  const bases = category?.uoms.filter((u) => u.baseUnit);
  if (
    !selected ||
    bases?.length !== 1 ||
    bases[0].conversionRate !== 1 ||
    !(selected.conversionRate > 0)
  )
    throw new ConflictException(
      'Check item unit, conversion rate and base unit',
    );
  const quantity = roundUnits(Number(input.quantity));
  let factor = selected.conversionRate;
  if (
    category.constant &&
    !dimensions &&
    !/^(m\u00b2|m2|sqm)$/i.test(selected.abbreviation.trim())
  )
    factor *= category.constantValue;
  if (
    category.constant &&
    dimensions &&
    (Number(dimensions.width) || Number(dimensions.height))
  ) {
    const w = Number(dimensions.width),
      h = Number(dimensions.height);
    if (!(w > 0 && h > 0))
      throw new ConflictException('Enter positive width and height');
    factor = w * factor * h * factor;
  }
  const unit = roundUnits(quantity * factor);
  if (
    !(
      quantity > 0 &&
      unit > 0 &&
      Number.isSafeInteger(Math.round(unit * 1e6)) &&
      Number.isSafeInteger(Math.round(quantity * 1e6))
    )
  )
    throw new ConflictException('Invalid quantity or roll width');
  return { unit, quantity, baseUomId: bases[0].id };
}
export async function purchaseFields(manager: EntityManager, input: Input) {
  if (input.status && input.status !== 'Purchased')
    throw new ConflictException(
      'Receive or cancel the purchase line separately',
    );
  return { ...(await convertStock(manager, input, undefined, 'purchase')), status: 'Purchased' };
}
