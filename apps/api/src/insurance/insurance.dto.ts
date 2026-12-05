import { Transform } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim() : value;

export class CreateInsurancePolicyDto {
  @Transform(trimmed)
  @IsString()
  @Length(1, 80)
  payerId!: string;

  @Transform(trimmed)
  @IsString()
  @Length(1, 160)
  payerName!: string;

  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  memberId!: string;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  groupNumber?: string;

  @IsIn(["self", "spouse", "child", "other"])
  relationship!: "self" | "spouse" | "child" | "other";

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  subscriberFirstName?: string;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @Length(1, 100)
  subscriberLastName?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  subscriberDateOfBirth?: string;

  @IsInt()
  @Min(1)
  @Max(3)
  priority!: number;
}

export class ListPolicyHistoryDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;
}
