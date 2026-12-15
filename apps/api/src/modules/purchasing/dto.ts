import { InvoiceLineDto } from "../sales/dto.js";
import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export class CreateBillDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  supplierId?: string;

  @ApiProperty({ required: false, example: "Acme Supplies Ltd" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  supplierName?: string;

  @ApiProperty({ default: "USD" })
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  postingDate?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiProperty({ required: false, description: "FX rate (base per 1 unit of currency) when currency != tenant base currency" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,8})?$/, { message: "fxRate must be a positive decimal string" })
  fxRate?: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines!: InvoiceLineDto[];
}
