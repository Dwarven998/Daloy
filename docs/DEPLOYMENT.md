# Deployment (Supabase + Vercel + Render)

Both hosts run the same app against one Supabase database. Use the **same `TICKET_HMAC_SECRET`** on both, or tickets issued on one site are rejected on the other.

1. **Database (Supabase):** click Connect, then copy the **Transaction pooler** string (port 6543) and put the database password in it. Save it as `DATABASE_URL` in a git-ignored `.env.deploy`, with `DATABASE_SSL=true`, `SESSION_SECRET`, `TICKET_HMAC_SECRET` and `EMAIL_TRANSPORT`.
2. **Schema and first account**, from your machine:
   ```bash
   npx tsx --env-file=.env.deploy src/shared/db/migrate.ts
   npx tsx --env-file=.env.deploy src/scripts/create-organizer.ts <username> "<Full name>"
   ```
   The second command prints a random password once. Don't load the demo seed on a public site unless you accept that its passwords are published in the README.
3. **GitHub:** push the repository.
4. **Vercel:** import the repository and add the variables from `.env.deploy`. Build settings come from [vercel.json](../vercel.json). Don't add `NODE_ENV`: Vercel sets it at runtime, and setting it yourself makes the install skip the build tools.
5. **Render:** New > Blueprint, pick the repository, and fill in the values it asks for. Settings come from [render.yaml](../render.yaml). Free services sleep when idle, so the first visit can be slow.
6. Open `/healthz` on each site. `{"ok":true}` means the database is reachable.

`APP_URL` is only needed for a custom domain; otherwise the app uses the address the host provides. Both hosts serve HTTPS, which browsers require for camera access.

**Supabase security:** Supabase exposes `public` tables through its own web API. Migration `002_lock_down_data_api.sql` enables row-level security and revokes that API's access, so only this app can read the data.

**TypeScript stays on version 6:** Vercel's function builder crashes with TypeScript 7.
