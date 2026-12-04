import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, Length, Matches } from "class-validator";

export class CreateOrganizationDto {
  @ApiProperty({ example: "Synthetic Rehab Clinic", maxLength: 120 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() : value,
  )
  @IsString()
  @Length(1, 120)
  name!: string;

  @ApiProperty({ example: "1234567893" })
  @IsString()
  @Matches(/^\d{10}$/)
  npi!: string;
}
