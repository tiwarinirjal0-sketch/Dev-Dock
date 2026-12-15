import { Router } from 'express';
import { register, login, getUser, updateUser } from '../controllers/auth.controller.js';
import { auth, verifyUser, localVariables } from '../middleware/auth.middleware.js';
import { requireAuth } from '../middleware/deployment.auth.js';

const router = Router();

router.post('/register', register);
router.post('/login', verifyUser, login);
router.get('/user/:username', auth, getUser);
router.put('/update', requireAuth, updateUser);

export default router;
