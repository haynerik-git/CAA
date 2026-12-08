import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  clearFailures, createSession, destroySession, hashSecret, HttpError,
  isAdmin, readAuth, recordFailure, requireAuth, tooManyAttempts, verifySecret,
} from '../auth.js';
import { execute, query } from '../db.js';

const LoginBody = z.object({
  /** identifiant Symfony (login) ou adresse e-mail */
  login: z.string().trim().min(1).max(180),
  password: z.string().min(1).max(200),
});

export async function authRoutes(app: FastifyInstance): Promise<void> {
  /** Connexion d'un adulte (ou du compte tablette historique « loui »). */
  app.post('/api/auth/login', async (req, reply) => {
    const body = LoginBody.parse(req.body);
    const key = `${req.ip}|${body.login.toLowerCase()}`;
    if (tooManyAttempts(key)) throw new HttpError(429, 'Trop de tentatives. Réessayez dans 15 minutes.');

    const rows = await query<{ id: number; login: string; pseudo: string | null; password: string }>(
      'SELECT id, login, pseudo, password FROM `user` WHERE login = ? OR email = ? LIMIT 1',
      [body.login, body.login],
    );
    const user = rows[0];
    // Même message que le compte existe ou non (pas d'indice pour un attaquant).
    const check = user ? await verifySecret(user.password, body.password) : { ok: false, needsRehash: false };
    if (!user || !check.ok) {
      recordFailure(key);
      throw new HttpError(401, 'Identifiant ou mot de passe incorrect');
    }
    clearFailures(key);
    if (check.needsRehash) {
      await execute('UPDATE `user` SET password = ? WHERE id = ?', [await hashSecret(body.password), user.id]);
    }
    await createSession(reply, req, 'user', { userId: user.id });
    return { user: { id: user.id, login: user.login, pseudo: user.pseudo } };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    await destroySession(req, reply);
    return { ok: true };
  });

  /** Qui suis-je ? Adulte : ses profils et rôles. Tablette : son profil. */
  app.get('/api/me', async (req) => {
    const auth = await readAuth(req);
    if (!auth) return { authenticated: false };
    if (auth.kind === 'device') {
      const p = await query<{ id: number; name: string; pinSet: number }>(
        'SELECT id, name, pin_hash IS NOT NULL AS pinSet FROM profile WHERE id = ?',
        [auth.deviceProfileId],
      );
      return { authenticated: true, kind: 'device', profile: p[0] ? { ...p[0], pinSet: !!Number(p[0].pinSet) } : null };
    }
    const rows = await query<{ id: number; name: string; role: string; pinSet: number }>(
      `SELECT p.id, p.name, m.role, p.pin_hash IS NOT NULL AS pinSet FROM profile_member m JOIN profile p ON p.id = m.profile_id
        WHERE m.user_id = ? ORDER BY p.name`,
      [auth.user!.id],
    );
    const profiles = rows.map((r) => ({ ...r, pinSet: !!Number(r.pinSet) }));
    return { authenticated: true, kind: 'user', user: auth.user, profiles, admin: isAdmin(auth) };
  });

  /** Changement de mot de passe par l'adulte connecté. */
  app.post('/api/auth/password', async (req) => {
    const auth = await requireAuth(req);
    if (!auth.user) throw new HttpError(403, 'Réservé aux comptes adultes');
    const body = z.object({ current: z.string().min(1), next: z.string().min(10).max(200) }).parse(req.body);
    const rows = await query<{ password: string }>('SELECT password FROM `user` WHERE id = ?', [auth.user.id]);
    if (!rows[0] || !(await verifySecret(rows[0].password, body.current)).ok) {
      throw new HttpError(401, 'Mot de passe actuel incorrect');
    }
    await execute('UPDATE `user` SET password = ? WHERE id = ?', [await hashSecret(body.next), auth.user.id]);
    // Déconnecte les autres sessions de ce compte par sécurité.
    await execute('DELETE FROM app_session WHERE user_id = ? AND id <> ?', [auth.user.id, auth.sessionId]);
    return { ok: true };
  });
}
