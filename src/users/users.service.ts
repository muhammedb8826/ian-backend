import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { User } from 'src/entities/user.entity';
import { Role } from 'src/enums/role.enum';
import * as bcrypt from 'bcrypt';
import { sanitizeUser, sanitizeUsers } from 'src/common/sanitize-user';
import { RbacService } from 'src/rbac/rbac.service';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private rbacService: RbacService,
  ) {}

  private async resolveRoleAssignment(dto: {
    roleId?: string;
    roles?: string;
  }) {
    const key = dto.roleId || dto.roles;
    if (!key) {
      throw new ForbiddenException('roleId or roles is required');
    }
    const role = await this.rbacService.resolveRoleForUserAssignment(key);
    return {
      roleId: role.id,
      roles: this.rbacService.toLegacyEnum(role.code),
      role,
    };
  }

  async create(createUserDto: CreateUserDto) {
    if (createUserDto.password !== createUserDto.confirm_password) {
      throw new ForbiddenException('Passwords do not match');
    }

    await this.checkForExistingUser(createUserDto.email, createUserDto.phone);

    const hashedPassword = await this.hashPassword(createUserDto.password);
    const isActive = Boolean(createUserDto.is_active);
    const assignment = await this.resolveRoleAssignment(createUserDto);

    const user = this.userRepository.create({
      email: createUserDto.email,
      password: hashedPassword,
      confirm_password: hashedPassword,
      is_active: isActive,
      profile: createUserDto.profile
        ? `/uploads/profile/${createUserDto.profile}`
        : null,
      first_name: createUserDto.first_name,
      last_name: createUserDto.last_name,
      middle_name: createUserDto.middle_name,
      gender: createUserDto.gender,
      phone: createUserDto.phone,
      address: createUserDto.address,
      roles: assignment.roles,
      roleId: assignment.roleId,
    });

    const saved = await this.userRepository.save(user);
    return sanitizeUser(saved);
  }

  async findAll(skip: number, take: number, search?: string) {
    const queryBuilder = this.userRepository
      .createQueryBuilder('user')
      .leftJoinAndSelect('user.role', 'role')
      .orderBy('user.createdAt', 'DESC')
      .skip(Number(skip))
      .take(Number(take));

    if (search?.trim()) {
      queryBuilder.andWhere(
        `(LOWER(user.first_name) LIKE LOWER(:search)
          OR LOWER(user.last_name) LIKE LOWER(:search)
          OR LOWER(user.email) LIKE LOWER(:search)
          OR LOWER(COALESCE(user.phone, '')) LIKE LOWER(:search)
          OR LOWER(CAST(user.roles AS CHAR)) LIKE LOWER(:search)
          OR LOWER(COALESCE(role.name, '')) LIKE LOWER(:search)
          OR LOWER(COALESCE(role.code, '')) LIKE LOWER(:search))`,
        { search: `%${search.trim()}%` },
      );
    }

    const [users, total] = await queryBuilder.getManyAndCount();
    return {
      users: sanitizeUsers(users).map((u, i) => ({
        ...u,
        roleId: users[i].roleId,
        roleCode: users[i].role?.code || users[i].roles,
        roleName: users[i].role?.name || users[i].roles,
      })),
      total,
    };
  }

  async findAllUsers() {
    const users = await this.userRepository.find({ relations: ['role'] });
    return sanitizeUsers(users).map((user, i) => ({
      ...user,
      profile: user.profile ? `/uploads/profile/${user.profile}` : null,
      roleId: users[i].roleId,
      roleCode: users[i].role?.code || users[i].roles,
      roleName: users[i].role?.name || users[i].roles,
    }));
  }

  async getUserByRole(role: Role | string) {
    const users = await this.userRepository.find({
      where: { roles: role as Role },
      relations: ['role'],
    });
    return sanitizeUsers(users).map((user, i) => ({
      ...user,
      profile: user.profile ? `/uploads/profile/${user.profile}` : null,
      roleId: users[i].roleId,
      roleCode: users[i].role?.code || users[i].roles,
      roleName: users[i].role?.name || users[i].roles,
    }));
  }

  async findOne(id: string) {
    const user = await this.userRepository.findOne({
      where: { id },
      relations: ['role'],
    });
    if (!user) throw new NotFoundException(`User with ID ${id} not found`);
    const safe = sanitizeUser(user)!;
    return {
      ...safe,
      profile: safe.profile ? `/uploads/profile/${safe.profile}` : null,
      roleId: user.roleId,
      roleCode: user.role?.code || user.roles,
      roleName: user.role?.name || user.roles,
    };
  }

  async update(id: string, updateUserDto: UpdateUserDto) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException(`User with ID ${id} not found`);

    const updateData: any = { ...updateUserDto };
    delete updateData.roleId;
    delete updateData.roles;
    delete updateData.password;
    delete updateData.confirm_password;

    if (updateUserDto.is_active !== undefined) {
      updateData.is_active = Boolean(updateUserDto.is_active);
    }
    if (updateUserDto.profile) {
      updateData.profile = `/uploads/profile/${updateUserDto.profile}`;
    }

    if (updateUserDto.roleId || updateUserDto.roles) {
      const assignment = await this.resolveRoleAssignment(updateUserDto);
      updateData.roleId = assignment.roleId;
      updateData.roles = assignment.roles;
    }

    await this.userRepository.update(id, updateData);

    return this.findOne(id);
  }

  async remove(id: string) {
    const user = await this.userRepository.findOne({ where: { id } });
    if (!user) throw new NotFoundException(`User with ID ${id} not found`);
    return this.userRepository.remove(user);
  }

  async resetPassword(userId: string, newPassword: string) {
    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException(`User with ID ${userId} not found`);

    const hashedPassword = await this.hashPassword(newPassword);
    await this.userRepository.update(userId, {
      password: hashedPassword,
      confirm_password: hashedPassword,
    });

    return { message: 'Password reset successfully' };
  }

  async hashPassword(password: string) {
    return await bcrypt.hash(password, 10);
  }

  private async checkForExistingUser(email: string, phone: string) {
    const [existingEmailUser, existingPhoneUser] = await Promise.all([
      this.userRepository.findOne({ where: { email } }),
      this.userRepository.findOne({ where: { phone } }),
    ]);

    if (existingEmailUser) {
      throw new ConflictException('Email already exists');
    }

    if (existingPhoneUser) {
      throw new ConflictException('Phone number already exists');
    }
  }
}
