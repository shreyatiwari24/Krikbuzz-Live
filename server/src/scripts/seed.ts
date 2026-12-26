import bcrypt from "bcryptjs";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { ensureDemoMatch } from "../services/matchService.js";

async function seed(): Promise<void> {
  const demo = await ensureDemoMatch();
  logger.info("Seeded demo match", { matchId: demo.id, lastSeq: demo.lastSeq });

  if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD) {
    const email = env.ADMIN_EMAIL.toLowerCase();
    const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, 10);
    const admin = await prisma.user.upsert({
      where: { email },
      create: {
        email,
        passwordHash,
        name: env.ADMIN_NAME ?? "Krikbuzz Admin",
        role: "ADMIN"
      },
      update: {
        role: "ADMIN"
      },
      select: { id: true, email: true, role: true }
    });
    logger.info("Ensured bootstrap admin user", { email: admin.email, role: admin.role });
  } else {
    logger.info("Skipping bootstrap admin creation (ADMIN_EMAIL / ADMIN_PASSWORD not set)");
  }
}

seed()
  .catch((err) => {
    logger.error("Seed failed", { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
