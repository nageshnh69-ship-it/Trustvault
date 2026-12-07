'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

module.exports = async function globalSetup() {
  const databaseUrl =
    process.env.TEST_DATABASE_URL ||
    process.env.DATABASE_URL ||
    'postgresql://postgres:postgres@localhost:5432/trustvault_test?schema=public';

  const databaseName = databaseUrl.split('?')[0].split('/').pop();
  if (!/test/i.test(databaseName)) {
    throw new Error(
      `Refusing to run tests against database "${databaseName}". TEST_DATABASE_URL must point at a dedicated *_test database.`
    );
  }

  const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: 'test' },
    stdio: 'inherit',
    shell: true,
  });

  if (result.status !== 0) {
    throw new Error('Failed to apply migrations to the test database');
  }
};
