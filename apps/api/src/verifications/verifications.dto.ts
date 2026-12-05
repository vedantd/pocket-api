import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  Length,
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
  parentId?: string;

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

export class ListVerificationsDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;

  @IsOptional()
  @IsIn(["QUEUED", "PROCESSING", "COMPLETED", "FAILED", "NEEDS_REVIEW"])
  executionState?: string;

  @IsOptional()
  @IsIn(["ACTIVE", "INACTIVE", "UNKNOWN"])
  coverageState?: string;

  @IsOptional()
  @IsIn(["COVERAGE", "BENEFITS"])
  kind?: string;

  @IsOptional()
  @IsIn(["NORMAL", "SAME_DAY"])
  priority?: string;

  @IsOptional()
  @IsUUID("4")
  locationId?: string;

  @IsOptional()
  @IsUUID("4")
  patientId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  through?: string;
}

// Sensitive search terms belong in the body, not the query string.
export class SearchVerificationsDto extends ListVerificationsDto {
  @IsIn(["PATIENT_NAME", "MEMBER_ID", "CHECK_ID"])
  searchBy!: "PATIENT_NAME" | "MEMBER_ID" | "CHECK_ID";

  @IsString()
  @Length(2, 100)
  query!: string;
}
