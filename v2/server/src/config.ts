import 'dotenv/config';
import path from 'node:path';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variable d'environnement manquante : ${name} (voir .env.example)`);
  return v;
}

const root = process.cwd();
const abs = (p: string) => (path.isAbsolute(p) ? p : path.resolve(root, p));

export const config = {
  databaseUrl: required('DATABASE_URL'),
  port: Number(process.env.PORT ?? 3000),
  production: process.env.NODE_ENV === 'production',
  imagesDirs: (process.env.IMAGES_DIRS ?? '../../public/img,../../assets/images')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(abs),
  webDir: abs(process.env.WEB_DIR ?? '../prototype'),
  /** Durée d'une session adulte */
  userSessionDays: 30,
  /** Durée d'une tablette reliée à un profil */
  deviceSessionDays: 365,
};
