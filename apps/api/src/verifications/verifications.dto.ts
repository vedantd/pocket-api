import {
  IsDateString,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
} from "class-validator";

export class SubmitVerificationDto {
  @IsIn(["COVERAGE", "BENEFITS"])
  kind!: "COVERAGE" | "BENEFITS";

  @IsIn(["NORMAL", "SAME_DAY"])
  priority!: "NORMAL" | "SAME_DAY";

  @IsOptional()
  @IsUUID("4")
  appointmentId?: string;

  @IsOptional()
  @IsUUID("4")
  patientId?: string;

  @IsOptional()
  @IsUUID("4")
  policyId?: string;

  @IsOptional()
  @IsUUID("4")
  locationId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  serviceDate?: string;

  @IsOptional()
  @IsIn(["PT", "OT", "ST"])
  serviceType?: "PT" | "OT" | "ST";
}
