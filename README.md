# Caddick Christmas Secret Santa

A mobile-first family Secret Santa site. Sign-ups are shared through Supabase; the draw is made server-side, and each participant can retrieve only their own recipient and that recipient's wish list. The organiser's personal sign-up is included like everyone else's.

## Set up the free backend

1. Create a free project at [supabase.com](https://supabase.com/).
2. In the Supabase SQL Editor, run the contents of [`supabase/schema.sql`](supabase/schema.sql).
3. Install the project dependencies (`npm install`) and sign in to the [Supabase CLI](https://supabase.com/docs/guides/cli). From this project folder, link your Supabase project and deploy the Edge Function:

   ```powershell
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npx supabase functions deploy caddicks --no-verify-jwt
   ```

   Supabase automatically provides the project URL and service-role key to Edge Functions. The function is intentionally deployed without JWT verification because family members don't need accounts; private participant and host keys protect their individual access.
4. Put the project URL and public anon/publishable key in [`config.js`](config.js). These are public client settings and are shared with everyone who visits the site. Never put the service-role key in this file. For a local-only preview, you can instead enter the URL and public key in the setup card; that saves the connection in that browser only.
5. Create the family draw and send the generated invite link to your family. Keep the host's browser storage: it contains the private host key, as well as the host's own separate participant key.

The Supabase function is public so invitees don't need accounts. It stores only one-way hashes of participant/host keys and uses the service key only inside the Edge Function. RLS is enabled with no public table access. Do not expose the service-role key.

## Privacy and draw behavior

- The invite link identifies a draw, not a participant. Each sign-up receives a random private key saved in that browser.
- The database stores a random derangement (nobody draws themselves); only the Edge Function can access assignment records. Its status response returns only the requesting participant's recipient.
- The organiser's host key can trigger the one-time draw and see the participant count, but cannot read anyone's matches.
- Wish lists are plain text and limited to 500 characters. Anyone who receives the invite can join until the host draws.
- This lightweight app has no account recovery. If someone clears their browser storage before checking their match, they will need to join again before the draw. Keep the host's browser storage intact.

## Hosting

The site is static and can be served by GitHub Pages or another free static host. Deploy the contents of the project root (including `index.html`, `styles.css`, `app.js`, and `config.js`). The `supabase` folder is used by the CLI and does not need to be public.
