import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { register, login, getUser, updateUser } from '../controllers/auth.controller.js';
import { auth, verifyUser } from '../middleware/auth.middleware.js';
import { requireAuth } from '../middleware/deployment.auth.js';

const router = Router();
const authLimiter = rateLimit({
	windowMs: 15 * 60 * 1000,
	limit: 10,
	standardHeaders: true,
	legacyHeaders: false,
	skipSuccessfulRequests: true,
	message: {
		success: false,
		error: { code: 'RATE_LIMITED', message: 'Too many authentication attempts. Try again later.' },
	},
});

router.post('/register', authLimiter, register);
router.post('/login', authLimiter, verifyUser, login);
router.get('/user/:username', auth, getUser);
router.put('/update', requireAuth, updateUser);

export default router;
