import { Body, Controller, Inject, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { RegisterDto } from "./register.dto";
import { UsersService } from "./users.service";
import type { RegisteredUser } from "./users.service";

@ApiTags("auth")
@Controller({ path: "auth", version: "1" })
export class UsersController {
  constructor(@Inject(UsersService) private readonly users: UsersService) {}

  @Post("register")
  register(@Body() input: RegisterDto): Promise<RegisteredUser> {
    return this.users.register(input);
  }
}
