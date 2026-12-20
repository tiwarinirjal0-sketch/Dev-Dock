import jwt from 'jsonwebtoken';
import UserModel from '../model/User.model.js';
import { AuthenticationError } from '../error/App.error.js';

export async function auth(req, res, next) {
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new AuthenticationError('Authentication required');

    try {
        const token = authorization.split(' ')[1];
        const decoded = jwt.verify(token, process.env.JWT_SECRET_KEY, { algorithms: ['HS256'] });
        req.user = decoded;
        next();
    } catch (error) {
        throw new AuthenticationError('Invalid or expired access token', error);
    }
}

export async function verifyUser(req, res, next) {
    const { username } = req.method === 'GET' ? req.query : req.body;
    if (!username) throw new AuthenticationError('Username is required');

    const user = await UserModel.findOne({ username });
    if (!user) throw new AuthenticationError('Invalid username or password');
    next();
}

export async function localVariables(req, res, next) {
    req.app.locals = { OTP: null, resetSession: false };
    next();
}
