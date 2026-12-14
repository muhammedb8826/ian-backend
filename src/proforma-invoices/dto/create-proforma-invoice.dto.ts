import { IsDateString, IsEnum, IsNotEmpty, IsOptional } from 'class-validator';
import { CreateProformaInvoiceItemDto } from './create-proforma-invoice-item.dto';
import { CreditTerm } from 'src/enums/credit-term.enum';

export class CreateProformaInvoiceDto {
  series?: string;
  customerId: string;
  status?: string;
  @IsNotEmpty({ message: 'Start date is required' })
  @IsDateString({ strict: true }, { message: 'Start date must be a valid date' })
  issueDate: Date | string;
  @IsNotEmpty({ message: 'End date is required' })
  @IsDateString({ strict: true }, { message: 'End date must be a valid date' })
  validUntil: Date | string;
  orderSource?: string;
  totalAmount: number;
  tax: number;
  grandTotal: number;
  totalQuantity: number;
  internalNote?: string;
  salesPartnersId?: string;
  salesPartner?: { id?: string };
  /** Credit / payment threshold applied when converting to an order. */
  @IsOptional()
  @IsEnum(CreditTerm)
  creditTerm?: CreditTerm;
  items: CreateProformaInvoiceItemDto[];
}
