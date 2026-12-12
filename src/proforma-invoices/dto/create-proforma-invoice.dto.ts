import { IsEnum, IsOptional } from 'class-validator';
import { CreateProformaInvoiceItemDto } from './create-proforma-invoice-item.dto';
import { CreditTerm } from 'src/enums/credit-term.enum';

export class CreateProformaInvoiceDto {
  series: string;
  customerId: string;
  status?: string;
  issueDate?: Date | string;
  validUntil?: Date | string;
  deliveryDate?: Date | string;
  orderSource?: string;
  totalAmount: number;
  tax: number;
  grandTotal: number;
  totalQuantity: number;
  internalNote?: string;
  fileNames?: string[];
  salesPartnersId?: string;
  salesPartner?: { id?: string };
  /** Credit / payment threshold applied when converting to an order. */
  @IsOptional()
  @IsEnum(CreditTerm)
  creditTerm?: CreditTerm;
  items: CreateProformaInvoiceItemDto[];
}
