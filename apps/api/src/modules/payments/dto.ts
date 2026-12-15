import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export const DIRECTIONS = ["receipt", "payment"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export class AllocationDto {
  @ApiProperty({ required: false, description: "Invoice id (receipts)" })
  @IsOptional()
  @IsString()
  invoiceId?: string;

  @ApiProperty({ required: false, description: "Purchase bill id (payments)" })
  @IsOptional()
  @IsString()
  billId?: string;

  @ApiProperty({
    required: false,
    description:
      "Allocated amount in integer minor units (string). Omit to allocate the document's remaining balance (capped at the unallocated payment remainder).",
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: "amountMinor must be a positive integer string" })
  amountMinor?: string;

  @ApiProperty({ required: false, description: "Decimal form, e.g. \"100.00\"" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  amount?: string;
}

export class CreatePaymentDto {
  @ApiProperty({ enum: DIRECTIONS, description: "receipt = customer pays us; payment = we pay supplier" })
  @IsEnum(DIRECTIONS)
  direction!: Direction;

  @ApiProperty({ example: "100.00", description: "Total payment amount as decimal string" })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, { message: "amount must be a positive decimal string" })
  amount!: string;

  @ApiProperty({ required: false, description: "Integer minor units alternative to amount" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  amountMinor?: string;

  @ApiProperty({ required: false, default: "USD" })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency?: string;

  @ApiProperty({ required: false, description: "FX rate (base per 1 unit of currency) when currency != tenant base currency" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,8})?$/, { message: "fxRate must be a positive decimal string" })
  fxRate?: string;

  @ApiProperty({ required: false, default: "1010", description: "Cash/bank account code the money moves through" })
  @IsOptional()
  @IsString()
  accountCode?: string;

  @ApiProperty({ required: false, description: "Defaults to today; must fall in an open period" })
  @IsOptional()
  @IsDateString()
  paymentDate?: string;

  @ApiProperty({ required: false, default: "bank_transfer" })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  method?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  reference?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  memo?: string;

  @ApiProperty({ type: [AllocationDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => AllocationDto)
  allocations!: AllocationDto[];
}

export class VoidPaymentDto {
  @ApiProperty({ required: false, description: "Reversal posting date; defaults to today" })
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}
