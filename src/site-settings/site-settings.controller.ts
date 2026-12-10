import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { extname } from 'path';
import { SiteSettingsService } from './site-settings.service';
import { UpdateSiteSettingsDto } from './dto/update-site-settings.dto';
import { Public } from 'src/decorators/public.decorator';
import { RequirePermissions } from '../decorators';
@Controller('site-settings')
@RequirePermissions('settings.manage')
export class SiteSettingsController {
  constructor(private readonly siteSettingsService: SiteSettingsService) {}

  @Public()
  @Get()
  get() {
    return this.siteSettingsService.get();
  }

  @Patch()
  @UseInterceptors(
    FileInterceptor('logo', {
      storage: diskStorage({
        destination: './uploads',
        filename: (_req, file, cb) => {
          const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
          cb(null, `logo-${uniqueSuffix}${extname(file.originalname)}`);
        },
      }),
      limits: { fileSize: 2 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype.match(/^image\/(jpeg|jpg|png|webp|gif|svg\+xml)$/)) {
          return cb(
            new BadRequestException('Only image files are allowed for the logo'),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  update(
    @Body() dto: UpdateSiteSettingsDto,
    @UploadedFile() logo?: Express.Multer.File,
  ) {
    return this.siteSettingsService.update(dto, logo);
  }
}
