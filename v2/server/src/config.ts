import 'dotenv/config';
import path from 'node:path';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variable d'environnement manquante : ${name} (voir .env.example)`);
  return v;
}

const root = process.cwd();
const abs = (p: string) => (path.isAbsolute(p) ? p : path.resolve(root, p));

const imagesDirs = (process.env.IMAGES_DIRS ?? '../../public/img,../../assets/images')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map(abs);

export const config = {
  databaseUrl: required('DATABASE_URL'),
  port: Number(process.env.PORT ?? 3000),
  production: process.env.NODE_ENV === 'production',
  imagesDirs,
  webDir: abs(process.env.WEB_DIR ?? '../prototype'),
  /** Où enregistrer les images des nouveaux mots (servies par /media/, comme les images Symfony) */
  uploadDir: abs(process.env.UPLOAD_DIR ?? '../../assets/images'),
  /** Banque de pictogrammes ARASAAC (modifiable pour les tests) */
  arasaacApi: process.env.ARASAAC_API ?? 'https://api.arasaac.org/v1',
  arasaacStatic: process.env.ARASAAC_STATIC ?? 'https://static.arasaac.org',
  /** Voix générées (cache disque) */
  ttsDir: abs(process.env.TTS_DIR ?? './cache/tts'),
  /**
   * Voix d'enfant Azure (facultatif) : AZURE_SPEECH_KEY + AZURE_SPEECH_REGION.
   * Voix par langue : AZURE_VOICE_FR=fr-FR-EloiseNeural, etc. (liste des voix sur le portail Azure).
   */
  azure: {
    key: process.env.AZURE_SPEECH_KEY || null,
    url: process.env.AZURE_TTS_URL ?? `https://${process.env.AZURE_SPEECH_REGION ?? 'westeurope'}.tts.speech.microsoft.com/cognitiveservices/v1`,
    format: process.env.AZURE_TTS_FORMAT ?? 'audio-24khz-48kbitrate-mono-mp3',
    maxPerHour: Number(process.env.AZURE_TTS_MAX_PER_HOUR ?? 2000),
    voices: Object.fromEntries(
      Object.entries({ fr: ['fr-FR', 'fr-FR-EloiseNeural'], es: ['es-ES', 'es-ES-ElviraNeural'], en: ['en-GB', 'en-GB-MaisieNeural'], ca: ['ca-ES', 'ca-ES-JoanaNeural'], de: ['de-DE', 'de-DE-GiselaNeural'] })
        .map(([l, [locale, voice]]) => [l, { locale, voice: process.env[`AZURE_VOICE_${l.toUpperCase()}`] || voice }]),
    ) as Record<string, { locale: string; voice: string }>,
  },
  /** Durée d'une session adulte */
  userSessionDays: 30,
  /** Durée d'une tablette reliée à un profil */
  deviceSessionDays: 365,
};

// Les images envoyées doivent être servies : on ajoute leur dossier s'il manque.
if (!config.imagesDirs.includes(config.uploadDir)) config.imagesDirs.push(config.uploadDir);
