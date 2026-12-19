import AppError from './App.error.js';

export default class DatabaseError extends AppError {
    constructor(message = 'Database operation failed', cause) {
        super(message, {
            statusCode: 503,
            code: 'DATABASE_ERROR',
            cause,
        });
    }
}

export { DatabaseError };