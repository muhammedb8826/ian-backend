import { IsOptional } from 'class-validator';
import { CreateOrderItemComponentDto } from 'src/order-items/dto/create-order-item-component.dto';

export class CreateProformaInvoiceItemDto {
  itemId: string;
  serviceId?: string;
  nonStockServiceId?: string;
  isNonStockService?: boolean;
  width?: number;
  height?: number;

  @IsOptional()
  discount?: number;

  level?: number;
  totalAmount: number;
  uomId: string;
  quantity: number;
  unitPrice: number;
  description?: string;
  isDiscounted?: boolean;
  pricingId: string;
  baseUomId: string;
  unit?: number;

  @IsOptional()
  components?: CreateOrderItemComponentDto[];
}
