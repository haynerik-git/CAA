// Lancement en production avec pm2 (redémarrage automatique, au démarrage du serveur aussi).
//   npm install && npm run build
//   pm2 start ecosystem.config.cjs && pm2 save
// Mise à jour : git pull && npm install && npm run build && pm2 restart caa-loui
module.exports = {
  apps: [
    {
      name: 'caa-loui',
      cwd: __dirname, // le serveur lit .env et ses dossiers depuis v2/server
      script: 'dist/index.js',
      env: { NODE_ENV: 'production' },
      max_memory_restart: '400M',
      time: true, // horodatage dans pm2 logs
    },
  ],
};
