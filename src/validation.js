'use strict';

const { z } = require('zod');

const emailSchema = z
  .string({ required_error: 'Email is required' })
  .trim()
  .toLowerCase()
  .min(3, 'Email is too short')
  .max(254, 'Email is too long')
  .email('Enter a valid email address');

const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine((value) => /[A-Za-z]/.test(value), 'Password must contain a letter')
  .refine((value) => /[0-9]/.test(value), 'Password must contain a number')
  .refine(
    (value) => !/^(password|passw0rd|qwerty|letmein|trustvault)/i.test(value),
    'Password is too predictable'
  );

const registerSchema = z.object({
  name: z
    .string({ required_error: 'Name is required' })
    .trim()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must be at most 80 characters'),
  email: emailSchema,
  password: passwordSchema,
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string({ required_error: 'Password is required' }).min(1).max(128),
});

const otpCodeSchema = z
  .string({ required_error: 'Verification code is required' })
  .trim()
  .regex(/^\d{6}$/, 'Enter the 6-digit code');

const forgotPasswordSchema = z.object({
  email: emailSchema,
});

const resetPasswordSchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
  password: passwordSchema,
});

const verifyEmailSchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
});

const permissionSchema = z.enum(['VIEW', 'DOWNLOAD'], {
  errorMap: () => ({ message: 'Permission must be VIEW or DOWNLOAD' }),
});

const createShareSchema = z.object({
  email: emailSchema,
  permission: permissionSchema,
});

const updateShareSchema = z.object({
  permission: permissionSchema,
});

const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const auditQuerySchema = paginationSchema.extend({
  action: z.string().trim().min(1).max(64).optional(),
  actorId: z.string().uuid().optional(),
  documentId: z.string().uuid().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

const uuidSchema = z.string().uuid();

module.exports = {
  emailSchema,
  passwordSchema,
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  createShareSchema,
  updateShareSchema,
  paginationSchema,
  auditQuerySchema,
  uuidSchema,
};
