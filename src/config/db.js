import mongoose from 'mongoose';
import DatabaseError from '../error/Database.error.js';

export const connectDB = async () => {
    const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!uri) throw new DatabaseError('MongoDB connection string is not configured');

    try {
        await mongoose.connect(uri, {
            serverSelectionTimeoutMS: Number(process.env.MONGO_TIMEOUT_MS || 10000),
        });
        console.log('DB Connected');
    } catch (err) {
        throw new DatabaseError('Could not connect to MongoDB', err);
    }
}
