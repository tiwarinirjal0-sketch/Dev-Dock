export default class AppError extends Error {
    constructor(message, {
        statusCode = 500,
        code = 'INTERNAL_ERROR',
        cause
    } = {}) {
        super(message, { cause });

        this.name = this.constructor.name;
        this.statusCode = statusCode;
        this.code = code;
        this.isOperational = true;

        Error.captureStackTrace(this, this.constructor);
    }
}