# claude-config-board

Dashboard local de la config Claude Code (`~/.claude`) : voir, éditer, supprimer, puis exporter vers git et réappliquer sur une autre machine. Aucune dépendance, Node 18+ suffit.

```
node server.mjs        # http://localhost:4747  (PORT=… pour changer)
node --test            # tests de lib.mjs
```

## Utilisation
- **Explorer** : instructions, agents, commandes, skills, plugins, hooks. Éditer et supprimer sont possibles ; chaque modification ou suppression est d'abord sauvegardée dans `~/.claude/backups/board-<date>/` (rien n'est effacé pour de bon).
- **Exporter** : coche ce qui part dans `config/`, puis commite et pousse.
  Les secrets (tokens, clés…) sont détectés et bloqués ; ton dossier personnel devient `{{HOME}}`. Les hooks sont décochés par défaut.
- **Appliquer** (autre machine) : `git pull`, `node server.mjs`, onglet *Appliquer*. Un aperçu liste ce qui change ; l'application ajoute et met à jour, ne supprime rien, et sauvegarde ce qu'elle remplace.
  Les plugins sont déclarés dans `settings.json` et s'installent au prochain lancement de Claude Code.

## À savoir
- Relis toujours les hooks de l'aperçu avant d'appliquer un `config/` qui ne vient pas de toi : ce sont des commandes exécutées sur ta machine.
- Le serveur n'écoute que sur `127.0.0.1` et refuse les requêtes dont l'hôte ou l'origine ne sont pas `localhost`.
- `CLAUDE_DIR=/un/dossier node server.mjs` vise un autre dossier que `~/.claude` (pour essayer sans risque).
- Jamais lus ni exportés : historique, mémoire des projets, sessions, caches, sauvegardes.
