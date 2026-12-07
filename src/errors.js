'use strict';

class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const errors = {
  badRequest: (message = 'Invalid request', details) =>
    new AppError(400, 'BAD_REQUEST', message, details),
  unauthorized: (message = 'Authentication required') =>
    new AppError(401, 'UNAUTHORIZED', message),
  forbidden: (message = 'You do not have permission to do that') =>
    new AppError(403, 'FORBIDDEN', message),
  notFound: (message = 'Not found') => new AppError(404, 'NOT_FOUND', message),
  conflict: (message = 'Conflict') => new AppError(409, 'CONFLICT', message),
  tooMany: (message = 'Too many requests') => new AppError(429, 'TOO_MANY_REQUESTS', message),
  payloadTooLarge: (message = 'File is too large') =>
    new AppError(413, 'PAYLOAD_TOO_LARGE', message),
  internal: (message = 'Something went wrong') =>
    new AppError(500, 'INTERNAL_ERROR', message),
};

/**
 * Wraps async route handlers so rejected promises reach the error middleware.
 */
function asyncHandler(handler) {
  return function wrapped(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

module.exports = { AppError, errors, asyncHandler };
