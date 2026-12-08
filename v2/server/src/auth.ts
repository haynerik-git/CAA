import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { execute, query } from './db.js';

export const COOKIE = 'caa_session';

// ---------------------------------------------------------------------------
// Mots de passe
// Les comptes Symfony existants sont en bcrypt ($2y$). On les vérifie tels quels,
// puis on les re-chiffre en argon2id à la première connexion réussie :
// personne n'a à changer de mot de passe.
// ---------------------------------------------------------------------------
export function hashSecret(plain: string): Promise<string> {
  return argonHash(plain); // argon2id, paramètres par défaut recommandés
}

export async function verifySecret(stored: string, plain: string): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (stored.startsWith('$argon2')) {
    return { ok: await argonVerify(stored, plain), needsRehash: false };
  }
  if (/^\$2[aby]\$/.test(stored)) {
    // $2y$ (PHP) et $2b$ sont le même algorithme ; bcryptjs attend $2a$/$2b$.
    const ok = await bcrypt.compare(plain, stored.replace(/^\$2y\$/, '$2b$'));
    return { ok, needsRehash: ok };
  }
  return { ok: false, needsRehash: false };
}

// ---------------------------------------------------------------------------
// Limite de tentatives (en mémoire : suffisant pour un seul serveur)
// 10 essais par 15 minutes et par couple (adresse IP, identifiant).
// ---------------------------------------------------------------------------
const attempts = new Map<string, { n: number; until: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

export function tooManyAttempts(key: string): boolean {
  const a = attempts.get(key);
  return !!a && a.until > Date.now() && a.n >= MAX_ATTEMPTS;
}
export function recordFailure(key: string): void {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || a.until < now) attempts.set(key, { n: 1, until: now + WINDOW_MS });
  else a.n++;
}
export function clearFailures(key: string): void {
  attempts.delete(key);
}

// ---------------------------------------------------------------------------
// Sessions : jeton aléatoire dans un cookie httpOnly, seule son empreinte
// SHA-256 est stockée en base.
// ---------------------------------------------------------------------------
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export type SessionKind = 'user' | 'device';

export async function createSession(
  reply: FastifyReply,
  req: FastifyRequest,
  kind: SessionKind,
  ids: { userId?: number | null; profileId?: number | null },
): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  const days = kind === 'device' ? config.deviceSessionDays : config.userSessionDays;
  await execute(
    `INSERT INTO app_session (token_hash, kind, user_id, profile_id, user_agent, last_seen, expires_at)
     VALUES (?, ?, ?, ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? DAY))`,
    [sha256(token), kind, ids.userId ?? null, ids.profileId ?? null, String(req.headers['user-agent'] ?? '').slice(0, 255), days],
  );
  reply.setCookie(COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.production,
    maxAge: days * 24 * 3600,
  });
}

export async function destroySession(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const token = req.cookies[COOKIE];
  if (token) await execute('DELETE FROM app_session WHERE token_hash = ?', [sha256(token)]);
  reply.clearCookie(COOKIE, { path: '/' });
}

export interface Auth {
  sessionId: number;
  kind: SessionKind;
  /** Adulte connecté (null pour une tablette reliée) */
  user: { id: number; login: string; pseudo: string | null; email: string; langId: number } | null;
  /** Pour une tablette : le seul profil auquel elle a accès */
  deviceProfileId: number | null;
}

/** Lit la session du cookie ; null si absente ou expirée. */
export async function readAuth(req: FastifyRequest): Promise<Auth | null> {
  const token = req.cookies[COOKIE];
  if (!token) return null;
  const rows = await query<{
    id: number; kind: SessionKind; profile_id: number | null;
    uid: number | null; login: string | null; pseudo: string | null; email: string | null; lang_id: number | null;
  }>(
    `SELECT s.id, s.kind, s.profile_id, u.id AS uid, u.login, u.pseudo, u.email, u.lang_id
       FROM app_session s LEFT JOIN \`user\` u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > NOW()`,
    [sha256(token)],
  );
  const r = rows[0];
  if (!r) return null;
  // Mise à jour « vu pour la dernière fois », sans attendre.
  void execute('UPDATE app_session SET last_seen = NOW() WHERE id = ?', [r.id]).catch(() => {});
  return {
    sessionId: r.id,
    kind: r.kind,
    user: r.uid ? { id: r.uid, login: r.login!, pseudo: r.pseudo, email: r.email!, langId: r.lang_id! } : null,
    deviceProfileId: r.kind === 'device' ? r.profile_id : null,
  };
}

// ---------------------------------------------------------------------------
// Droits sur un profil
// ---------------------------------------------------------------------------
export type Role = 'device' | 'viewer' | 'editor' | 'owner';
const RANK: Record<Role, number> = { device: 0, viewer: 1, editor: 2, owner: 3 };

/** Rôle effectif de la session sur le profil, ou null si aucun accès. */
export async function roleOn(auth: Auth, profileId: number): Promise<Role | null> {
  if (auth.kind === 'device') return auth.deviceProfileId === profileId ? 'device' : null;
  if (!auth.user) return null;
  const rows = await query<{ role: Role }>(
    'SELECT role FROM profile_member WHERE profile_id = ? AND user_id = ?',
    [profileId, auth.user.id],
  );
  return rows[0]?.role ?? null;
}

export function atLeast(role: Role | null, min: Role): boolean {
  return role !== null && RANK[role] >= RANK[min];
}

/** Erreur HTTP simple, convertie en réponse JSON par le gestionnaire d'erreurs. */
export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function requireAuth(req: FastifyRequest): Promise<Auth> {
  const auth = await readAuth(req);
  if (!auth) throw new HttpError(401, 'Connexion requise');
  return auth;
}

export async function requireRole(req: FastifyRequest, profileId: number, min: Role): Promise<{ auth: Auth; role: Role }> {
  const auth = await requireAuth(req);
  const role = await roleOn(auth, profileId);
  if (!atLeast(role, min)) throw new HttpError(403, 'Accès refusé à ce profil');
  return { auth, role: role! };
}

/**
 * Vérifie le PIN s'il existe. Renvoie true si un PIN est défini.
 * Un PIN de 4 chiffres se devine vite : mêmes limites que la connexion
 * (10 essais par 15 minutes et par appareil).
 */
export async function checkPin(profileId: number, pin: string | undefined, key: string): Promise<boolean> {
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

/**
 * Droit de MODIFIER le tableau du profil : adulte « editor » ou « owner »,
 * ou tablette / « viewer » avec le code PIN du mode aidant (en-tête x-aide-pin).
 */
export async function requireEditor(req: FastifyRequest, profileId: number): Promise<{ auth: Auth; role: Role }> {
  const r = await requireRole(req, profileId, 'device');
  if (!atLeast(r.role, 'editor')) {
    const pin = req.headers['x-aide-pin'];
    await checkPin(profileId, typeof pin === 'string' ? pin : undefined, `pin|${profileId}|${req.ip}`);
  }
  return r;
}

/** Administrateur de l'application : compte adulte dont l'e-mail ou l'identifiant est dans ADMINS. */
export function isAdmin(auth: Auth | null): boolean {
  if (!auth?.user) return false;
  return config.admins.includes(auth.user.email.toLowerCase()) || config.admins.includes(auth.user.login.toLowerCase());
}
export async function requireAdmin(req: FastifyRequest): Promise<Auth> {
  const auth = await requireAuth(req);
  if (!isAdmin(auth)) throw new HttpError(403, 'Réservé à l\'administrateur');
  return auth;
}
