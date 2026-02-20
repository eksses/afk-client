import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
    // Create default tiers
    const freeTier = await prisma.tier.upsert({
        where: { name: 'Free' },
        update: {},
        create: {
            name: 'Free',
            maxBots: 2,
            features: JSON.stringify({ viewer: true, chat: true, autoEat: true }),
            price: 0,
        },
    });

    const proTier = await prisma.tier.upsert({
        where: { name: 'Pro' },
        update: {},
        create: {
            name: 'Pro',
            maxBots: 10,
            features: JSON.stringify({ viewer: true, chat: true, autoEat: true, mobFarm: true, treeChopper: true, itemGatherer: true }),
            price: 9.99,
        },
    });

    const unlimitedTier = await prisma.tier.upsert({
        where: { name: 'Unlimited' },
        update: {},
        create: {
            name: 'Unlimited',
            maxBots: -1,
            features: JSON.stringify({ viewer: true, chat: true, autoEat: true, mobFarm: true, treeChopper: true, itemGatherer: true, priority: true }),
            price: 24.99,
        },
    });

    // Create default admin user
    const hashedPassword = await bcrypt.hash('admin', 10);
    await prisma.user.upsert({
        where: { username: 'admin' },
        update: {},
        create: {
            username: 'admin',
            email: 'admin@afkbot.local',
            password: hashedPassword,
            role: 'ADMIN',
            tierId: unlimitedTier.id,
        },
    });

    console.log('✅ Database seeded successfully');
    console.log('   Default admin: admin / admin');
    console.log(`   Tiers: ${freeTier.name}, ${proTier.name}, ${unlimitedTier.name}`);
}

main()
    .catch((e) => {
        console.error('❌ Seed failed:', e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
