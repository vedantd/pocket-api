import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsOptional, IsUUID } from "class-validator";
import type { MembershipRole } from "./membership-policy";

export class UpdateMembershipDto {
  @ApiProperty({ enum: ["owner", "administrator", "staff", "viewer"] })
  @IsIn(["owner", "administrator", "staff", "viewer"])
  role!: MembershipRole;
}

export class ListMembersDto {
  @IsOptional()
  @IsUUID("4")
  after?: string;
}
