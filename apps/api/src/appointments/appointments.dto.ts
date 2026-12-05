import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
} from "class-validator";

export class CreateAppointmentDto {
  @IsUUID("4")
  patientId!: string;

  @IsUUID("4")
  policyId!: string;

  @Matches(
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/,
  )
  @IsDateString({ strict: true })
  scheduledAt!: string;

  @IsString()
  @Length(1, 80)
  @Matches(/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/)
  timeZone!: string;

  @IsIn(["PT", "OT", "ST"])
  serviceType!: "PT" | "OT" | "ST";
}

export class ListAppointmentsDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;
}
