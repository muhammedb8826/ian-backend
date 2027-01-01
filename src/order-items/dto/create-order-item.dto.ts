import { IsOptional } from "class-validator";
import { CreateOrderItemComponentDto } from "./create-order-item-component.dto";

export class CreateOrderItemDto {
  @IsOptional()
  costOverride?: number | null;

  @IsOptional()
  costBreakdown?: {name:string;amount:number;quantity?:number;unitCost?:number}[] | null;

  @IsOptional()
  mergeStandardCost?: boolean;

  @IsOptional()
  quoteMarkup?: number | null;
    id: string;
    orderId: string;
    itemId: string;
    serviceId?: string;
    nonStockServiceId?: string;
    isNonStockService?: boolean;
    width?: number;
    height?: number;
    pricingId: string;
    unit: number;
    baseUomId: string;

    @IsOptional()
    discount?: number;

    
    level: number;
    totalAmount: number;
    adminApproval: boolean;
    uomId: string;
    quantity: number;
    unitPrice: number;
    description?: string;
    isDiscounted: boolean;
    status: string;

    /**
     * When set (e.g. converting a locked proforma), use this as revenue
     * instead of recalculating from the live price list.
     */
    @IsOptional()
    sales?: number;

    orderItemNotes: string[];

    @IsOptional()
    components?: CreateOrderItemComponentDto[];
}
