import { IsOptional } from 'class-validator';
import { CreateOrderItemComponentDto } from 'src/order-items/dto/create-order-item-component.dto';

export class CreateProformaInvoiceItemDto {
  @IsOptional()
  id?: string;

  @IsOptional()
  costOverride?: number | null;

  @IsOptional()
  costBreakdown?: {name:string;amount:number;quantity?:number;unitCost?:number}[] | null;

  @IsOptional()
  mergeStandardCost?: boolean;

  @IsOptional()
  quoteMargin?: number | null;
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
  /** Quoted unit price (override allowed while proforma is unlocked). */
  unitPrice: number;
  /** Catalog/list unit price snapshot. If omitted, resolved from pricing. */
  @IsOptional()
  listUnitPrice?: number;
  @IsOptional()
  isPriceOverridden?: boolean;
  description?: string;
  isDiscounted?: boolean;
  pricingId: string;
  baseUomId: string;
  unit?: number;

  @IsOptional()
  components?: CreateOrderItemComponentDto[];
}
