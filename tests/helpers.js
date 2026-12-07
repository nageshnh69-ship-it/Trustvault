'use strict';

const request = require('supertest');
const bcrypt = require('bcryptjs');
const app = require('../src/app');
const prisma = require('../src/db');
const { hashPassword } = require('../src/services/auth');

let counter = 0;

function uniqueEmail(prefix = 'user') {
  counter += 1;
  return `${prefix}.${Date.now()}.${counter}@example.com`;
}

async function registerUser({ name = 'Test User', email, password = 'TestPassw0rd!', role } = {}) {
  const finalEmail = email || uniqueEmail();
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({ name, email: finalEmail, password });
  if (res.status !== 201) {
    throw new Error(`Registration failed (${res.status}): ${JSON.stringify(res.body)}`);
  }
  if (role && role !== 'USER') {
    await prisma.user.update({ where: { id: res.body.user.id }, data: { role } });
  }
  return { agent, user: res.body.user, email: finalEmail, password, setCookie: res.headers['set-cookie'] };
}

async function createAdmin() {
  const admin = await registerUser({ name: 'Test Admin', role: 'ADMIN' });
  return admin;
}

async function login(agent, email, password) {
  return agent.post('/api/auth/login').send({ email, password });
}

async function uploadDocument(
  agent,
  { filename = 'note.txt', content = 'TrustVault test document contents.', mimeType = 'text/plain' } = {}
) {
  return agent
    .post('/api/documents')
    .attach('file', Buffer.from(content), { filename, contentType: mimeType });
}

async function shareDocument(agent, documentId, email, permission = 'VIEW') {
  return agent
    .post(`/api/documents/${documentId}/shares`)
    .send({ email, permission });
}

async function docAudit(documentId) {
  return prisma.auditLog.findMany({
    where: { documentId },
    orderBy: { seq: 'asc' },
  });
}

async function auditActions(documentId) {
  const rows = await docAudit(documentId);
  return rows.map((row) => row.action);
}

async function globalAudit() {
  return prisma.auditLog.findMany({ orderBy: { seq: 'asc' } });
}

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'
);

module.exports = {
  app,
  prisma,
  bcrypt,
  hashPassword,
  request,
  uniqueEmail,
  registerUser,
  createAdmin,
  login,
  uploadDocument,
  shareDocument,
  docAudit,
  auditActions,
  globalAudit,
  PDF,
};
