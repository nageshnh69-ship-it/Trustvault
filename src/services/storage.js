'use strict';

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');

const SAFE_KEY = /^[A-Za-z0-9][A-Za-z0-9/_-]*$/;

function assertSafeKey(key) {
  if (!SAFE_KEY.test(key) || key.includes('..') || key.includes('//')) {
    throw new Error('Invalid storage key');
  }
}

function newStorageKey(documentId) {
  return `documents/${documentId}`;
}

/**
 * Local disk driver. Files live outside the web root and are never served by
 * express.static — they can only be reached through an authorised API route.
 */
const localDriver = {
  name: 'local',
  async put(key, buffer) {
    assertSafeKey(key);
    const target = path.join(config.storage.dir, ...key.split('/'));
    const resolved = path.resolve(target);
    if (!resolved.startsWith(path.resolve(config.storage.dir) + path.sep)) {
      throw new Error('Storage path traversal detected');
    }
    await fs.mkdir(path.dirname(resolved), { recursive: true });
    const temp = `${resolved}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(temp, buffer, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, resolved);
  },
  async get(key) {
    assertSafeKey(key);
    const target = path.resolve(config.storage.dir, ...key.split('/'));
    if (!target.startsWith(path.resolve(config.storage.dir) + path.sep)) {
      throw new Error('Storage path traversal detected');
    }
    return fs.readFile(target);
  },
  async remove(key) {
    assertSafeKey(key);
    const target = path.resolve(config.storage.dir, ...key.split('/'));
    if (!target.startsWith(path.resolve(config.storage.dir) + path.sep)) {
      throw new Error('Storage path traversal detected');
    }
    await fs.rm(target, { force: true });
  },
};

let s3Client = null;
let s3Module = null;

function getS3() {
  if (!s3Client) {
    // Loaded lazily so local development does not need the AWS SDK at boot.
    // eslint-disable-next-line global-require
    s3Module = require('@aws-sdk/client-s3');
    s3Client = new s3Module.S3Client({
      region: config.storage.region,
      endpoint: config.storage.endpoint || undefined,
      forcePathStyle: config.storage.forcePathStyle,
      credentials: {
        accessKeyId: config.storage.accessKeyId,
        secretAccessKey: config.storage.secretAccessKey,
      },
    });
  }
  return { client: s3Client, ...s3Module };
}

/**
 * Private S3-compatible driver. Objects are never public and no presigned URLs
 * are issued: the API streams bytes only after a fresh permission check.
 */
const s3Driver = {
  name: 's3',
  async put(key, buffer, mimeType) {
    assertSafeKey(key);
    const { client, PutObjectCommand } = getS3();
    await client.send(
      new PutObjectCommand({
        Bucket: config.storage.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType || 'application/octet-stream',
        ServerSideEncryption: 'AES256',
      })
    );
  },
  async get(key) {
    assertSafeKey(key);
    const { client, GetObjectCommand } = getS3();
    const response = await client.send(
      new GetObjectCommand({ Bucket: config.storage.bucket, Key: key })
    );
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  },
  async remove(key) {
    assertSafeKey(key);
    const { client, DeleteObjectCommand } = getS3();
    await client.send(new DeleteObjectCommand({ Bucket: config.storage.bucket, Key: key }));
  },
};

const driver = config.storage.driver === 's3' ? s3Driver : localDriver;

module.exports = { storage: driver, newStorageKey, assertSafeKey };
