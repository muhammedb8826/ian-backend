import { ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthDto } from './dto';
import * as bcrypt from 'bcrypt';
import { Tokens } from './types';
import { JwtService } from '@nestjs/jwt';
import { User } from 'src/entities/user.entity';
import { Role } from 'src/enums/role.enum';
import { sanitizeUser } from 'src/common/sanitize-user';
import { RbacService } from 'src/rbac/rbac.service';

@Injectable()
export class AuthService {
    constructor(
        @InjectRepository(User)
        private userRepository: Repository<User>,
        private jwtService: JwtService,
        private rbacService: RbacService,
    ) {}

    async signupLocal(dto: AuthDto): Promise<{ tokens: Tokens, user: any }> {
        try {
            const { email, password, phone, address } = dto;
            const hashedPassword = await this.hashPassword(password);
            
            let roleId: string | null = null;
            try {
                const defaultRole =
                    await this.rbacService.resolveRoleForUserAssignment(Role.USER);
                roleId = defaultRole.id;
            } catch {
                // RBAC tables may not be seeded yet
            }
            const newUser = this.userRepository.create({
                email: email.toLowerCase(),
                password: hashedPassword,
                confirm_password: hashedPassword,
                phone,
                address,
                roles: Role.USER,
                roleId,
                is_active: true,
            });
            
            const savedUser = await this.userRepository.save(newUser);
            const tokens = await this.getTokens(savedUser.id, savedUser.email, savedUser.roles);
            await this.updateRtHash(savedUser.id, tokens.refreshToken);
            return this.buildAuthResponse(savedUser, tokens);
        } catch (error) {
            throw new ForbiddenException('Error creating user: ' + error.message);
        }
    }

    async signinLocal(dto: AuthDto): Promise<{ tokens: Tokens, user: any }> {
        const email = dto.email.toLowerCase();
        const user = await this.userRepository.findOne({
            where: {
                email: email,
            },
            relations: ['role'],
        });

        if (!user) {
            throw new NotFoundException(`No user found for email: ${email}`);
        }

        if (!user.is_active) {
            throw new UnauthorizedException('Account is inactive');
        }

        const passwordMatches = await bcrypt.compare(dto.password, user.password);
        if (!passwordMatches) throw new ForbiddenException('Check password');
        
        const tokens = await this.getTokens(user.id, user.email, user.roles);
        await this.updateRtHash(user.id, tokens.refreshToken);
        return this.buildAuthResponse(user, tokens);
    }

    async logout(userId: string) {
        await this.userRepository
            .createQueryBuilder()
            .update(User)
            .set({ passwordRT: null })
            .where('id = :userId', { userId })
            .andWhere('passwordRT IS NOT NULL')
            .execute();
    }

    async refreshTokens(userId: string, rt: string) {
        const user = await this.userRepository.findOne({
            where: {
                id: userId
            },
        });
        
        if (!user || !user.passwordRT) throw new ForbiddenException('Access Denied');
        if (!user.is_active) throw new UnauthorizedException('Account is inactive');
        
        const rtMatches = await bcrypt.compare(rt, user.passwordRT);
        if (!rtMatches) throw new ForbiddenException('Access Denied');

        const tokens = await this.getTokens(user.id, user.email, user.roles);
        await this.updateRtHash(user.id, tokens.refreshToken);
        return this.buildAuthResponse(user, tokens);
    }

    private async buildAuthResponse(user: User, tokens: Tokens) {
        const permissions = await this.rbacService.getPermissionCodesForUser(user.id);
        const safe = sanitizeUser(user) as Record<string, unknown>;
        return {
            tokens,
            user: {
                ...safe,
                roleId: user.roleId,
                roleCode: user.role?.code || user.roles,
                roleName: user.role?.name || user.roles,
                permissions,
            },
            permissions,
        };
    }

    async hashPassword(password: string) {
        return await bcrypt.hash(password, 10);
    }

    async getTokens(userId: string, email: string, roles?: Role): Promise<Tokens> {
        const payload = {
            sub: userId,
            email,
            roles: roles ?? Role.USER,
        };

        const [at, rt] = await Promise.all([
            this.jwtService.signAsync(
                payload,
                {
                    secret: 'at-secret',
                    expiresIn: 60 * 60 * 24,
                }
            ),
            this.jwtService.signAsync(
                payload,
                {
                    secret: 'rt-secret',
                    expiresIn: 60 * 60 * 24 * 3,
                }
            )
        ]);

        return {
            accessToken: at,
            refreshToken: rt
        };
    }

    async updateRtHash(userId: string, rt: string) {
        const hash = await this.hashPassword(rt);
        await this.userRepository.update(
            {
                id: userId,
            },
            {
                passwordRT: hash
            }
        );
    }
}
