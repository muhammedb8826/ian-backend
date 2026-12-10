import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AppRole } from '../entities/app-role.entity';
import { Permission } from '../entities/permission.entity';
import { RolePermission } from '../entities/role-permission.entity';
import { User } from '../entities/user.entity';
import { Role } from '../enums/role.enum';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { SetRolePermissionsDto } from './dto/set-role-permissions.dto';

@Injectable()
export class RbacService {
  constructor(
    @InjectRepository(AppRole)
    private readonly roleRepo: Repository<AppRole>,
    @InjectRepository(Permission)
    private readonly permissionRepo: Repository<Permission>,
    @InjectRepository(RolePermission)
    private readonly rolePermissionRepo: Repository<RolePermission>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  async listPermissions() {
    return this.permissionRepo.find({
      where: { isActive: true },
      order: { module: 'ASC', code: 'ASC' },
    });
  }

  async listRoles() {
    const roles = await this.roleRepo.find({
      order: { isSystem: 'DESC', name: 'ASC' },
      relations: ['rolePermissions', 'rolePermissions.permission'],
    });
    return roles.map((role) => this.serializeRole(role));
  }

  async getRole(id: string) {
    const role = await this.roleRepo.findOne({
      where: { id },
      relations: ['rolePermissions', 'rolePermissions.permission'],
    });
    if (!role) throw new NotFoundException('Role not found');
    return this.serializeRole(role);
  }

  async createRole(dto: CreateRoleDto) {
    const code = dto.code.trim().toUpperCase().replace(/\s+/g, '_');
    const exists = await this.roleRepo.findOne({ where: { code } });
    if (exists) throw new ConflictException(`Role code ${code} already exists`);

    const role = await this.roleRepo.save(
      this.roleRepo.create({
        code,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        isSystem: false,
        isActive: dto.isActive ?? true,
      }),
    );

    if (dto.permissionCodes?.length) {
      await this.setRolePermissions(role.id, {
        permissionCodes: dto.permissionCodes,
      });
    }

    return this.getRole(role.id);
  }

  async updateRole(id: string, dto: UpdateRoleDto) {
    const role = await this.roleRepo.findOne({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');

    if (dto.name !== undefined) role.name = dto.name.trim();
    if (dto.description !== undefined) {
      role.description = dto.description?.trim() || null;
    }
    if (dto.isActive !== undefined) {
      if (role.isSystem && dto.isActive === false && role.code === 'ADMIN') {
        throw new BadRequestException('ADMIN role cannot be deactivated');
      }
      role.isActive = dto.isActive;
    }

    await this.roleRepo.save(role);

    if (dto.permissionCodes) {
      await this.setRolePermissions(id, {
        permissionCodes: dto.permissionCodes,
      });
    }

    // Keep legacy user.roles enum in sync when renaming is not allowed;
    // code is immutable for system + custom after create.
    return this.getRole(id);
  }

  async deleteRole(id: string) {
    const role = await this.roleRepo.findOne({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.isSystem) {
      throw new BadRequestException('System roles cannot be deleted');
    }

    const inUse = await this.userRepo.count({ where: { roleId: id } });
    if (inUse > 0) {
      throw new BadRequestException(
        `Role is assigned to ${inUse} user(s). Reassign them first.`,
      );
    }

    await this.roleRepo.remove(role);
    return { message: 'Role deleted' };
  }

  async setRolePermissions(id: string, dto: SetRolePermissionsDto) {
    const role = await this.roleRepo.findOne({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');

    const uniqueCodes = [...new Set(dto.permissionCodes)];
    const permissions = uniqueCodes.length
      ? await this.permissionRepo.find({
          where: { code: In(uniqueCodes), isActive: true },
        })
      : [];

    if (permissions.length !== uniqueCodes.length) {
      const found = new Set(permissions.map((p) => p.code));
      const missing = uniqueCodes.filter((c) => !found.has(c));
      throw new BadRequestException(
        `Unknown permission codes: ${missing.join(', ')}`,
      );
    }

    await this.rolePermissionRepo.delete({ roleId: id });
    if (permissions.length) {
      await this.rolePermissionRepo.save(
        permissions.map((permission) =>
          this.rolePermissionRepo.create({
            roleId: id,
            permissionId: permission.id,
          }),
        ),
      );
    }

    return this.getRole(id);
  }

  async getPermissionCodesForUser(userId: string): Promise<string[]> {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      relations: [
        'role',
        'role.rolePermissions',
        'role.rolePermissions.permission',
      ],
    });
    if (!user) return [];

    if (user.role?.rolePermissions?.length) {
      return user.role.rolePermissions
        .map((rp) => rp.permission?.code)
        .filter((code): code is string => !!code);
    }

    // Fallback: resolve by legacy roles code
    if (user.roles) {
      const role = await this.roleRepo.findOne({
        where: { code: String(user.roles) },
        relations: ['rolePermissions', 'rolePermissions.permission'],
      });
      return (
        role?.rolePermissions
          ?.map((rp) => rp.permission?.code)
          .filter((code): code is string => !!code) || []
      );
    }

    return [];
  }

  async userHasPermission(
    userId: string,
    required: string[],
  ): Promise<boolean> {
    if (!required.length) return true;
    const codes = await this.getPermissionCodesForUser(userId);
    const set = new Set(codes);
    // Super-permission for admins that still hold roles.manage + users.manage historically
    if (set.has('roles.manage') && set.has('users.manage') && set.has('settings.manage')) {
      // Not a wildcard — explicit all-permission roles should have all codes seeded.
    }
    return required.some((code) => set.has(code));
  }

  async resolveRoleForUserAssignment(roleCodeOrId: string): Promise<AppRole> {
    const code = roleCodeOrId.trim().toUpperCase();
    let role = await this.roleRepo.findOne({ where: { id: roleCodeOrId } });
    if (!role) {
      role = await this.roleRepo.findOne({ where: { code } });
    }
    if (!role) {
      role = await this.roleRepo.findOne({ where: { code: roleCodeOrId } });
    }
    if (!role || !role.isActive) {
      throw new BadRequestException('Invalid or inactive role');
    }
    return role;
  }

  toLegacyEnum(code: string): Role {
    if (Object.values(Role).includes(code as Role)) {
      return code as Role;
    }
    // Custom roles map to USER in the legacy enum column
    return Role.USER;
  }

  private serializeRole(role: AppRole) {
    const permissions = (role.rolePermissions || [])
      .map((rp) => rp.permission)
      .filter(Boolean)
      .sort((a, b) => a.code.localeCompare(b.code));

    return {
      id: role.id,
      code: role.code,
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      isActive: role.isActive,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
      permissions: permissions.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        module: p.module,
        description: p.description,
      })),
      permissionCodes: permissions.map((p) => p.code),
    };
  }
}
