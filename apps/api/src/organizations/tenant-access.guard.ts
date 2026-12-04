import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { isUUID } from "class-validator";
import type { AuthRequest } from "../auth/session-http";
import { Database } from "../database/database";
import { hasPermission } from "./membership-policy";
import type { MembershipRole, Permission } from "./membership-policy";

const PERMISSION = Symbol("TENANT_PERMISSION");
export const RequirePermission = (permission: Permission) =>
  SetMetadata(PERMISSION, permission);

export interface TenantRequest extends AuthRequest {
  params: Record<string, string | undefined>;
  tenant?: { organizationId: string; role: MembershipRole };
}

@Injectable()
export class TenantAccessGuard implements CanActivate {
  constructor(
    @Inject(Database) private readonly db: Database,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<TenantRequest>();
    if (!request.actor) throw new UnauthorizedException();
    const organizationId = request.params.organizationId;
    if (!organizationId || !isUUID(organizationId, "4"))
      throw new BadRequestException();
    const permission = this.reflector.get<Permission>(
      PERMISSION,
      context.getHandler(),
    );
    if (!permission) throw new ForbiddenException();
    const membership = await this.db.query<{ role: MembershipRole }>(
      `SELECT role FROM app.organization_memberships
       WHERE organization_id = $1 AND user_id = $2`,
      [organizationId, request.actor.userId],
    );
    const role = membership.rows[0]?.role;
    if (!role || !hasPermission(role, permission))
      throw new ForbiddenException();
    request.tenant = { organizationId, role };
    return true;
  }
}
