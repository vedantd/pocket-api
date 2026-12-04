import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Database } from "../database/database";

@ApiTags("health")
@Controller({ path: "health", version: "1" })
export class HealthController {
  constructor(@Inject(Database) private readonly database: Database) {}

  @Get("live")
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    try {
      await this.database.query("SELECT 1");
      return { status: "ok" };
    } catch {
      throw new ServiceUnavailableException();
    }
  }
}
