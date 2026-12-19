import multer from 'multer';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import AppError, {
  AuthenticationError,
  ConflictError,
  UploadError,
  ValidationError,
} from '../error/App.error.js';
import DatabaseError from '../error/Database.error.js';

function normalizeError(error) {
  if (error instanceof AppError) return error;

  if (error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
    return new AuthenticationError('Invalid or expired access token', error);
  }

  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Project archive exceeds the 50 MB upload limit'
      : 'Invalid project upload';
    return new UploadError(message, error);
  }

  if (error?.name === 'ValidationError' && error instanceof mongoose.Error.ValidationError) {
    const details = Object.values(error.errors).map((item) => ({
      field: item.path,
      message: item.message,
    }));
    return new ValidationError('Validation failed', details, error);
  }

  if (error?.name === 'CastError') {
    return new ValidationError(`Invalid ${error.path}: ${error.value}`);
  }

  if (error?.code === 11000) {
    const field = Object.keys(error.keyValue || {})[0] || 'field';
    return new ConflictError(`${field} already exists`, { field });
  }

  if (error?.name === 'MongoNetworkError' || error?.name === 'MongoServerSelectionError') {
    return new DatabaseError('Database is temporarily unavailable', error);
  }

  if (error instanceof mongoose.Error.MongooseError) {
    return new DatabaseError('Database operation failed', error);
  }

  return new AppError(
    process.env.NODE_ENV === 'production' ? 'An unexpected error occurred' : error?.message,
    { code: 'INTERNAL_ERROR', statusCode: 500, cause: error, isOperational: false },
  );
}

export function notFoundHandler(req, res, next) {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  });
}

export function errorHandler(error, req, res, next) {
  const normalized = normalizeError(error);
  const isProduction = process.env.NODE_ENV === 'production';

  if (!normalized.isOperational) {
    console.error(`[${req.method} ${req.originalUrl}]`, normalized);
  } else if (normalized.statusCode >= 500) {
    console.error(`[${normalized.code}]`, normalized.cause || normalized);
  }

  const response = {
    success: false,
    error: {
      code: normalized.code,
      message: normalized.message,
    },
  };

  if (normalized.details) response.error.details = normalized.details;

  if (!isProduction) {
    response.error.name = normalized.name;
    response.error.stack = normalized.stack;
    if (normalized.cause) response.error.cause = normalized.cause.message;
  }

  res.status(normalized.statusCode).json(response);
}
