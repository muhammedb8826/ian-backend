import { IsDateString, IsEnum, IsNotEmpty, IsOptional } from 'class-validator';
import { CreateProformaInvoiceItemDto } from './create-proforma-invoice-item.dto';
import { CreditTerm } from 'src/enums/credit-term.enum';

export class CreateProformaInvoiceDto {
  series: string;
  customerId: string;
  status?: string;
  @IsNotEmpty({ message: 'Issue date is required' })
  @IsDateString({}, { message: 'Issue date must be a valid date' })
  issueDate: Date | string;
  @IsOptional()
  @IsDateString({}, { message: 'Valid until must be a valid date' })
  validUntil?: Date | string;
  @IsNotEmpty({ message: 'Delivery date is required' })
  @IsDateString({}, { message: 'Delivery date must be a valid date' })
  deliveryDate: Date | string;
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
