import { IsDateString, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateFixedCostDto {
  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsDateString()
  expenseDate: string;

  @IsString()
  description: string;

  @IsOptional()
  @IsString()
  note?: string;
}
