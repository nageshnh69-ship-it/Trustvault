'use strict';

require('dotenv').config({ quiet: true });

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://postgres:postgres@localhost:5432/trustvault_test?schema=public';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_DIR = './.test-storage';
process.env.MAX_UPLOAD_BYTES = String(1024 * 1024);
process.env.RATE_LIMIT_DISABLED = 'true';
process.env.COOKIE_SECURE = 'false';
process.env.APP_ORIGIN = 'http://localhost:5173';
process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
