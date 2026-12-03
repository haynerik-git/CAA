import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  clearFailures, createSession, destroySession, hashSecret, HttpError, recordFailure, requireRole, tooManyAttempts, verifySecret,
} from '../auth.js';
import { buildBoard } from '../board.js';
import { execute, query } from '../db.js';

const profileId = (req: FastifyRequest) => z.coerce.number().int().positive().parse((req.params as { id: string }).id);
const Pin = z.string().regex(/^\d{4,8}$/, 'Le code PIN doit contenir 4 à 8 chiffres');

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  /** Le tableau de pictos complet du profil (pages, cases, libellés). */
  app.get('/api/profiles/:id/board', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'device');
    return buildBoard(id);
  });

  /** Réglages synchronisés entre les appareils du profil. */
  app.get('/api/profiles/:id/settings', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'device');
    const rows = await query<{ settings: unknown }>('SELECT settings FROM profile WHERE id = ?', [id]);
    const s = rows[0]?.settings;
    return { settings: typeof s === 'string' ? JSON.parse(s) : s ?? {} };
  });

  /**
   * Enregistre les réglages. Un adulte « editor » peut toujours le faire ;
   * une tablette seulement avec le code PIN du mode aidant.
   */
  app.put('/api/profiles/:id/settings', async (req) => {
    const id = profileId(req);
    const body = z.object({ settings: z.record(z.unknown()), pin: z.string().optional() }).parse(req.body);
    const { role } = await requireRole(req, id, 'device');
    if (role === 'device' || role === 'viewer') await checkPin(id, body.pin, `pin|${id}|${req.ip}`);
    await execute('UPDATE profile SET settings = ? WHERE id = ?', [JSON.stringify(body.settings), id]);
    return { ok: true };
  });

  /** Ouvre le mode aidant sur la tablette : vérifie le code PIN du profil. */
  app.post('/api/profiles/:id/unlock', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'device');
    const body = z.object({ pin: z.string().optional() }).parse(req.body ?? {});
    const pinSet = await checkPin(id, body.pin, `pin|${id}|${req.ip}`);
    return { ok: true, pinSet };
  });

  /** Définit ou change le code PIN du mode aidant (adulte « editor » minimum). */
  app.put('/api/profiles/:id/pin', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'editor');
    const { pin } = z.object({ pin: Pin }).parse(req.body);
    await execute('UPDATE profile SET pin_hash = ? WHERE id = ?', [await hashSecret(pin), id]);
    return { ok: true };
  });

  /**
   * Relie CETTE tablette au profil : l'adulte est déconnecté de l'appareil et la
   * tablette s'ouvrira désormais directement sur la grille de l'enfant, sans
   * mot de passe, pendant un an (révocable).
   */
  app.post('/api/profiles/:id/link-device', async (req, reply) => {
    const id = profileId(req);
    await requireRole(req, id, 'editor');
    await destroySession(req, reply);
    await createSession(reply, req, 'device', { profileId: id });
    return { ok: true };
  });

  /** Tablettes reliées au profil, et révocation (perte, vol…). */
  app.get('/api/profiles/:id/devices', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'editor');
    return query(
      `SELECT id, user_agent, created_at, last_seen, expires_at FROM app_session
        WHERE kind = 'device' AND profile_id = ? AND expires_at > NOW() ORDER BY last_seen DESC`,
      [id],
    );
  });
  app.delete('/api/profiles/:id/devices/:sessionId', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'editor');
    const sid = z.coerce.number().int().parse((req.params as { sessionId: string }).sessionId);
    await execute("DELETE FROM app_session WHERE id = ? AND kind = 'device' AND profile_id = ?", [sid, id]);
    return { ok: true };
  });

  /** Partage du profil avec d'autres adultes (propriétaire seulement). */
  app.get('/api/profiles/:id/members', async (req) => {
    const id = profileId(req);
    await requireRole(req, id, 'owner');
    return query(
      `SELECT u.id, u.login, u.pseudo, u.email, m.role FROM profile_member m JOIN \`user\` u ON u.id = m.user_id
        WHERE m.profile_id = ? ORDER BY FIELD(m.role,'owner','editor','viewer','device'), u.login`,
      [id],
    );
  });
  app.put('/api/profiles/:id/members', async (req) => {
    const id = profileId(req);
    const { auth } = await requireRole(req, id, 'owner');
    const body = z.object({ login: z.string().trim().min(1), role: z.enum(['owner', 'editor', 'viewer', 'device']) }).parse(req.body);
    const u = await query<{ id: number }>('SELECT id FROM `user` WHERE login = ? OR email = ? LIMIT 1', [body.login, body.login]);
    if (!u[0]) throw new HttpError(404, 'Aucun compte avec cet identifiant ou cet e-mail');
    if (u[0].id === auth.user?.id && body.role !== 'owner') await ensureAnotherOwner(id, auth.user.id);
    await execute(
      'INSERT INTO profile_member (profile_id, user_id, role) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE role = VALUES(role)',
      [id, u[0].id, body.role],
    );
    return { ok: true };
  });
  app.delete('/api/profiles/:id/members/:userId', async (req) => {
    const id = profileId(req);
    const { auth } = await requireRole(req, id, 'owner');
    const uid = z.coerce.number().int().parse((req.params as { userId: string }).userId);
    if (uid === auth.user?.id) await ensureAnotherOwner(id, uid);
    await execute('DELETE FROM profile_member WHERE profile_id = ? AND user_id = ?', [id, uid]);
    return { ok: true };
  });
}

/**
 * Vérifie le PIN s'il existe. Renvoie true si un PIN est défini.
 * Un PIN de 4 chiffres se devine vite : mêmes limites que la connexion
 * (10 essais par 15 minutes et par appareil).
 */
async function checkPin(profileId: number, pin: string | undefined, key: string): Promise<boolean> {
  const rows = await query<{ pin_hash: string | null }>('SELECT pin_hash FROM profile WHERE id = ?', [profileId]);
  const stored = rows[0]?.pin_hash;
  if (!stored) return false;
  if (tooManyAttempts(key)) throw new HttpError(429, 'Trop d\'essais. Réessayez dans 15 minutes.');
  if (!pin || !(await verifySecret(stored, pin)).ok) {
    recordFailure(key);
    throw new HttpError(403, 'Code PIN incorrect');
  }
  clearFailures(key);
  return true;
}

/** Un profil doit toujours garder au moins un propriétaire. */
async function ensureAnotherOwner(profileId: number, exceptUserId: number): Promise<void> {
  const rows = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM profile_member WHERE profile_id = ? AND role = 'owner' AND user_id <> ?",
    [profileId, exceptUserId],
  );
  if (!rows[0] || Number(rows[0].n) === 0) throw new HttpError(400, 'Le profil doit garder au moins un propriétaire');
}
