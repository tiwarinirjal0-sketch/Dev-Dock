import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import { connectDB } from './config/db.js';
import authRoute from './routes/auth.route.js';
import deploymentRoute from './routes/deployment.route.js'
import multer from 'multer';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { validateEnvironment } from './config/environment.js';
dotenv.config();

const app = express();
app.use(express.json());
app.use(cors());

const config = validateEnvironment();

app.use('/api/auth', authRoute);
app.use('/api/deployments', deploymentRoute)

app.use(notFoundHandler);
app.use(errorHandler);

async function start() {
    await connectDB();
    const server = app.listen(config.port, () => {
        console.log(`API listening on port ${config.port} (${process.env.NODE_ENV || 'development'})`);
    });

    const shutdown = (signal) => {
        console.log(`${signal} received; shutting down`);
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(1), 10000).unref();
    };
    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
    console.error('Startup failed:', error.message);
    process.exit(1);
});
