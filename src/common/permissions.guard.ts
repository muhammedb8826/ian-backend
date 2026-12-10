import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator';
import { RbacService } from '../rbac/rbac.service';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rbacService: RbacService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const required = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );

    // No permission metadata → allow any authenticated user
    if (!required || required.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;
    if (!user?.id) {
      throw new ForbiddenException('Authentication required');
    }
    if (user.is_active === false) {
      throw new ForbiddenException('Account is inactive');
    }

    const allowed = await this.rbacService.userHasPermission(user.id, required);
    if (!allowed) {
      throw new ForbiddenException(
        `Missing permission (need one of: ${required.join(', ')})`,
      );
    }

    // Attach for downstream handlers / logging
    if (!request.permissionCodes) {
      request.permissionCodes =
        await this.rbacService.getPermissionCodesForUser(user.id);
    }

    return true;
  }
}
