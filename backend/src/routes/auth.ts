import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { DbClient } from '../db/client';
import { UserRole } from '../domain/stateMachine';
import { requireAuth, signToken } from '../middleware/auth';

interface UserRow {
  id: number;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  company: string;
}

export function createAuthRouter(db: DbClient): Router {
  const router = Router();

  router.get('/demo-users', async (_req, res, next) => {
    try {
      const users = await db.query<Omit<UserRow, 'password_hash'>>(
        'SELECT id, name, email, role, company FROM users ORDER BY id ASC'
      );
      res.json({ users });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', async (req, res, next) => {
    try {
      const schema = z.object({
        email: z.string().email(),
        password: z.string().min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Valid email and password are required.' });
        return;
      }

      const user = await db.get<UserRow>('SELECT * FROM users WHERE email = ?', [
        parsed.data.email.trim().toLowerCase(),
      ]);
      if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const authUser = {
        id: Number(user.id),
        name: user.name,
        email: user.email,
        role: user.role,
        company: user.company,
      };
      const token = signToken(authUser);
      res.json({ token, user: authUser });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
