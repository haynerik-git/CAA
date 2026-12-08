import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashSecret, HttpError, requireAdmin } from '../auth.js';
import { execute, query } from '../db.js';

/**
 * Gestion des comptes adultes, réservée à l'administrateur de l'application (ADMINS dans le .env) :
 * liste, création, modification, mot de passe, accès aux profils, blocage, suppression.
 *
 * Un compte bloqué garde ses pictos et ses pages : son mot de passe est précédé de « ! », ce qui
 * empêche toute connexion (aucun hachage ne commence ainsi), et ses sessions sont fermées.
 */
const userId = (req: FastifyRequest) => z.coerce.number().int().positive().parse((req.params as { id: string }).id);
const Login = z.string().trim().min(2, 'Identifiant trop court').max(100).regex(/^[^\s@]+$/, 'Identifiant sans espace ni @');
const Email = z.string().trim().toLowerCase().email('Adresse e-mail invalide').max(180);
const Password = z.string().min(10, 'Mot de passe : 10 caractères minimum').max(200);
const Pseudo = z.string().trim().max(100).nullable().optional();
const Lang = z.enum(['fr', 'es', 'ca']).optional();
const ProfileRole = z.enum(['owner', 'editor', 'viewer', 'device']).nullable();

async function langId(name: string | undefined): Promise<number | undefined> {
  if (!name) return undefined;
  const r = await query<{ id: number }>('SELECT id FROM lang WHERE name = ?', [name]);
  return r[0]?.id;
}

/** Identifiant ou e-mail déjà pris par un autre compte ? */
async function checkFree(login: string | undefined, email: string | undefined, except = 0): Promise<void> {
  if (login) {
    const r = await query('SELECT id FROM `user` WHERE (login = ? OR email = ?) AND id <> ?', [login, login, except]);
    if (r.length) throw new HttpError(409, 'Cet identifiant est déjà utilisé');
  }
  if (email) {
    const r = await query('SELECT id FROM `user` WHERE (email = ? OR login = ?) AND id <> ?', [email, email, except]);
    if (r.length) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée');
  }
}

async function exists(id: number): Promise<{ password: string }> {
  const r = await query<{ password: string }>('SELECT password FROM `user` WHERE id = ?', [id]);
  if (!r[0]) throw new HttpError(404, 'Compte introuvable');
  return r[0];
}

/** Profils dont ce compte est le seul propriétaire (ils resteraient sans propriétaire). */
async function soleOwnerOf(uid: number, profileId?: number): Promise<string[]> {
  const rows = await query<{ name: string }>(
    `SELECT p.name FROM profile_member m JOIN profile p ON p.id = m.profile_id
      WHERE m.user_id = ? AND m.role = 'owner' ${profileId ? 'AND m.profile_id = ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM profile_member o WHERE o.profile_id = m.profile_id AND o.role = 'owner' AND o.user_id <> m.user_id)`,
    profileId ? [uid, profileId] : [uid],
  );
  return rows.map((r) => r.name);
}

