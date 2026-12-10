import { User } from './entities/user.entity';
import { Role } from './enums/role.enum';
import * as bcrypt from 'bcrypt';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const AppDataSource = new DataSource({
  type: 'mysql',
  host: process.env.DB_HOST,
  port: parseInt(process.env.DB_PORT, 10),
  username: process.env.DB_USERNAME,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_DATABASE,
  entities: ['src/entities/*.entity.ts'],
  synchronize: false,
  logging: false,
});

async function seed() {
  try {
    await AppDataSource.initialize();
    console.log('Database connection established');

    const userRepository = AppDataSource.getRepository(User);

    // Seed Admin User only — expenses are entered manually in the app.
    const adminData = {
      first_name: 'IAN',
      middle_name: 'PLC',
      last_name: 'ADMIN',
      gender: 'male',
      phone: '+251905078826',
      email: 'admin@ian.com',
      password: await bcrypt.hash('password', 10),
      confirm_password: await bcrypt.hash('password', 10),
      address: '123 Main Street',
      profile: '',
      roles: Role.ADMIN,
      is_active: true,
    };

    const existingUser = await userRepository.findOne({
      where: { email: adminData.email },
    });

    if (!existingUser) {
      await userRepository.save(adminData);
      console.log('Admin user created successfully');
    } else {
      console.log('Admin user already exists');
    }

    console.log('Seeding completed successfully (no expenses seeded)');
    await AppDataSource.destroy();
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exit(1);
  }
}

seed();
