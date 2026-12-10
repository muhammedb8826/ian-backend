import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import { CustomerType } from '../../enums/customer-type.enum';

export class CreateCustomerDto {
  @IsOptional()
  @IsEnum(CustomerType)
  customerType?: CustomerType;

  @IsNotEmpty()
  @IsString()
  fullName: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsNotEmpty()
  @IsString()
  phone: string;

  @ValidateIf(
    (dto: CreateCustomerDto) =>
      (dto.customerType ?? CustomerType.WALK_IN) === CustomerType.COMPANY,
  )
  @IsNotEmpty({ message: 'Company name is required for company customers' })
  @IsString()
  company?: string;

  @IsOptional()
  @IsString()
  tin?: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  description?: string;
}
