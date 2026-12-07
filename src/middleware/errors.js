'use strict';

const { ZodError } = require('zod');
const multer = require('multer');
const { Prisma } = require('@prisma/client');
const { AppError } = require('../errors');
const config = require('../config');

function errorHandler(error, req, res, next) { // eslint-disable-line no-unused-vars
  if (res.headersSent) return;

  if (error instanceof AppError) {
    return res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        requestId: req.id,
      },
    });
  }

  if (error instanceof ZodError) {
    return res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are invalid',
        details: error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
        requestId: req.id,
      },
    });
  }

  if (error instanceof multer.MulterError) {
    const isSize = error.code === 'LIMIT_FILE_SIZE';
    return res.status(isSize ? 413 : 400).json({
      error: {
        code: isSize ? 'PAYLOAD_TOO_LARGE' : 'UPLOAD_ERROR',
        message: isSize
          ? `File exceeds the ${Math.floor(config.upload.maxBytes / (1024 * 1024))} MB limit`
          : error.message,
        requestId: req.id,
      },
    });
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === 'P2002') {
      return res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'That record already exists',
          requestId: req.id,
        },
      });
    }
    if (error.code === 'P2025') {
      return res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Not found', requestId: req.id },
      });
    }
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({
      error: { code: 'INVALID_JSON', message: 'Malformed JSON body', requestId: req.id },
    });
  }

  // eslint-disable-next-line no-console
  console.error(
    JSON.stringify({
      level: 'error',
      requestId: req.id,
      message: error.message,
      stack: config.isProduction ? undefined : error.stack,
    })
  );

  return res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong',
      requestId: req.id,
    },
  });
}

function notFoundHandler(req, res) {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: 'Route not found', requestId: req.id },
  });
}

module.exports = { errorHandler, notFoundHandler };
