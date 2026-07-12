# ZombieSim

Multiplayer three.js zombie scavenging game. Authoritative node server (`server/index.js`,
plain `http` + `ws`, no framework) + vite client (`client/`, multi-page: game `index.html`,
asset viewer `debug.html`, bug tracker `bugs.html` — every page must be listed in
`vite.config.js` `rollupOptions.input`).

- Dev: `npm run dev` (vite on :5173, proxies /ws) + `node server/index.js` (:8080)
- Test: `npm test`
- Prod: `https://kreppen.skripnik.de/zombiesim` — Traefik strips the `/zombiesim` prefix,
  so the server only ever sees `/...`. Client code must build URLs with
  `import.meta.env.BASE_URL`.
- Deploy: rsync the repo to `root@192.168.2.22:/opt/zombiesim/`, then
  `ssh root@192.168.2.22 "cd /opt/zombiesim && docker compose up -d --build"`.
  Always redeploy after changes.

## Bug reports — MANDATORY workflow when fixing a reported bug

Players submit bug reports in-game (🐞 button). Each report is a JSON file in the
persisted `data/` volume: `data/reports/open/<id>.json`, moved to `data/reports/solved/`
when fixed. They are shown publicly at `/zombiesim/bugs` (states: submitted/solved), where
the sidepanel displays the report **and how Claude fixed it** (the `fix` field).

Manage reports with `scripts/reports.mjs`. On prod they live inside the docker volume, so
run it in the container (verify the container name with `docker ps` on first use):

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs list"
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs show <id>"
```

**Whenever you fix a bug that came from a report, you MUST mark it solved and record how
you fixed it** — this description is shown to players on the /bugs page:

```
ssh root@192.168.2.22 "docker exec zombiesim-zombiesim-1 node scripts/reports.mjs solve <id> 'One-paragraph description of how it was fixed.'"
```

Never mark a report solved without a fix description unless the report is invalid/duplicate.
