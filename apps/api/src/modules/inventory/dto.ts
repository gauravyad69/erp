import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

export class CreateItemDto {
  @ApiProperty({ example: "WIDGET-1" })
  @IsString()
  @MaxLength(64)
  sku!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ required: false, default: "EA" })
  @IsOptional()
  @IsString()
  uom?: string;

  @ApiProperty({ required: false, description: "Opening weighted-average cost, integer minor units (string)" })
  @IsOptional()
  @Matches(/^\d+$/)
  avgCostMinor?: string;
}

export class CreateWarehouseDto {
  @ApiProperty({ example: "MAIN" })
  @IsString()
  @MaxLength(32)
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  name!: string;
}

import { ArrayMinSize, IsArray, IsEnum, ValidateNested } from "class-validator";
import { Type } from "class-transformer";

export class DeliveryLineDto {
  @ApiProperty()
  @IsString()
  itemId!: string;

  @ApiProperty()
  @IsString()
  warehouseId!: string;

  @ApiProperty({ example: "5", description: "Positive quantity magnitude" })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/, { message: "quantity must be a positive decimal string" })
  quantity!: string;

  @ApiProperty({ required: false, description: "Inbound unit cost, integer minor units (string); required for inbound standalone deliveries" })
  @IsOptional()
  @Matches(/^\d+$/)
  unitCostMinor?: string;
}

export class CreateDeliveryDto {
  @ApiProperty({ enum: ["inbound", "outbound"] })
  @IsEnum(["inbound", "outbound"])
  type!: "inbound" | "outbound";

  @ApiProperty({ required: false, default: "USD" })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ type: [DeliveryLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DeliveryLineDto)
  lines!: DeliveryLineDto[];
}

export class CreateStockMoveDto {
  @ApiProperty()
  @IsString()
  itemId!: string;

  @ApiProperty()
  @IsString()
  warehouseId!: string;

  @ApiProperty({ example: "10.0000", description: "Signed decimal string; negative = stock out" })
  @IsString()
  @Matches(/^-?\d+(\.\d+)?$/, { message: "quantity must be a signed decimal string" })
  quantity!: string;

  @ApiProperty({ required: false, description: "Integer minor units as string" })
  @IsOptional()
  @Matches(/^\d+$/)
  unitCostMinor?: string;

  @ApiProperty({ required: false, default: "USD" })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  referenceType?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  referenceId?: string;
}
