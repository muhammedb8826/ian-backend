import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSiteSettings1777902000000 implements MigrationInterface {
  name = 'AddSiteSettings1777902000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`site_settings\` (
        \`id\` varchar(36) NOT NULL,
        \`companyName\` varchar(255) NOT NULL DEFAULT 'IAN Print',
        \`address\` text NULL,
        \`phone\` varchar(255) NULL,
        \`email\` varchar(255) NULL,
        \`taxId\` varchar(255) NULL,
        \`website\` varchar(255) NULL,
        \`logoFilename\` varchar(255) NULL,
        \`invoiceFooter\` text NULL,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`site_settings\``);
  }
}
