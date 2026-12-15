import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

export class CapitalizeDto {
  @ApiProperty({ description: "Credit GL account code (e.g. 2000 AP or 1010 Cash)" })
  @IsString()
  creditAccountCode!: string;

  @ApiProperty({ required: false, description: "Defaults to today" })
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}

export class CreateAssetDto {
  @ApiProperty({ example: "AST-1" })
  @IsString()
  @MaxLength(64)
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ example: "1200000", description: "Cost in integer minor units (string) = $12,000.00" })
  @IsString()
  @Matches(/^\d+$/)
  costMinor!: string;

  @ApiProperty({ required: false, description: "Salvage value minor units (string)" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/)
  salvageMinor?: string;

  @ApiProperty({ example: 60, description: "Useful life in months" })
  @IsInt()
  @Min(1)
  usefulLifeMonths!: number;

  @ApiProperty({ example: "2026-01-15" })
  @IsDateString()
  acquisitionDate!: string;

  @ApiProperty({ required: false, default: "1500" })
  @IsOptional()
  @IsString()
  assetAccountCode?: string;

  @ApiProperty({ required: false, default: "1510" })
  @IsOptional()
  @IsString()
  accumulatedAccountCode?: string;

  @ApiProperty({ required: false, default: "5100", description: "Depreciation expense account code" })
  @IsOptional()
  @IsString()
  depreciationAccountCode?: string;

  @ApiProperty({ required: false, description: "When set, post capitalization journal Dr asset / Cr credit account" })
  @IsOptional()
  @ValidateNested()
  @Type(() => CapitalizeDto)
  capitalize?: CapitalizeDto;
}

export class DepreciateDto {
  @ApiProperty({ description: "Depreciate through this date (inclusive month logic)" })
  @IsDateString()
  postingDate!: string;
}
