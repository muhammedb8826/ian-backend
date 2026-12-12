import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';
import { CreatePaymentTransactionDto } from 'src/payment-transactions/dto/create-payment-transaction.dto';
import { CreditTerm } from 'src/enums/credit-term.enum';

export class CreatePaymentTermDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsString()
  orderId?: string;

  @IsNumber()
  totalAmount: number;

  @IsNumber()
  remainingAmount: number;

  @IsOptional()
  @IsString()
  status?: string;

  /** @deprecated Use creditTerm */
  @IsOptional()
  @IsBoolean()
  forcePayment?: boolean;

  @IsOptional()
  @IsEnum(CreditTerm)
  creditTerm?: CreditTerm;

  @IsOptional()
  transactions?: CreatePaymentTransactionDto[];
}
