import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from "class-validator";

export class CreatePatientDto {
  @ApiProperty({ example: "Synthetic", maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  firstName!: string;

  @ApiProperty({ example: "Patient", maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @Length(1, 100)
  lastName!: string;

  @ApiProperty({ example: "1990-02-28" })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dateOfBirth!: string;
}

export class CorrectPatientDto extends CreatePatientDto {
  @IsInt()
  @Min(1)
  @Max(2147483646)
  revision!: number;
}

export class ListPatientsDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;
}

export class SearchPatientsDto extends ListPatientsDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @Length(2, 100)
  query!: string;
}
