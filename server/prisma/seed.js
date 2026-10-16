const bcrypt = require('bcryptjs');
const prisma = require('../src/db');
const { seedReadings } = require('../src/services/demoData');

async function main() {
  // This script creates accounts with publicly documented passwords. Never run it against a live database.
  if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_PROD_SEED) {
    throw new Error('Refusing to seed a production database (it creates known demo passwords). Set ALLOW_PROD_SEED=1 only if you really mean it.');
  }
  // wipe previous seed users so the script can be re-run safely
  await prisma.user.deleteMany({ where: { email: { in: ['admin@lifetrack.app', 'demo@lifetrack.app'] } } });

  await prisma.user.create({
    data: {
      email: 'admin@lifetrack.app',
      passwordHash: await bcrypt.hash('Admin12345', 10),
      role: 'ADMIN',
      profile: { create: { fullName: 'Admin' } },
    },
  });

  const patient = await prisma.user.create({
    data: {
      email: 'demo@lifetrack.app',
      passwordHash: await bcrypt.hash('Demo12345', 10),
      profile: {
        create: {
          fullName: 'Ada Demo',
          dob: new Date('2002-05-14'),
          sex: 'Female',
          heightCm: 168,
          weightKg: 70,
          bloodGroup: 'O+',
        },
      },
      contacts: {
        create: [
          { name: 'Mum', relationship: 'Parent', phone: '+2348000000001', priority: 1 },
          { name: 'Dr. Demo', relationship: 'Doctor', phone: '+2348000000002', priority: 2 },
        ],
      },
    },
  });
  await seedReadings(patient.id, 30);

  console.log('Seeded: demo@lifetrack.app / Demo12345  and  admin@lifetrack.app / Admin12345');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
