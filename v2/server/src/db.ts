import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  uri: config.databaseUrl,
  connectionLimit: 10,
  charset: 'utf8mb4',
  // Les dates restent des chaînes : pas de surprise de fuseau horaire.
  dateStrings: true,
});

/** Requête SELECT typée : renvoie toujours un tableau de lignes. */
export async function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const [rows] = await pool.query(sql, params);
  return rows as T[];
}

/** INSERT / UPDATE / DELETE : renvoie l'id inséré et le nombre de lignes touchées. */
export async function execute(sql: string, params: unknown[] = []): Promise<{ insertId: number; affectedRows: number }> {
  const [res] = await pool.execute(sql, params as never[]);
  const r = res as { insertId: number; affectedRows: number };
  return { insertId: r.insertId, affectedRows: r.affectedRows };
}
