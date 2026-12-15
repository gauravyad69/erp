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
