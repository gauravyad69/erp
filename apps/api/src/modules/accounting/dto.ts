import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export const ACCOUNT_TYPES = ["asset", "liability", "equity", "income", "expense"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export class CreateAccountDto {
  @ApiProperty({ example: "1100" })
  @IsString()
  @MaxLength(32)
  code!: string;

  @ApiProperty({ example: "Accounts Receivable" })
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: ACCOUNT_TYPES })
  @IsEnum(ACCOUNT_TYPES)
  type!: AccountType;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiProperty({ required: false, default: true })
  @IsOptional()
  @IsBoolean()
  isPostable?: boolean;
}

export class JournalLineDto {
  @ApiProperty()
  @IsString()
  accountId!: string;

  @ApiProperty({ required: false, description: "Integer minor units as string, e.g. \"1299\" for $12.99" })
  @IsOptional()
  @Matches(/^\d+$/, { message: "debitMinor must be a non-negative integer string" })
  debitMinor?: string;

  @ApiProperty({ required: false, description: "Integer minor units as string" })
  @IsOptional()
  @Matches(/^\d+$/, { message: "creditMinor must be a non-negative integer string" })
  creditMinor?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string;
}

export class CreateJournalDto {
  @ApiProperty({ example: "2026-12-14" })
  @IsDateString()
  postingDate!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  memo?: string;

  @ApiProperty({ default: "USD" })
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency!: string;

  @ApiProperty({ type: [JournalLineDto] })
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => JournalLineDto)
  lines!: JournalLineDto[];
}

export class CreateTaxCodeDto {
  @ApiProperty({ example: "VAT10" })
  @IsString()
  @MaxLength(32)
  code!: string;

  @ApiProperty({ example: "Standard VAT" })
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ example: "10", description: "Rate percent decimal string" })
  @IsString()
  @Matches(/^\d+(\.\d{1,4})?$/)
  ratePercent!: string;

  @ApiProperty({ required: false, description: "Sales tax GL account code (default resolved as 2100 Tax Payable)" })
  @IsOptional()
  @IsString()
  salesAccountCode?: string;
}

export class UpdateTaxCodeDto {
  @IsBoolean()
  isActive!: boolean;
}

export class ReverseJournalDto {
  @ApiProperty({ required: false, description: "Defaults to today; must fall in an open period" })
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}
