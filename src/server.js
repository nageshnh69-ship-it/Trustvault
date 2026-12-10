'use strict';

const app = require('./app');
const config = require('./config');
const prisma = require('./db');

const server = app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({
      level: 'info',
      message: 'TrustVault API listening',
      port: config.port,
      environment: config.nodeEnv,
      storage: config.storage.driver,
      email: {
        configured: Boolean(config.email.smtpHost),
        host: config.email.smtpHost || null,
        port: config.email.smtpPort,
        secure: config.email.smtpSecure,
        fromSet: Boolean(config.email.from),
      },
    })
  );
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ level: 'info', message: `Received ${signal}, shutting down` }));
  server.close(async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

module.exports = server;
