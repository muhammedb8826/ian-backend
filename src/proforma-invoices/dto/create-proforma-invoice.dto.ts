import { CreateProformaInvoiceItemDto } from './create-proforma-invoice-item.dto';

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
  items: CreateProformaInvoiceItemDto[];
}
