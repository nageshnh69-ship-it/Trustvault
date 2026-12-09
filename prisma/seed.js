'use strict';

const prisma = require('../src/db');
const config = require('../src/config');
const { hashPassword } = require('../src/services/auth');
const { ACTIONS, appendAudit } = require('../src/services/audit');

async function main() {
  if (!config.admin.email || !config.admin.password) {
    // eslint-disable-next-line no-console
    console.log('ADMIN_EMAIL / ADMIN_PASSWORD not set; skipping admin seed.');
    return;
  }
  if (config.admin.password.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters');
  }

  const email = config.admin.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });

  if (existing) {
    // The administrator is created from operator-controlled environment
    // variables, so mark it verified. This keeps the account usable when
    // REQUIRE_EMAIL_VERIFICATION is enabled.
    const verifiedAt = existing.emailVerifiedAt || new Date();
    const changes = {};
    if (existing.role !== 'ADMIN') changes.role = 'ADMIN';
    if (!existing.emailVerifiedAt) changes.emailVerifiedAt = verifiedAt;

    if (Object.keys(changes).length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: existing.id }, data: changes });
        if (changes.role) {
          await appendAudit(tx, {
            action: ACTIONS.USER_ROLE_CHANGED,
            actorId: null,
            actorEmail: 'system:seed',
            targetType: 'USER',
            targetId: existing.id,
            metadata: { email: existing.email, from: existing.role, to: 'ADMIN', via: 'seed' },
          });
        }
        if (changes.emailVerifiedAt) {
          await appendAudit(tx, {
            action: ACTIONS.USER_EMAIL_VERIFIED,
            actorId: null,
            actorEmail: 'system:seed',
            targetType: 'USER',
            targetId: existing.id,
            metadata: { email: existing.email, via: 'seed' },
          });
        }
      });
    }

    if (changes.role) {
      // eslint-disable-next-line no-console
      console.log(`Promoted existing account ${email} to ADMIN (password unchanged).`);
    } else {
      // eslint-disable-next-line no-console
      console.log(`Admin account ${email} already exists; password unchanged.`);
    }
    return;
  }

  const passwordHash = await hashPassword(config.admin.password);

  await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: config.admin.name,
        email,
        passwordHash,
        role: 'ADMIN',
        emailVerifiedAt: new Date(),
      },
    });

    await appendAudit(tx, {
      action: ACTIONS.USER_REGISTERED,
      actorId: user.id,
      actorEmail: user.email,
      targetType: 'USER',
      targetId: user.id,
      metadata: { email: user.email, role: user.role, via: 'seed' },
    });
  });

  // eslint-disable-next-line no-console
  console.log(`Created administrator ${email}. Change the seeded password before deployment.`);
}

main()
  .catch((error) => {
    // eslint-disable-next-line no-console
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
