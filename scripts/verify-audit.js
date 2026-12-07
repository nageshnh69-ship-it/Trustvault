'use strict';

/**
 * CLI audit verifier.
 *
 *   npm run audit:verify
 *
 * Exit code 0 means the entire hash chain recomputed cleanly; 1 means the
 * first broken entry is reported.
 */
const prisma = require('../src/db');
const { verifyAuditChain, GENESIS_HASH } = require('../src/services/audit');

async function main() {
  // eslint-disable-next-line no-console
  console.log(`Verifying audit chain from genesis ${GENESIS_HASH} ...`);
  const result = await verifyAuditChain(prisma);
  // eslint-disable-next-line no-console
  console.log(JSON.stringify(result, null, 2));
  if (!result.valid) process.exitCode = 1;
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
