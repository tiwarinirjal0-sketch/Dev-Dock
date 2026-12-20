import jwt from 'jsonwebtoken';
import { AuthenticationError } from '../error/App.error.js';

export function requireAuth(req, res, next) {
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) {
    throw new AuthenticationError('Authentication required');
  }

  try {
    const token = authorization.split(' ')[1];
    req.user = jwt.verify(token, process.env.JWT_SECRET_KEY, { algorithms: ['HS256'] });
    next();
  } catch (error) {
    throw new AuthenticationError('Invalid or expired access token', error);
  }
}