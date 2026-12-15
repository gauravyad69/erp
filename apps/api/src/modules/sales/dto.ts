import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export class InvoiceLineDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: "2", description: "Decimal quantity string, may be fractional" })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, { message: "quantity must be a non-negative decimal string" })
  quantity!: string;

  @ApiProperty({ example: "1299", description: "Unit price in integer minor units (string) = $12.99" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: "unitPriceMinor must be a non-negative integer string" })
  unitPriceMinor?: string;

  /** Convenience decimal form ("12.99"); converted server-side when unitPriceMinor absent. */
  @ApiProperty({ required: false, example: "12.99" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  unitPrice?: string;

  @ApiProperty({ example: "4000", description: "Revenue account code" })
  @IsString()
  accountCode!: string;

  @ApiProperty({ required: false, description: "Inventory item id; when set, issuing stocks out and posts COGS" })
  @IsOptional()
  @IsString()
  itemId?: string;

  @ApiProperty({ required: false, description: "Warehouse id to stock out from (required with itemId)" })
  @IsOptional()
  @IsString()
  warehouseId?: string;

  @ApiProperty({ required: false, example: "10", description: "Tax rate percent for this line (sales invoices)" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d{1,4})?$/, { message: "taxRatePercent must be a decimal string" })
  taxRatePercent?: string;

  @ApiProperty({ required: false, description: "Tax code id; when set, rate and tax GL account come from the tax code (wins over taxRatePercent)" })
  @IsOptional()
  @IsString()
  taxCodeId?: string;
}

export class CreateInvoiceDto {
  @ApiProperty({ required: false, description: "Existing customer id; wins over customerName" })
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiProperty({ required: false, example: "Walk-in Customer" })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @ApiProperty({ default: "USD" })
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency!: string;

  @ApiProperty({ required: false, description: "Defaults to today" })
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

  @ApiProperty({ required: false, default: false, description: "Create as draft instead of issuing" })
  @IsOptional()
  @IsBoolean()
  draft?: boolean;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines!: InvoiceLineDto[];
}

export class ConvertOrderDto {
  @IsOptional()
  @IsDateString()
  postingDate?: string;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsBoolean()
  draft?: boolean;
}

export class OrderDeliveryLineDto {
  @IsString()
  orderLineId!: string;

  @IsString()
  warehouseId!: string;

  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  quantity!: string;
}

export class DeliverOrderDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => OrderDeliveryLineDto)
  lines!: OrderDeliveryLineDto[];
}

export class CreateSalesOrderDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  customerId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @ApiProperty({ default: "USD" })
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency!: string;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines!: InvoiceLineDto[];
}
