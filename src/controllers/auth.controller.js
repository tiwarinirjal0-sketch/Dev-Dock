import UserModel from '../model/User.model.js';
import jwt from 'jsonwebtoken';
import { hashPassword, comparePassword } from '../utils/helper.js';
import {
    ConflictError,
    ValidationError,
    AuthenticationError,
    NotFoundError,
} from '../error/App.error.js';

export async function register(req, res) {
    const { username, password, email, profile } = req.body;

    if (!username || !password || !email) {
        throw new ValidationError('Username, password, and email are required', [
            ...(!username ? [{ field: 'username', message: 'Username is required' }] : []),
            ...(!password ? [{ field: 'password', message: 'Password is required' }] : []),
            ...(!email ? [{ field: 'email', message: 'Email is required' }] : []),
        ]);
    }

    if (await UserModel.findOne({ username })) throw new ConflictError('Username already exists', { field: 'username' });
    if (await UserModel.findOne({ email })) throw new ConflictError('Email already registered', { field: 'email' });

    const hashedPassword = await hashPassword(password);
    await new UserModel({ username, password: hashedPassword, profile: profile || '', email }).save();

    return res.status(201).send({ success: true, msg: 'User Registered Successfully.' });
}

export async function login(req, res) {
    const { username, password } = req.body;

    const user = await UserModel.findOne({ username });
    if (!user) throw new AuthenticationError('Invalid username or password');

    const isMatch = await comparePassword(password, user.password);
    if (!isMatch) throw new AuthenticationError('Invalid username or password');

    const token = jwt.sign(
        { userId: user._id, username: user.username },
        process.env.JWT_SECRET_KEY,
        { expiresIn: '7d' },
    );

    return res.status(200).send({ success: true, msg: 'Login Successful', token });
}

export async function getUser(req, res) {
    const { username } = req.params;
    const user = await UserModel.findOne({ username }).select('-password');
    if (!user) throw new NotFoundError('User');
    return res.status(200).send({ success: true, data: user });
}

export async function updateUser(req, res) {
    const { profile, email } = req.body;
    const userId = req.user.userId;
    const user = await UserModel.findByIdAndUpdate(
        userId,
        { profile, email },
        { new: true, runValidators: true, projection: '-password' },
    );
    if (!user) throw new NotFoundError('User');
    return res.status(200).send({ success: true, msg: 'User Updated Successfully', data: user });
}
