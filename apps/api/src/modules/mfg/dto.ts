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

export class BomLineDto {
  @ApiProperty()
  @IsString()
  componentItemId!: string;

  @ApiProperty({ example: "4" })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  quantity!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  warehouseId?: string;
}

export class CreateBomDto {
  @ApiProperty({ example: "BOM-WIDGET" })
  @IsString()
  @MaxLength(64)
  code!: string;

  @ApiProperty()
  @IsString()
  finishedItemId!: string;

  @ApiProperty({ example: "2", description: "Finished units produced per BOM run" })
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  outputQuantity!: string;

  @ApiProperty({ type: [BomLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => BomLineDto)
  lines!: BomLineDto[];
}

export class CreateWorkOrderDto {
  @ApiProperty()
  @IsString()
  bomId!: string;

  @ApiProperty()
  @IsString()
  warehouseId!: string;

  @ApiProperty({ required: false, description: "Defaults to BOM output quantity" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  outputQuantity?: string;
}

export class CompleteLineDto {
  @IsString()
  itemId!: string;

  @IsString()
  warehouseId!: string;

  @IsString()
  @Matches(/^\d+(\.\d+)?$/)
  quantity!: string;
}

export class CompleteWorkOrderDto {
  @ApiProperty({ required: false, description: "Defaults to today" })
  @IsOptional()
  @IsDateString()
  postingDate?: string;

  @ApiProperty({ required: false, type: [CompleteLineDto], description: "Actual component consumption; defaults to BOM scaled to output quantity" })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CompleteLineDto)
  lines?: CompleteLineDto[];
}
