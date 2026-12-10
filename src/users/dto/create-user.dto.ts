import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class CreateUserDto {
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsNotEmpty()
  @IsString()
  password: string;

  @IsNotEmpty()
  @IsString()
  confirm_password: string;

  @IsNotEmpty()
  @IsString()
  first_name: string;

  @IsNotEmpty()
  @IsString()
  middle_name: string;

  @IsString()
  last_name: string;

  @IsNotEmpty()
  gender: string;

  @IsNotEmpty()
  phone: string;

  @IsOptional()
  address: string;

  /** Preferred: rbac role id */
  @IsOptional()
  @IsString()
  roleId?: string;

  /** Legacy: role code e.g. RECEPTION — still accepted */
  @ValidateIf((o) => !o.roleId)
  @IsString()
  @IsNotEmpty()
  roles?: string;

  @IsOptional()
  @IsString()
  profile: string;

  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsOptional()
  @IsBoolean()
  is_active: boolean;
}
