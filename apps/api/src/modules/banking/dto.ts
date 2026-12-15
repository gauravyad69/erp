import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsString, Matches, MaxLength } from "class-validator";

export class CreateBankAccountDto {
  @ApiProperty({ example: "BANK-1" })
  @IsString()
  @MaxLength(64)
  code!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ required: false, default: "1010", description: "GL cash/bank account code this bank account reconciles" })
  @IsOptional()
  @IsString()
  glAccountCode?: string;

  @ApiProperty({ required: false, default: "USD" })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{3}$/)
  currency?: string;

  @ApiProperty({ required: false, description: "Opening balance, signed decimal string" })
  @IsOptional()
  @IsString()
  @Matches(/^-?\d+(\.\d+)?$/)
  openingBalance?: string;
}

export class ImportStatementDto {
  @ApiProperty({ description: "CSV with header: date,description,amount,reference (amount signed decimal)" })
  @IsString()
  csv!: string;
}

export class MatchStatementLineDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  paymentId?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  journalId?: string;
}
