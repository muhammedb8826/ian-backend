import type { OrderItems } from '../entities/order-item.entity';

function numeric(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function lineSales(orderItem: OrderItems): number {
  const totalAmount = numeric(orderItem.totalAmount);

  if (totalAmount !== 0) {
    return totalAmount;
  }

  const unitPrice = numeric(orderItem.unitPrice);

  if (unitPrice !== 0) {
    return unitPrice;
  }

  return numeric(orderItem.sales);
}

export function lineCost(orderItem: OrderItems): number {
  const storedCost = numeric(orderItem.totalCost);

  if (orderItem.costCaptured) return storedCost;
  const componentsCost = (orderItem.components ?? []).reduce(
    (sum, component) => sum + numeric(component.totalCost),
    0,
  );

  if ((orderItem.components?.length ?? 0) > 0) {
    return componentsCost;
  }

  const pricing = orderItem.pricing;
  const unit = numeric(orderItem.unit);

  if (pricing && unit > 0) {
    const costPrice = numeric(pricing.costPrice);
    const pricingWidth = numeric(pricing.width);
    const pricingHeight = numeric(pricing.height);
    const hasSizing = pricingWidth > 0 && pricingHeight > 0;

    // Older constant-size lines stored unit * price without the area divisor.
    // Keep other historical costs intact when the price catalog changes.
    const rawCost = unit * costPrice;
    const legacy =
      Math.abs(storedCost - rawCost) <=
      Math.max(0.00001, Math.abs(rawCost) * 1e-7);
    if (
      storedCost > 0 &&
      !(legacy && hasSizing && orderItem.item?.unitCategory?.constant !== false)
    )
      return storedCost;
    if (hasSizing && orderItem.item?.unitCategory?.constant !== false) {
      return (unit * costPrice) / (pricingWidth * pricingHeight);
    }

    return unit * costPrice;
  }

  return storedCost;
}

export function recognizedCommission(
  commissions: import('../entities/commission.entity').Commission[],
): number {
  return commissions.reduce((sum, commission) => {
    const declaredAmount = numeric(commission.totalAmount);
    const paidAmount = numeric(commission.paidAmount);
    const transactionAmount = (commission.transactions ?? []).reduce(
      (transactionSum, transaction) =>
        transactionSum + numeric(transaction.amount),
      0,
    );

    if (declaredAmount > 0) {
      return sum + declaredAmount;
    }

    if (transactionAmount > 0) {
      return sum + transactionAmount;
    }

    return sum + paidAmount;
  }, 0);
}

export function orderNetSales(
  order: Pick<
    import('../entities/order.entity').Order,
    'totalAmount' | 'grandTotal' | 'tax'
  >,
  fallbackSales: number,
): number {
  const totalAmount = numeric(order.totalAmount);

  if (totalAmount > 0) {
    return totalAmount;
  }

  const grandTotal = numeric(order.grandTotal);
  const tax = numeric(order.tax);

  if (grandTotal > 0 && tax >= 0) {
    const netSales = grandTotal - tax;

    if (netSales > 0) {
      return netSales;
    }
  }

  return fallbackSales;
}

export function allocatedSale(
  order: import('../entities/order.entity').Order,
  line: OrderItems,
) {
  const subtotal = order.orderItems.reduce(
    (sum, item) => sum + lineSales(item),
    0,
  );
  const total = orderNetSales(order, subtotal);
  const share =
    subtotal > 0 ? lineSales(line) / subtotal : 1 / order.orderItems.length;
  return {
    sales: total * share,
    commissionAmount: recognizedCommission(order.commission ?? []) * share,
  };
}
