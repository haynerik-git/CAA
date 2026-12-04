#!/usr/bin/env bash
# Construit l'APK de CAA Loui (Trusted Web Activity).
# Prérequis : Java 17 ou plus, kit Android (ANDROID_HOME), et android/caa.properties
# (copie de caa.properties.example avec l'adresse HTTPS du serveur).
set -euo pipefail
cd "$(dirname "$0")"

[ -f caa.properties ] || { echo "Créez caa.properties : cp caa.properties.example caa.properties, puis indiquez caa.url"; exit 1; }
if [ -z "${ANDROID_HOME:-}" ] && [ ! -f local.properties ]; then
  echo "Kit Android introuvable : définissez ANDROID_HOME (dossier du SDK Android), voir le README."; exit 1
fi
get() { { grep -E "^$1=" caa.properties || true; } | tail -1 | cut -d= -f2-; }

# Clé de signature : créée une seule fois. À SAUVEGARDER (keystore/ + caa.properties) :
# sans elle, les tablettes refuseront les mises à jour de l'application.
if [ -z "$(get caa.keystore)" ]; then
  mkdir -p keystore
  PASS=$(head -c 96 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | cut -c1-24)
  keytool -genkeypair -keystore keystore/caa-loui.jks -storetype PKCS12 -alias caa -keyalg RSA -keysize 2048 \
    -validity 10000 -storepass "$PASS" -keypass "$PASS" -dname "CN=CAA Loui" >/dev/null
  printf '\ncaa.keystore=keystore/caa-loui.jks\ncaa.storePassword=%s\ncaa.keyAlias=caa\ncaa.keyPassword=%s\n' "$PASS" "$PASS" >> caa.properties
  echo "Nouvelle clé de signature : keystore/caa-loui.jks (mot de passe dans caa.properties). SAUVEGARDEZ-LES."
fi

./gradlew --no-daemon --max-workers=1 -q assembleRelease
cp app/build/outputs/apk/release/app-release.apk ./caa-loui.apk

SHA=$(keytool -list -v -keystore "$(get caa.keystore)" -storepass "$(get caa.storePassword)" -alias "$(get caa.keyAlias)" 2>/dev/null \
  | grep -E 'SHA256:' | head -1 | sed 's/.*SHA256: *//')
echo
echo "APK prêt : android/caa-loui.apk  (application $(get caa.appId), version $(get caa.versionName))"
echo
echo "Pour que l'application s'ouvre en plein écran, sans barre d'adresse, ajoutez dans v2/server/.env :"
echo "  ANDROID_APP_ID=$(get caa.appId)"
echo "  ANDROID_CERT_SHA256=$SHA"
echo "puis redémarrez le serveur (il publiera /.well-known/assetlinks.json)."
