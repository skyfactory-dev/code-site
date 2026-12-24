# SkyFactory

Site Node/Express qui regroupe les services SkyFactory (SkyBot, Sertourn, SkyMail,
Skypointy, Acting, portail d'administration).

## Démarrer

```bash
npm install
npm start          # node index.js (port 3000, ou PORT / SERVER_PORT)
```

En production, le site tourne sur Bot-Hosting. Déploiement : pousser sur `main`
du dépôt `skyfactory-dev/code-site`, puis faire **Pull + Restart** dans le panel.

## Carte du projet

| Chemin | Rôle |
|---|---|
| `index.js` | Serveur principal (Express) : toutes les routes et l'API. |
| `public/` | Pages web servies par le site (HTML, CSS, JS, images). Un sous-dossier par service : `skybot/`, `sertourn/`, `skymail/`, `skypointy/`, `acting/`, `patience/`, `portal/`. |
| `services/` | Code serveur des services : `skybot/`, `sertourn/`, `skymail/`, `skypointy/`, `acting/`, `patiencenaw/`, `playwright/`. Modules partagés à la racine : `pause.js` (pause du site), `search.js` (moteur de recherche interne de `/service.html`), `roles.js`, `acttd.js`, `turso-store.js`. |
| `data/` | Bases et fichiers d'état (JSON) : `database.json`, `acting-database.json`, `tourn-database.json`, `mail-database.json`, `skypointy-database.json`, `botaccess.json`, `services-staff.json`, `devmode.json`, `acttd/`, `incidents/`, `builder-data/`. En production, ces bases sont aussi sauvegardées dans Turso (table `app_json_store`) et restaurées au démarrage. |
| `users/` | Fichiers des utilisateurs : `profile.json`, `images/`, `database/`, `env/`. |
| `downloads/` | Fichiers à télécharger : APK Acting et extension Matcherino. |
| `logo/` | Logos des services. |
| `bot/` | Bot Discord principal (commandes slash `/admin`). |
| `logs/` | Journaux (`auth/`, `system/`). Hors git. |
| `storage/` | Vidéos et uploads locaux (Acting). Hors git. |
| `scripts/` | Scripts de maintenance : `turso-admin.js` (inspecter/restaurer Turso), `init-replit-db.js`, `diag-mailkite.js`, `verify-ip.js`, `gitpush.js`, `apk/` (reconstruire et vérifier l'APK). |
| `tools/` | Applications annexes, hors serveur : `browser/` (navigateur Electron), `extension-matcherino/` (extension), `devmode/` (bac à sable de développement), `acting-studio-android/` (sources Android, hors git). |
| `docs/` | Captures d'écran (`captures/`) et notes (`notes/`). |

## Variables

Les secrets sont dans `.env` (et `.env.b2` pour MailKite), jamais commités dans le
dépôt public. Les réglages de configuration (dont la pause du site) sont en base
Turso.

## Scripts utiles

```bash
node scripts/turso-admin.js list              # clés Turso + tailles
node scripts/turso-admin.js inspect main      # résumé d'une base
node scripts/turso-admin.js restore <fichier> # importer un JSON dans Turso
node scripts/apk/verify-acting-apk.js         # vérifier l'APK
node scripts/apk/rebuild-acting-apk.js        # reconstruire l'APK
```
