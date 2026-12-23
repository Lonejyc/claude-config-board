<p align="center"><img src="docs/images/icone.png" alt="Icône : un sceau vermillon marqué du kanji 設" width="160"></p>

<h1 align="center">Claude Config Board</h1>

<p align="center">Le tableau de bord local de ta config <b>Claude Code</b> (<code>~/.claude</code>) :<br>
voir, éditer et supprimer tes skills, agents, commandes, plugins et hooks,<br>
puis les exporter vers git et les réappliquer sur une autre machine.</p>

<p align="center"><img src="docs/images/skills.png" alt="La liste des skills, avec la navigation et la radio lofi dans la barre latérale" width="100%"></p>

---

# Pour les utilisateurs

Sur Mac : macOS 13.5 ou plus, Apple Silicon ou Intel, sans Node à installer. Ailleurs, lance le serveur avec Node (voir [Pour les développeurs](#pour-les-développeurs)).

## Installer

1. Télécharge `Claude-Config-Board.dmg` depuis la [page des releases](https://github.com/Lonejyc/claude-config-board/releases) et ouvre-le.
2. Glisse _Claude Config Board_ sur **Applications**.

   <img src="docs/images/installation.png" alt="Fenêtre d’installation : glisser l’app sur Applications" width="540">

3. L'app n'est pas encore notarisée par Apple : macOS la bloque au premier lancement. Ouvre-la une fois, puis va dans _Réglages Système → Confidentialité et sécurité_ et clique sur **Ouvrir quand même**. Ou, dans le Terminal :

   ```
   xattr -dr com.apple.quarantine "/Applications/Claude Config Board.app"
   ```

   Cela lève la protection de macOS pour cette app : ne le fais que si tu fais confiance à ce dépôt.

Ensuite l'app se met à jour seule : elle cherche une nouvelle version au démarrage, et le menu _Claude Config Board_ propose alors **Installer la version … et relancer**. Les mises à jour sont signées et vérifiées avant installation.

Pour désinstaller, mets l'app à la corbeille. Tes exports restent dans `~/Documents/Claude Config Board`.

Dans l'app, `config/` se trouve dans `~/Documents/Claude Config Board/config`. Pour la partager entre machines, fais de `~/Documents/Claude Config Board` un dépôt git.

## Ce qu’il fait

- **Explorer** : instructions, agents, commandes, skills, plugins, hooks. Éditer et supprimer sont possibles ; chaque modification ou suppression est d'abord sauvegardée dans `~/.claude/backups/board-<date>/` (rien n'est effacé pour de bon).
- **Exporter** : coche ce qui part dans `config/`, puis commite et pousse.
  Les secrets (tokens, clés…) sont détectés et bloqués ; ton dossier personnel devient `{{HOME}}`. Les hooks sont décochés par défaut.
- **Appliquer** (autre machine) : `git pull`, `node server.mjs`, onglet _Appliquer_. Un aperçu liste ce qui change ; l'application ajoute et met à jour, ne supprime rien, et sauvegarde ce qu'elle remplace.
  Les plugins sont déclarés dans `settings.json` et s'installent au prochain lancement de Claude Code.

- **Diagnostic** : liste ce qui est cassé ou incomplet (lien symbolique cassé, hook vers un script absent ou non exécutable, skill sans `SKILL.md` ou sans description, plugin activé mais non installé, `settings.json` illisible). Les cartes concernées portent un badge « à vérifier ». Les chemins des hooks sont repérés par une heuristique simple : un chemin avec espaces peut donner un faux positif.
- **Sauvegardes** : liste les dossiers `backups/board-<date>/` avec l'état de chaque fichier (absent, modifié, identique) et restaure un dossier entier. Ce que la restauration remplace est d'abord sauvegardé, donc elle s'annule aussi.

- **Radio** : en bas de la barre latérale, un tourne-disque lofi (5 stations aux gammes japonaises, volume mémorisé). La musique est générée en direct par le navigateur, sans fichier audio, et ne démarre qu'au clic sur ▶.

## Aperçu

| ![Fiche d’un skill, avec les boutons Éditer et Supprimer](docs/images/fiche.png) | ![Diagnostic de la config](docs/images/diagnostic.png)                 |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| **Lire et éditer** un élément                                                    | **Diagnostiquer** ce qui est cassé                                     |
| ![Sélection des éléments à exporter](docs/images/export.png)                     | ![Aperçu des changements avant application](docs/images/appliquer.png) |
| **Exporter** vers `config/`                                                      | **Appliquer** sur une autre machine                                    |

Les captures montrent une config de démonstration.

## À savoir

- Relis toujours les hooks de l'aperçu avant d'appliquer un `config/` qui ne vient pas de toi : ce sont des commandes exécutées sur ta machine.
- Le serveur n'écoute que sur `127.0.0.1` et refuse les requêtes dont l'hôte ou l'origine ne sont pas `localhost`.
- Un `config/` importé ne peut pas contenir `config/files/settings.json` (refusé : il contournerait la fusion). Les réglages qui lancent une commande (`statusLine`, `apiKeyHelper`…) reçoivent la même alerte que les hooks.
- La page refuse d'être encadrée par un autre site (`X-Frame-Options`, `frame-ancestors 'none'`).
- `CLAUDE_DIR=/un/dossier node server.mjs` vise un autre dossier que `~/.claude` (pour essayer sans risque).
- Jamais lus ni exportés : historique, mémoire des projets, sessions, caches, sauvegardes.

---

# Pour les développeurs

## Démarrer

Aucune dépendance, Node 18+ suffit.

```
node server.mjs        # http://localhost:4747  (PORT=… pour changer)
node --test            # tests de lib.mjs et du serveur
npx prettier --write . # formatage (config dans .prettierrc.json)
```

## Architecture

- `server.mjs` : serveur HTTP local (inventaire, édition, export, application, sauvegardes).
- `lib.mjs` : chemins sûrs, détection des secrets, `{{HOME}}`.
- `index.html` : toute l’interface, radio comprise.
- `app/` : la fenêtre native (`main.swift`), la mise à jour (`updater.swift`, `sign.swift`) et le fond du `.dmg` (`dmg-background.swift`).

## Construire et publier l’app Mac

`./build.sh` produit `dist/Claude-Config-Board.dmg` (outils en ligne de commande Xcode requis). Sans certificat, le `.dmg` ne sert qu'à tester : macOS le bloque une fois téléchargé. Pour distribuer, une seule fois :

1. Adhérer à l'Apple Developer Program et créer un certificat _Developer ID Application_.
2. `xcrun notarytool store-credentials board` (identifiant Apple, Team ID, mot de passe d'application).

Les mises à jour sont signées avec une clé privée gardée hors du dépôt, dans `~/.config/claude-config-board/update.key`. **Sauvegarde-la** : sans elle, les apps installées refuseront toute nouvelle version. (Pour un fork : `swift app/sign.swift keygen`, puis reporte la clé publique et l'URL dans `app/updater.swift` et `app/sign.swift`.)

Puis à chaque version (numéro à monter dans `app/Info.plist`, notes dans `docs/releases/`) :

```
SIGN_ID="Developer ID Application: Nom (TEAMID)" NOTARY_PROFILE=board ./build.sh
gh release create v1.0.0 dist/Claude-Config-Board.dmg dist/Claude-Config-Board.app.tar.gz dist/latest.json \
  --title v1.0.0 --notes-file docs/releases/1.0.0.md
```

Une release marquée _pre-release_ n'est pas proposée en mise à jour.

## Licence

Code sous **licence MIT** ([`LICENSE`](LICENSE)). L’app Mac embarque Node.js, dont la licence est copiée dans le bundle (`NODE-LICENSE`). Claude Config Board est un projet indépendant, non affilié à Anthropic ; « Claude » et « Claude Code » sont des marques d’Anthropic. Logiciel fourni « tel quel », sans garantie.
