'use strict';

const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const { errors } = require('../errors');

const MIME_RULES = {
  'application/pdf': { label: 'PDF', extensions: ['.pdf'], signature: 'pdf' },
  'image/png': { label: 'PNG image', extensions: ['.png'], signature: 'png' },
  'image/jpeg': { label: 'JPEG image', extensions: ['.jpg', '.jpeg'], signature: 'jpeg' },
  'image/gif': { label: 'GIF image', extensions: ['.gif'], signature: 'gif' },
  'image/webp': { label: 'WebP image', extensions: ['.webp'], signature: 'webp' },
  'text/plain': { label: 'Text file', extensions: ['.txt', '.md', '.log'], signature: 'text' },
  'text/csv': { label: 'CSV file', extensions: ['.csv'], signature: 'text' },
  'application/json': { label: 'JSON file', extensions: ['.json'], signature: 'text' },
  'application/zip': { label: 'ZIP archive', extensions: ['.zip'], signature: 'zip' },
  'application/msword': { label: 'Word document', extensions: ['.doc'], signature: 'ole' },
  'application/vnd.ms-excel': { label: 'Excel workbook', extensions: ['.xls'], signature: 'ole' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    label: 'Word document',
    extensions: ['.docx'],
    signature: 'zip',
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    label: 'Excel workbook',
    extensions: ['.xlsx'],
    signature: 'zip',
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    label: 'PowerPoint presentation',
    extensions: ['.pptx'],
    signature: 'zip',
  },
};

const TEXT_MIMES = new Set(['text/plain', 'text/csv', 'application/json']);

function startsWith(buffer, bytes) {
  if (buffer.length < bytes.length) return false;
  return bytes.every((byte, index) => buffer[index] === byte);
}

function isProbablyText(buffer) {
  const sample = buffer.subarray(0, 8192);
  if (sample.includes(0)) return false;
  const text = sample.toString('utf8');
  if (text.includes('\uFFFD')) return false;
  // Reject content that is mostly non-printable control characters.
  let control = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    if (code < 9 || (code > 13 && code < 32)) control += 1;
  }
  return control / Math.max(text.length, 1) < 0.02;
}

function matchesSignature(buffer, signature) {
  switch (signature) {
    case 'pdf':
      return startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]);
    case 'png':
      return startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpeg':
      return startsWith(buffer, [0xff, 0xd8, 0xff]);
    case 'gif':
      return buffer.subarray(0, 6).toString('ascii') === 'GIF87a' ||
        buffer.subarray(0, 6).toString('ascii') === 'GIF89a';
    case 'webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    case 'zip':
      return startsWith(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
        startsWith(buffer, [0x50, 0x4b, 0x05, 0x06]);
    case 'ole':
      return startsWith(buffer, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'text':
      return isProbablyText(buffer);
    default:
      return false;
  }
}

function sanitiseFilename(originalName) {
  const base = path.basename(String(originalName || 'document'));
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>:"/\\|?*]/g, '_')
    .trim()
    .slice(0, 200);
  return cleaned || 'document';
}

function validateUpload(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw errors.badRequest('Choose a file to upload');
  }
  if (file.buffer.length > config.upload.maxBytes) {
    throw errors.payloadTooLarge('File is too large');
  }

  const mimeType = String(file.mimetype || '').toLowerCase().split(';')[0].trim();
  const rule = MIME_RULES[mimeType];
  if (!rule) {
    throw errors.badRequest(
      `Unsupported file type. Allowed: ${Object.values(MIME_RULES)
        .map((item) => item.label)
        .filter((label, index, all) => all.indexOf(label) === index)
        .join(', ')}`
    );
  }

  if (!matchesSignature(file.buffer, rule.signature)) {
    throw errors.badRequest(
      `The file contents do not match the declared ${rule.label} type`
    );
  }

  const extension = path.extname(file.originalname || '').toLowerCase();
  if (extension && !rule.extensions.includes(extension)) {
    throw errors.badRequest(
      `Unexpected file extension for ${rule.label}. Expected ${rule.extensions.join(' or ')}`
    );
  }

  return {
    originalName: sanitiseFilename(file.originalname),
    mimeType,
    sizeBytes: file.buffer.length,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
  };
}

function isTextMime(mimeType) {
  return TEXT_MIMES.has(mimeType);
}

function textPreview(buffer, limit = 4000) {
  const text = buffer.toString('utf8');
  return {
    kind: 'text',
    content: text.slice(0, limit),
    truncated: text.length > limit,
    limit,
  };
}

module.exports = {
  MIME_RULES,
  TEXT_MIMES,
  validateUpload,
  sanitiseFilename,
  isTextMime,
  textPreview,
};
