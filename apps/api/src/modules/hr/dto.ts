import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from "class-validator";

export class CreateEmployeeDto {
  @ApiProperty({ example: "EMP-001" })
  @IsString()
  @MaxLength(64)
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  jobTitle?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsDateString()
  hireDate?: string;

  @ApiProperty({ required: false, description: "Linked login user id (enables self-service reads)" })
  @IsOptional()
  @IsString()
  userId?: string;
}

export class UpdateEmployeeDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  jobTitle?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEnum(["active", "terminated"])
  status?: "active" | "terminated";

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  userId?: string;
}

export class PayrollLineDto {
  @ApiProperty()
  @IsString()
  employeeId!: string;

  @ApiProperty({ description: "Gross pay, integer minor units (string)" })
  @IsString()
  @Matches(/^\d+$/, { message: "grossMinor must be a non-negative integer string" })
  grossMinor!: string;

  @ApiProperty({ required: false, description: "Deductions, integer minor units (string)" })
  @IsOptional()
  @IsString()
  @Matches(/^\d+$/, { message: "deductionsMinor must be a non-negative integer string" })
  deductionsMinor?: string;
}

export class PostPayrollRunDto {
  @IsOptional()
  @IsDateString()
  postingDate?: string;
}

export class CreatePayrollRunDto {
  @ApiProperty({ example: "2026-12" })
  @IsString()
  @MaxLength(32)
  periodCode!: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  memo?: string;

  @ApiProperty({ type: [PayrollLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => PayrollLineDto)
  lines!: PayrollLineDto[];
}
