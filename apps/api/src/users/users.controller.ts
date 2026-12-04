import {
  Body,
  Controller,
  HttpCode,
  Inject,
  Post,
  UseGuards,
} from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiNoContentResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthRateLimit, AuthRateLimitGuard } from "../auth/rate-limit.guard";
import {
  CompleteRegistrationDto,
  StartRegistrationDto,
} from "./registration.dto";
import { UsersService } from "./users.service";

@ApiTags("auth")
@Controller({ path: "auth", version: "1" })
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Post("register")
  @HttpCode(202)
  @ApiAcceptedResponse({
    description:
      "Registration request accepted; no account status is disclosed.",
    schema: {
      type: "object",
      properties: { accepted: { type: "boolean", enum: [true] } },
      required: ["accepted"],
    },
  })
  @AuthRateLimit("register_ip")
  @UseGuards(AuthRateLimitGuard)
  start(@Body() input: StartRegistrationDto): Promise<{ accepted: true }> {
    return this.users.start(input.email);
  }

  @Post("register/complete")
  @HttpCode(204)
  @ApiNoContentResponse({ description: "Valid email challenge consumed." })
  @AuthRateLimit("register_complete_ip")
  @UseGuards(AuthRateLimitGuard)
  complete(@Body() input: CompleteRegistrationDto): Promise<void> {
    return this.users.complete(input.token, input.password);
  }
}
