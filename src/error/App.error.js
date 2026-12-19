export default class AppError extends Error {
    constructor(message, {
        statusCode = 500,
        code = 'INTERNAL_ERROR',
        cause,
        details,
        isOperational = true,
    } = {}) {
        super(message, cause ? { cause } : undefined);

        this.name = this.constructor.name;
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
        this.isOperational = isOperational;

        if (Error.captureStackTrace) {
            Error.captureStackTrace(this, this.constructor);
        }
    }
}

export class ValidationError extends AppError {
    constructor(message = 'Invalid request', details, cause) {
        super(message, { statusCode: 400, code: 'VALIDATION_ERROR', details, cause });
    }
}

export class AuthenticationError extends AppError {
    constructor(message = 'Authentication required', cause) {
        super(message, { statusCode: 401, code: 'UNAUTHENTICATED', cause });
    }
}

export class AuthorizationError extends AppError {
    constructor(message = 'You do not have permission to perform this action', cause) {
        super(message, { statusCode: 403, code: 'FORBIDDEN', cause });
    }
}

export class NotFoundError extends AppError {
    constructor(resource = 'Resource') {
        super(`${resource} not found`, { statusCode: 404, code: 'NOT_FOUND' });
        this.resource = resource;
    }
}

export class ConflictError extends AppError {
    constructor(message = 'Resource already exists', details, cause) {
        super(message, { statusCode: 409, code: 'CONFLICT', details, cause });
    }
}

export class RateLimitError extends AppError {
    constructor(message = 'Too many requests') {
        super(message, { statusCode: 429, code: 'RATE_LIMITED' });
    }
}

export class DeploymentLimitError extends AppError {
    constructor(limit) {
        super(`Deployment limit reached: ${limit} active deployments allowed`, {
            statusCode: 429,
            code: 'DEPLOYMENT_LIMIT_REACHED',
        });
        this.limit = limit;
    }
}

export class UploadError extends AppError {
    constructor(message = 'Invalid project upload', cause) {
        super(message, { statusCode: 400, code: 'UPLOAD_ERROR', cause });
    }
}

export class DeploymentError extends AppError {
    constructor(message = 'Deployment failed', cause) {
        super(message, { statusCode: 500, code: 'DEPLOYMENT_FAILED', cause });
    }
}