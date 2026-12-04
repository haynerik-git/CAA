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

const env = (n: string) => process.env[n] || undefined;
const region = process.env.AZURE_SPEECH_REGION ?? 'westeurope';
/**
 * Voix par défaut : [voix, hauteur en %]. Azure a des voix d'enfant surtout féminines
 * (ex. fr-FR-EloiseNeural) ; pour un garçon, sans voix d'enfant masculine connue dans la
 * langue, une voix d'homme un peu plus aiguë. À ajuster dans le mode aidant.
 */
const VOICE_DEFAULTS: Record<string, { locale: string; fille: [string, number]; garcon: [string, number] }> = {
  fr: { locale: 'fr-FR', fille: ['fr-FR-EloiseNeural', 0], garcon: ['fr-FR-HenriNeural', 15] },
  es: { locale: 'es-ES', fille: ['es-ES-ElviraNeural', 10], garcon: ['es-ES-AlvaroNeural', 15] },
  en: { locale: 'en-GB', fille: ['en-GB-MaisieNeural', 0], garcon: ['en-GB-RyanNeural', 15] },
  ca: { locale: 'ca-ES', fille: ['ca-ES-JoanaNeural', 10], garcon: ['ca-ES-EnricNeural', 15] },
  de: { locale: 'de-DE', fille: ['de-DE-GiselaNeural', 0], garcon: ['de-DE-ConradNeural', 15] },
};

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
  /**
   * Application Android (Trusted Web Activity, dossier v2/android) : identifiant et empreinte(s)
   * SHA-256 de sa clé de signature, affichés par android/build-apk.sh. Publiés dans
   * /.well-known/assetlinks.json : l'application s'ouvre alors sans barre d'adresse.
   */
  android: {
    appId: process.env.ANDROID_APP_ID || null,
    sha256: (process.env.ANDROID_CERT_SHA256 ?? '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
  },
  /** Voix générées (cache disque) */
  ttsDir: abs(process.env.TTS_DIR ?? './cache/tts'),
  /**
   * Voix Azure (facultatif) : AZURE_SPEECH_KEY + AZURE_SPEECH_REGION.
   * Voix par défaut par langue et par sexe de l'enfant, modifiables :
   * AZURE_VOICE_FR_FILLE=fr-FR-EloiseNeural, AZURE_VOICE_FR_GARCON=…, AZURE_PITCH_FR_GARCON=10 (en %).
   * Chaque profil peut aussi choisir une autre voix de la langue dans le mode aidant.
   */
  azure: {
    key: process.env.AZURE_SPEECH_KEY || null,
    url: process.env.AZURE_TTS_URL ?? `https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`,
    voicesUrl: process.env.AZURE_VOICES_URL ?? `https://${region}.tts.speech.microsoft.com/cognitiveservices/voices/list`,
    format: process.env.AZURE_TTS_FORMAT ?? 'audio-24khz-48kbitrate-mono-mp3',
    maxPerHour: Number(process.env.AZURE_TTS_MAX_PER_HOUR ?? 2000),
    /** Offre gratuite Azure : 20 demandes par minute ; on reste en dessous. */
    perMinute: Number(process.env.AZURE_TTS_PER_MINUTE ?? 18),
    voices: Object.fromEntries(
      Object.entries(VOICE_DEFAULTS).map(([l, d]) => [l, {
        locale: d.locale,
        fille: { voice: env(`AZURE_VOICE_${l.toUpperCase()}_FILLE`) ?? env(`AZURE_VOICE_${l.toUpperCase()}`) ?? d.fille[0], pitch: Number(env(`AZURE_PITCH_${l.toUpperCase()}_FILLE`) ?? d.fille[1]) },
        garcon: { voice: env(`AZURE_VOICE_${l.toUpperCase()}_GARCON`) ?? d.garcon[0], pitch: Number(env(`AZURE_PITCH_${l.toUpperCase()}_GARCON`) ?? d.garcon[1]) },
      }]),
    ) as Record<string, { locale: string; fille: { voice: string; pitch: number }; garcon: { voice: string; pitch: number } }>,
  },

  /** Durée d'une session adulte */
  userSessionDays: 30,
  /** Durée d'une tablette reliée à un profil */
  deviceSessionDays: 365,
};

// Les images envoyées doivent être servies : on ajoute leur dossier s'il manque.
if (!config.imagesDirs.includes(config.uploadDir)) config.imagesDirs.push(config.uploadDir);
