import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { existsSync, unlinkSync } from 'fs';
import { join } from 'path';
import { SiteSettings } from 'src/entities/site-settings.entity';
import { UpdateSiteSettingsDto } from './dto/update-site-settings.dto';

@Injectable()
export class SiteSettingsService {
  constructor(
    @InjectRepository(SiteSettings)
    private readonly siteSettingsRepository: Repository<SiteSettings>,
  ) {}

  private toResponse(settings: SiteSettings) {
    return {
      ...settings,
      logoUrl: settings.logoFilename
        ? `/uploads/${settings.logoFilename}`
        : null,
    };
  }

  private async getOrCreate(): Promise<SiteSettings> {
    let settings = await this.siteSettingsRepository.find({
      order: { createdAt: 'ASC' },
      take: 1,
    });
    if (settings[0]) {
      return settings[0];
    }

    const created = this.siteSettingsRepository.create({
      companyName: process.env.COMPANY_DISPLAY_NAME || 'IAN Print',
      address: process.env.COMPANY_ADDRESS || null,
      phone: process.env.COMPANY_PHONE || null,
      email: process.env.COMPANY_EMAIL || null,
      taxId: process.env.COMPANY_TAX_ID || null,
      website: process.env.COMPANY_WEBSITE || null,
      invoiceFooter: null,
      logoFilename: null,
    });
    return this.siteSettingsRepository.save(created);
  }

  async stamp() {
    const {id} = await this.getOrCreate();
    const row = await this.siteSettingsRepository.findOne({where:{id},select:['id','stampData']});
    return {stamp: row?.stampData ?? null};
  }

  async setStamp(stampData: string | null) {
    const {id} = await this.getOrCreate();
    await this.siteSettingsRepository.update(id,{stampData});
    return {success:true};
  }

  async get() {
    const settings = await this.getOrCreate();
    return this.toResponse(settings);
  }

  private deleteLogoFile(filename?: string | null) {
    if (!filename) return;
    const fullPath = join(process.cwd(), 'uploads', filename);
    if (existsSync(fullPath)) {
      try {
        unlinkSync(fullPath);
      } catch {
        // ignore filesystem cleanup errors
      }
    }
  }

  async update(dto: UpdateSiteSettingsDto, logoFile?: Express.Multer.File) {
    const settings = await this.getOrCreate();

    if (dto.companyName != null) settings.companyName = dto.companyName.trim() || settings.companyName;
    if (dto.address !== undefined) settings.address = dto.address || null;
    if (dto.phone !== undefined) settings.phone = dto.phone || null;
    if (dto.email !== undefined) settings.email = dto.email || null;
    if (dto.taxId !== undefined) settings.taxId = dto.taxId || null;
    if (dto.website !== undefined) settings.website = dto.website || null;
    if (dto.invoiceFooter !== undefined) {
      settings.invoiceFooter = dto.invoiceFooter || null;
    }

    const removeLogo =
      dto.removeLogo === true ||
      dto.removeLogo === 'true' ||
      dto.removeLogo === '1';

    if (logoFile) {
      this.deleteLogoFile(settings.logoFilename);
      settings.logoFilename = logoFile.filename;
    } else if (removeLogo) {
      this.deleteLogoFile(settings.logoFilename);
      settings.logoFilename = null;
    }

    const saved = await this.siteSettingsRepository.save(settings);
    return this.toResponse(saved);
  }
}
