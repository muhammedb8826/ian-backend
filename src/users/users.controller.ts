import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseInterceptors,
  BadRequestException,
  UploadedFile,
  Query,
} from '@nestjs/common';
import { UsersService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { RequirePermissions } from '../decorators';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Post()
  @RequirePermissions('users.manage')
  @UseInterceptors(
    FileInterceptor('profile', {
      storage: diskStorage({
        destination: './uploads/profile',
        filename: (req, file, cb) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}${extname(file.originalname)}`;
          cb(null, uniqueSuffix);
        },
      }),
      fileFilter: (req, file, cb) => {
        const validExtensions = /\.(jpg|jpeg|png|gif|webp|tiff|bmp)$/i;
        if (!file.originalname.match(validExtensions)) {
          return cb(
            new BadRequestException('Only image files are allowed!'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  async create(
    @UploadedFile() file: any,
    @Body() createUserDto: CreateUserDto,
  ) {
    if (file) {
      createUserDto.profile = file.filename;
    }
    return this.usersService.create(createUserDto);
  }

  @Get()
  @RequirePermissions('users.read', 'users.manage')
  findAll(
    @Query('page') page: number = 1,
    @Query('limit') limit: number = 10,
    @Query('search') search?: string,
  ) {
    const skip = (page - 1) * limit;
    const take = limit;
    return this.usersService.findAll(skip, take, search);
  }

  @Get('all')
  @RequirePermissions('users.read', 'users.manage')
  findAllUsers() {
    return this.usersService.findAllUsers();
  }

  @Get('by-role')
  @RequirePermissions('users.read', 'users.manage', 'orders.read')
  getUserByRole(@Query('roles') roles?: string) {
    if (roles) {
      return this.usersService.getUserByRole(roles as any);
    }
    return this.usersService.findAllUsers();
  }

  @Get(':id')
  @RequirePermissions('users.read', 'users.manage')
  findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  @Patch(':id/reset-password')
  @RequirePermissions('users.manage')
  resetPassword(
    @Param('id') id: string,
    @Body() resetPasswordDto: ResetPasswordDto,
  ) {
    return this.usersService.resetPassword(id, resetPasswordDto.newPassword);
  }

  @Patch(':id')
  @RequirePermissions('users.manage')
  @UseInterceptors(
    FileInterceptor('profile', {
      storage: diskStorage({
        destination: './uploads/profile',
        filename: (req, file, cb) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}${extname(file.originalname)}`;
          cb(null, uniqueSuffix);
        },
      }),
      fileFilter: (req, file, cb) => {
        const validExtensions = /\.(jpg|jpeg|png|gif|webp|tiff|bmp)$/i;
        if (!file.originalname.match(validExtensions)) {
          return cb(
            new BadRequestException('Only image files are allowed!'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  async update(
    @Param('id') id: string,
    @Body() updateUserDto: UpdateUserDto,
    @UploadedFile() profile: any,
  ) {
    if (profile) {
      updateUserDto.profile = profile.filename;
    }
    return this.usersService.update(id, updateUserDto);
  }

  @Delete(':id')
  @RequirePermissions('users.manage')
  remove(@Param('id') id: string) {
    return this.usersService.remove(id);
  }
}
