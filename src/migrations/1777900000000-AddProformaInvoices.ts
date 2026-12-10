import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddProformaInvoices1777900000000 implements MigrationInterface {
  name = 'AddProformaInvoices1777900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE \`proforma_invoices\` (
        \`id\` varchar(36) NOT NULL,
        \`series\` varchar(255) NOT NULL,
        \`customerId\` varchar(255) NOT NULL,
        \`status\` varchar(255) NOT NULL DEFAULT 'Draft',
        \`issueDate\` datetime NULL,
        \`validUntil\` datetime NULL,
        \`deliveryDate\` datetime NULL,
        \`orderSource\` varchar(255) NULL,
        \`totalAmount\` float NOT NULL DEFAULT 0,
        \`tax\` float NOT NULL DEFAULT 0,
        \`grandTotal\` float NOT NULL DEFAULT 0,
        \`totalQuantity\` int NOT NULL DEFAULT 0,
        \`internalNote\` varchar(255) NULL,
        \`fileNames\` text NULL,
        \`salesPartnersId\` varchar(255) NULL,
        \`convertedOrderId\` varchar(255) NULL,
        \`convertedAt\` datetime NULL,
        \`acceptedAt\` datetime NULL,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        INDEX \`IDX_proforma_invoices_customer\` (\`customerId\`),
        INDEX \`IDX_proforma_invoices_status\` (\`status\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);

    await queryRunner.query(`
      CREATE TABLE \`proforma_invoice_items\` (
        \`id\` varchar(36) NOT NULL,
        \`proformaInvoiceId\` varchar(255) NOT NULL,
        \`itemId\` varchar(255) NOT NULL,
        \`serviceId\` varchar(255) NULL,
        \`nonStockServiceId\` varchar(255) NULL,
        \`isNonStockService\` tinyint NOT NULL DEFAULT 0,
        \`width\` float NULL,
        \`height\` float NULL,
        \`discount\` float NULL,
        \`level\` int NOT NULL DEFAULT 0,
        \`totalAmount\` float NOT NULL DEFAULT 0,
        \`uomId\` varchar(255) NOT NULL,
        \`quantity\` float NOT NULL DEFAULT 0,
        \`unitPrice\` float NOT NULL DEFAULT 0,
        \`description\` varchar(255) NULL,
        \`isDiscounted\` tinyint NOT NULL DEFAULT 0,
        \`pricingId\` varchar(255) NOT NULL,
        \`baseUomId\` varchar(255) NOT NULL,
        \`unit\` float NOT NULL DEFAULT 0,
        \`componentsJson\` text NULL,
        \`createdAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
        \`updatedAt\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
        INDEX \`IDX_proforma_invoice_items_proforma\` (\`proformaInvoiceId\`),
        PRIMARY KEY (\`id\`)
      ) ENGINE=InnoDB
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`proforma_invoice_items\``);
    await queryRunner.query(`DROP TABLE \`proforma_invoices\``);
  }
}
