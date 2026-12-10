import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

dotenv.config();

const distMigrations = path.join(__dirname, 'dist', 'src', 'migrations');
const srcMigrations = path.join(__dirname, 'src', 'migrations');
const distEntities = path.join(__dirname, 'dist', 'src', 'entities');
const srcEntities = path.join(__dirname, 'src', 'entities');

/** Prefer compiled migrations when present; fall back to src for CLI before build. */
const useDist =
  fs.existsSync(distMigrations) &&
  fs.readdirSync(distMigrations).some((f) => f.endsWith('.js'));

export const AppDataSource = new DataSource({
  type: 'mysql',
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT, 10) || 3306,
  username: process.env.DB_USERNAME || 'root',
  password: process.env.DB_PASSWORD || 'mame',
  database: process.env.DB_DATABASE || 'ian_backend',
  entities: useDist
    ? [path.join(distEntities, '*.js')]
    : [path.join(srcEntities, '*.ts')],
  migrations: useDist
    ? [path.join(distMigrations, '*.js')]
    : [path.join(srcMigrations, '*.ts')],
  synchronize: false,
  logging: true,
});
