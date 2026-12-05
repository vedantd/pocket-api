import { IsString, Length } from "class-validator";

export class GoogleLinkDto {
  @IsString()
  @Length(12, 128)
  password!: string;
}
