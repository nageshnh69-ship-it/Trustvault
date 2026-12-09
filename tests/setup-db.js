'use strict';

const fs = require('fs/promises');
const path = require('path');
const prisma = require('../src/db');
const config = require('../src/config');
const { clearOutbox } = require('../src/services/mailer');

beforeEach(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE password_reset_tokens, email_verification_tokens, audit_logs, audit_chain_state, shares, documents, sessions, users RESTART IDENTITY CASCADE'
  );
  clearOutbox();
  await prisma.$executeRawUnsafe(
    `INSERT INTO audit_chain_state (id, seq, last_hash, updated_at)
     VALUES (1, 0, repeat('0', 64), now())`
  );
  await fs.rm(config.storage.dir, { recursive: true, force: true });
  await fs.mkdir(config.storage.dir, { recursive: true });
});

afterAll(async () => {
  await prisma.$disconnect();
});
