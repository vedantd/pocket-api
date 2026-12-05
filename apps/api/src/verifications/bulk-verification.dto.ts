import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsObject,
  IsUUID,
  ValidateNested,
} from "class-validator";
import { SubmitVerificationDto } from "./verifications.dto";

export const MAX_BULK_VERIFICATIONS = 20;

export class BulkVerificationItemDto {
  @IsUUID("4")
  idempotencyKey!: string;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => SubmitVerificationDto)
  input!: SubmitVerificationDto;
}

export class BulkVerificationDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_VERIFICATIONS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BulkVerificationItemDto)
  items!: BulkVerificationItemDto[];
}
