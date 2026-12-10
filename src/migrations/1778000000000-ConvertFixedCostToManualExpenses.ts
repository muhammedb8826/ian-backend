import { MigrationInterface, QueryRunner } from 'typeorm';

export class ConvertFixedCostToManualExpenses1778000000000
  implements MigrationInterface
{
  name = 'ConvertFixedCostToManualExpenses1778000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Clear seeded / recurring template rows — expenses must be entered manually.
    await queryRunner.query(`DELETE FROM \`fixed_cost\``);

    const indexRows: Array<{ INDEX_NAME: string }> = await queryRunner.query(`
      SELECT DISTINCT INDEX_NAME
      FROM INFORMATION_SCHEMA.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'fixed_cost'
        AND INDEX_NAME <> 'PRIMARY'
        AND NON_UNIQUE = 0
    `);

    for (const row of indexRows) {
      await queryRunner.query(
        `ALTER TABLE \`fixed_cost\` DROP INDEX \`${row.INDEX_NAME}\``,
      );
    }

    await queryRunner.query(`
      ALTER TABLE \`fixed_cost\`
        ADD COLUMN \`amount\` float NULL,
        ADD COLUMN \`expenseDate\` date NULL,
        ADD COLUMN \`note\` text NULL
    `);

    await queryRunner.query(`
      UPDATE \`fixed_cost\`
      SET
        \`amount\` = COALESCE(NULLIF(\`monthlyFixedCost\`, 0), NULLIF(\`dailyFixedCost\`, 0), 0),
        \`expenseDate\` = DATE(\`createdAt\`)
      WHERE \`amount\` IS NULL
    `);

    await queryRunner.query(`
      ALTER TABLE \`fixed_cost\`
        MODIFY COLUMN \`amount\` float NOT NULL,
        MODIFY COLUMN \`expenseDate\` date NOT NULL
    `);

    const columns: Array<{ COLUMN_NAME: string }> = await queryRunner.query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'fixed_cost'
        AND COLUMN_NAME IN ('monthlyFixedCost', 'dailyFixedCost')
    `);

    const columnNames = new Set(columns.map((column) => column.COLUMN_NAME));

    if (columnNames.has('monthlyFixedCost')) {
      await queryRunner.query(
        `ALTER TABLE \`fixed_cost\` DROP COLUMN \`monthlyFixedCost\``,
      );
    }

    if (columnNames.has('dailyFixedCost')) {
      await queryRunner.query(
        `ALTER TABLE \`fixed_cost\` DROP COLUMN \`dailyFixedCost\``,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE \`fixed_cost\`
        ADD COLUMN \`monthlyFixedCost\` float NOT NULL DEFAULT 0,
        ADD COLUMN \`dailyFixedCost\` float NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      UPDATE \`fixed_cost\`
      SET
        \`monthlyFixedCost\` = \`amount\`,
        \`dailyFixedCost\` = \`amount\` / 30
    `);

    await queryRunner.query(`
      ALTER TABLE \`fixed_cost\`
        DROP COLUMN \`amount\`,
        DROP COLUMN \`expenseDate\`,
        DROP COLUMN \`note\`
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX \`IDX_fixed_cost_description\` ON \`fixed_cost\` (\`description\`)
    `);
  }
}
