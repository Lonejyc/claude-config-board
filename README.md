# claude-config-board

Dashboard local de la config Claude Code (`~/.claude`) : voir, éditer, supprimer, puis exporter vers git et réappliquer sur une autre machine. Aucune dépendance, Node 18+ suffit.

```
node server.mjs        # http://localhost:4747  (PORT=… pour changer)
node --test            # tests de lib.mjs et du serveur
npx prettier --write . # formatage (config dans .prettierrc.json)
```

## App Mac

Pour les Mac sous macOS 13.5 ou plus, Apple Silicon ou Intel, sans Node à installer : télécharge `Claude-Config-Board.dmg` depuis la page _Releases_ du dépôt, ouvre-le et glisse l'app dans _Applications_.

Dans l'app, `config/` se trouve dans `~/Documents/Claude Config Board/config`. Pour la partager entre machines, fais de `~/Documents/Claude Config Board` un dépôt git.

### Construire et publier

`./build.sh` produit `dist/Claude-Config-Board.dmg` (outils en ligne de commande Xcode requis). Sans certificat, le `.dmg` ne sert qu'à tester : macOS le bloque une fois téléchargé. Pour distribuer, une seule fois :

1. Adhérer à l'Apple Developer Program et créer un certificat _Developer ID Application_.
2. `xcrun notarytool store-credentials board` (identifiant Apple, Team ID, mot de passe d'application).

Puis à chaque version (numéro à monter dans `app/Info.plist`) :

```
SIGN_ID="Developer ID Application: Nom (TEAMID)" NOTARY_PROFILE=board ./build.sh
gh release create v1.0.0 dist/Claude-Config-Board.dmg --title v1.0.0 --generate-notes
```

## Utilisation

- **Explorer** : instructions, agents, commandes, skills, plugins, hooks. Éditer et supprimer sont possibles ; chaque modification ou suppression est d'abord sauvegardée dans `~/.claude/backups/board-<date>/` (rien n'est effacé pour de bon).
- **Exporter** : coche ce qui part dans `config/`, puis commite et pousse.
  Les secrets (tokens, clés…) sont détectés et bloqués ; ton dossier personnel devient `{{HOME}}`. Les hooks sont décochés par défaut.
- **Appliquer** (autre machine) : `git pull`, `node server.mjs`, onglet _Appliquer_. Un aperçu liste ce qui change ; l'application ajoute et met à jour, ne supprime rien, et sauvegarde ce qu'elle remplace.
  Les plugins sont déclarés dans `settings.json` et s'installent au prochain lancement de Claude Code.

- **Diagnostic** : liste ce qui est cassé ou incomplet (lien symbolique cassé, hook vers un script absent ou non exécutable, skill sans `SKILL.md` ou sans description, plugin activé mais non installé, `settings.json` illisible). Les cartes concernées portent un badge « à vérifier ». Les chemins des hooks sont repérés par une heuristique simple : un chemin avec espaces peut donner un faux positif.
- **Sauvegardes** : liste les dossiers `backups/board-<date>/` avec l'état de chaque fichier (absent, modifié, identique) et restaure un dossier entier. Ce que la restauration remplace est d'abord sauvegardé, donc elle s'annule aussi.

- **Radio** : en bas de la barre latérale, un tourne-disque lofi (5 stations aux gammes japonaises, volume mémorisé). La musique est générée en direct par le navigateur, sans fichier audio, et ne démarre qu'au clic sur ▶.

## À savoir

- Relis toujours les hooks de l'aperçu avant d'appliquer un `config/` qui ne vient pas de toi : ce sont des commandes exécutées sur ta machine.
- Le serveur n'écoute que sur `127.0.0.1` et refuse les requêtes dont l'hôte ou l'origine ne sont pas `localhost`.
- Un `config/` importé ne peut pas contenir `config/files/settings.json` (refusé : il contournerait la fusion). Les réglages qui lancent une commande (`statusLine`, `apiKeyHelper`…) reçoivent la même alerte que les hooks.
- La page refuse d'être encadrée par un autre site (`X-Frame-Options`, `frame-ancestors 'none'`).
- `CLAUDE_DIR=/un/dossier node server.mjs` vise un autre dossier que `~/.claude` (pour essayer sans risque).
- Jamais lus ni exportés : historique, mémoire des projets, sessions, caches, sauvegardes.
