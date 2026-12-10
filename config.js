SPRINT 3 — FINALISATION DU PROJET

T010 — Structure utilisateur complète

Lors de la création d'un utilisateur :

/users/{user_id}/
├── profile.json
├── images/
├── database/
├── env/
│   ├── patiencenaw.env
│   ├── skybot.env
│   └── sertourn.env

Obligatoire :

* Création automatique des dossiers.
* Migration automatique des anciens utilisateurs.
* Vérification de l'existence des dossiers à chaque connexion.
* Réparation automatique si un dossier est manquant.

T011 — Inscription avancée

Modifier complètement le système d'inscription.

Étape 1 :
Choix des services :

* SkyBot
* PatienceNaw
* Sertourn

Étape 2 :
Configuration spécifique selon les services choisis.

Étape 3 :
Création automatique :

* profile.json
* images/
* database/
* env/

Étape 4 :
Création automatique des fichiers :

* patiencenaw.env
* skybot.env
* sertourn.env

Étape 5 :
Connexion Discord obligatoire si le service sélectionné utilise Discord.

Étape 6 :
Validation des données avant activation.

T014 — Builder complet

Le Builder ne doit plus être un placeholder.

Fonctions :

* Modifier les pages.
* Modifier les couleurs.
* Modifier les composants.
* Modifier les textes.
* Ajouter des sections.
* Supprimer des sections.
* Prévisualisation.
* Sauvegarde.
* Publication.

Accès :

* Super Admin uniquement.

Protection :

* Historique des modifications.
* Possibilité de restauration.

T015 — Migration multi-utilisateur

Analyser :

* SkyBot
* PatienceNaw
* Sertourn

Objectif :

Conserver 100% des fonctionnalités existantes.

Transformer :

Ancien système :

1 service = 1 configuration globale

Nouveau système :

1 utilisateur = ses propres configurations

Chaque utilisateur possède :

* ses données
* ses logs
* ses paramètres
* ses bots
* ses fichiers ENV

Migration automatique des anciennes données.

T017 — Base de données globale

Créer une base globale centralisée.

Stocker :

* Utilisateurs
* Permissions
* Rôles
* ACTTD
* Incidents
* Services
* Configurations bots
* Historiques
* Logs admin
* Codes système

Aucune donnée critique ne doit rester uniquement dans les services.

Tous les services doivent utiliser cette base centrale.

Livrables attendus :

* API complètes
* Routes complètes
* Interface portail complète
* Migration automatique
* Documentation des nouvelles structures
* Aucun placeholder
* Aucun TODO
* Fonctionnel immédiatement