export async function userRoutes(app: FastifyInstance): Promise<void> {
  /** Tous les comptes, leurs profils et leurs connexions. */
  app.get('/api/admin/users', async (req) => {
    const auth = await requireAdmin(req);
    const users = await query<{
      id: number; login: string; pseudo: string | null; email: string; lang: string | null; password: string;
      sessions: number; lastSeen: string | null;
    }>(
      `SELECT u.id, u.login, u.pseudo, u.email, l.name AS lang, u.password,
              (SELECT COUNT(*) FROM app_session s WHERE s.user_id = u.id AND s.expires_at > NOW()) AS sessions,
              (SELECT MAX(s.last_seen) FROM app_session s WHERE s.user_id = u.id) AS lastSeen
         FROM \`user\` u LEFT JOIN lang l ON l.id = u.lang_id ORDER BY u.login`,
    );
    const members = await query<{ user_id: number; profile_id: number; role: string }>('SELECT user_id, profile_id, role FROM profile_member');
    const profiles = await query<{ id: number; name: string }>('SELECT id, name FROM profile ORDER BY name');
    return {
      me: auth.user!.id,
      profiles,
      users: users.map(({ password, ...u }) => ({
        ...u,
        sessions: Number(u.sessions),
        blocked: password.startsWith('!'),
        roles: Object.fromEntries(members.filter((m) => m.user_id === u.id).map((m) => [m.profile_id, m.role])),
      })),
    };
  });

  /** Nouveau compte adulte. */
  app.post('/api/admin/users', async (req) => {
    await requireAdmin(req);
    const b = z.object({ login: Login, email: Email, pseudo: Pseudo, password: Password, lang: Lang }).parse(req.body);
    await checkFree(b.login, b.email);
    const lid = (await langId(b.lang)) ?? 1;
    const r = await execute(
      "INSERT INTO `user` (lang_id, login, password, pseudo, email, roles) VALUES (?, ?, ?, ?, ?, '[]')",
      [lid, b.login, await hashSecret(b.password), b.pseudo || null, b.email],
    );
    return { ok: true, id: r.insertId };
  });

  /** Modifie un compte ; un nouveau mot de passe ferme toutes ses sessions. */
  app.patch('/api/admin/users/:id', async (req) => {
    await requireAdmin(req);
    const id = userId(req);
    const old = await exists(id);
    const b = z.object({ login: Login.optional(), email: Email.optional(), pseudo: Pseudo, password: Password.optional(), lang: Lang }).parse(req.body);
    await checkFree(b.login, b.email, id);
    const set: string[] = [], val: unknown[] = [];
    if (b.login) { set.push('login = ?'); val.push(b.login); }
    if (b.email) { set.push('email = ?'); val.push(b.email); }
    if (b.pseudo !== undefined) { set.push('pseudo = ?'); val.push(b.pseudo || null); }
    const lid = await langId(b.lang); if (lid) { set.push('lang_id = ?'); val.push(lid); }
    if (b.password) { set.push('password = ?'); val.push((old.password.startsWith('!') ? '!' : '') + await hashSecret(b.password)); }
    if (set.length) await execute(`UPDATE \`user\` SET ${set.join(', ')} WHERE id = ?`, [...val, id]);
    if (b.password) await execute('DELETE FROM app_session WHERE user_id = ?', [id]);
    return { ok: true };
  });

  /** Accès d'un compte à un profil : propriétaire, modification, lecture, ou aucun (null). */
  app.put('/api/admin/users/:id/profiles/:profileId', async (req) => {
    await requireAdmin(req);
    const id = userId(req);
    const pid = z.coerce.number().int().positive().parse((req.params as { profileId: string }).profileId);
    await exists(id);
    const { role } = z.object({ role: ProfileRole }).parse(req.body);
    if (!(await query('SELECT id FROM profile WHERE id = ?', [pid])).length) throw new HttpError(404, 'Profil introuvable');
    if (role !== 'owner' && (await soleOwnerOf(id, pid)).length) throw new HttpError(400, 'Le profil doit garder au moins un propriétaire');
    if (role === null) await execute('DELETE FROM profile_member WHERE profile_id = ? AND user_id = ?', [pid, id]);
    else await execute(
      'INSERT INTO profile_member (profile_id, user_id, role) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE role = VALUES(role)',
      [pid, id, role],
    );
    return { ok: true };
  });

  /** Bloque (ou débloque) un compte : plus de connexion possible, ses données restent. */
  app.post('/api/admin/users/:id/block', async (req) => {
    const auth = await requireAdmin(req);
    const id = userId(req);
    const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
    if (id === auth.user!.id) throw new HttpError(400, 'Vous ne pouvez pas bloquer votre propre compte');
    const { password } = await exists(id);
    const next = blocked ? (password.startsWith('!') ? password : '!' + password) : password.replace(/^!+/, '');
    await execute('UPDATE `user` SET password = ? WHERE id = ?', [next, id]);
    if (blocked) await execute('DELETE FROM app_session WHERE user_id = ?', [id]);
    return { ok: true };
  });

  /** Ferme toutes les sessions du compte (téléphone perdu…). Les tablettes reliées ne sont pas touchées. */
  app.post('/api/admin/users/:id/logout', async (req) => {
    const auth = await requireAdmin(req);
    const id = userId(req);
    await exists(id);
    if (id === auth.user!.id) await execute('DELETE FROM app_session WHERE user_id = ? AND id <> ?', [id, auth.sessionId]);
    else await execute('DELETE FROM app_session WHERE user_id = ?', [id]);
    return { ok: true };
  });

  /** Supprime un compte qui n'a rien créé ; sinon, il faut le bloquer. */
  app.delete('/api/admin/users/:id', async (req) => {
    const auth = await requireAdmin(req);
    const id = userId(req);
    if (id === auth.user!.id) throw new HttpError(400, 'Vous ne pouvez pas supprimer votre propre compte');
    await exists(id);
    const sole = await soleOwnerOf(id);
    if (sole.length) throw new HttpError(400, `Seul propriétaire de : ${sole.join(', ')}. Donnez d'abord ce profil à quelqu'un d'autre.`);
    const [c] = await query<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM word WHERE user_id = ?) + (SELECT COUNT(*) FROM page WHERE user_id = ?)
            + (SELECT COUNT(*) FROM sentences WHERE user_id = ?) + (SELECT COUNT(*) FROM youtube WHERE user_id = ?)
            + (SELECT COUNT(*) FROM user_categories WHERE user_id_id = ?) AS n`,
      [id, id, id, id, id],
    );
    if (Number(c.n) > 0) throw new HttpError(409, `Ce compte a créé ${c.n} élément(s) (mots, pages, phrases…) : bloquez-le plutôt, ses créations restent.`);
    await execute('DELETE FROM app_session WHERE user_id = ?', [id]);
    await execute('DELETE FROM profile_member WHERE user_id = ?', [id]);
    await execute('DELETE FROM `user` WHERE id = ?', [id]);
    return { ok: true };
  });
}
