import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { ReadinessProbe } from "../database/readiness-probe";

@ApiTags("health")
@Controller({ path: "health", version: "1" })
export class HealthController {
  constructor(@Inject(ReadinessProbe) private readonly probe: ReadinessProbe) {}

  @Get("live")
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    if (!(await this.probe.ready())) throw new ServiceUnavailableException();
    return { status: "ok" };
  }
}
