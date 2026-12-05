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

export class ScheduleDto {
  @Matches(
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/,
  )
  @IsDateString({ strict: true })
  scheduledAt!: string;

  @IsString()
  @Length(1, 80)
  @Matches(/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/)
  timeZone!: string;
}

export class CreateAppointmentDto extends ScheduleDto {
  @IsUUID("4")
  patientId!: string;

  @IsUUID("4")
  policyId!: string;

  @IsIn(["PT", "OT", "ST"])
  serviceType!: "PT" | "OT" | "ST";
}

export class RescheduleAppointmentDto extends ScheduleDto {
  @IsUUID("4")
  policyId!: string;

  @IsInt()
  @Min(1)
  @Max(2147483646)
  revision!: number;
}

export class CancelAppointmentDto {
  @IsInt()
  @Min(1)
  @Max(2147483646)
  revision!: number;
}

export class ListAppointmentsDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  serviceDate?: string;
}
