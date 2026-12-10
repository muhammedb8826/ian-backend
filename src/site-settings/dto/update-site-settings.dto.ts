export class UpdateSiteSettingsDto {
  companyName?: string;
  address?: string;
  phone?: string;
  email?: string;
  taxId?: string;
  website?: string;
  invoiceFooter?: string;
  /** Set true to clear the current logo without uploading a new one */
  removeLogo?: boolean | string;
}
