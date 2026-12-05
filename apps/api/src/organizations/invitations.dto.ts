import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEmail, IsIn, IsString, Matches, MaxLength } from "class-validator";

export type InvitableRole = "administrator" | "staff" | "viewer";

export class CreateInvitationDto {
  @ApiProperty({ example: "staff@example.invalid" })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @IsEmail({ allow_utf8_local_part: false })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ enum: ["administrator", "staff", "viewer"] })
  @IsIn(["administrator", "staff", "viewer"])
  role!: InvitableRole;
}

export class AcceptInvitationDto {
  @ApiProperty({ writeOnly: true })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;
}
