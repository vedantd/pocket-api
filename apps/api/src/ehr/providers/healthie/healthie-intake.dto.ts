import { Equals, IsInt, IsUUID, Matches, Max, Min } from "class-validator";

export class IntakeWindowDto {
  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/)
  start!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/)
  end!: string;
}

export class IntakePrepareDto {
  @IsUUID("4")
  appointmentId!: string;
}

export class IntakeBookDto extends IntakePrepareDto {
  @IsInt()
  @Min(1)
  @Max(2147483647)
  revision!: number;

  @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/)
  startsAt!: string;

  @IsInt()
  @Min(1)
  @Max(180)
  durationMinutes!: number;

  @IsUUID("4")
  verificationId!: string;

  @Equals(true)
  confirmedByStaff!: true;
}

export class IntakeSummaryDto {
  @IsUUID("4")
  verificationId!: string;
}
