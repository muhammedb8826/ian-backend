import {
  BadRequestException,
  Body,
  Controller,
  Get, Delete, Header,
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

  @Get('stamp')
  @Header('Cache-Control','private, no-store')
  @RequirePermissions('settings.manage','orders.read','proformas.read','purchases.read','jobs.deliver','reports.read','jobs.progress','jobs.finish','jobs.approve')
  stamp() {
    return this.siteSettingsService.stamp();
  }

  @Delete('stamp')
  removeStamp() {
    return this.siteSettingsService.setStamp(null);
  }

  @Patch('stamp')
  @UseInterceptors(FileInterceptor('stamp', {limits:{fileSize:2*1024*1024}}))
  uploadStamp(@UploadedFile() file?: Express.Multer.File) {
    const bytes = file?.buffer;
    const magic = bytes?.subarray(0,8).toString('hex');
    const mime = magic === '89504e470d0a1a0a' ? 'png' : magic?.startsWith('ffd8ff') ? 'jpeg' : null;
    if (!mime || !bytes) throw new BadRequestException('Choose a PNG or JPEG stamp up to 2 MB.');
    return this.siteSettingsService.setStamp('data:image/'+mime+';base64,'+bytes.toString('base64'));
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
