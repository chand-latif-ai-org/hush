# Hush

A calm, distraction-free writing app. Markdown, works offline, syncs across your devices, installs like an app on your phone and computer.

Built with Next.js (App Router, TypeScript), Tailwind CSS, Supabase (Auth, Postgres, Row Level Security, Realtime), CodeMirror 6, Dexie (IndexedDB) and Serwist (PWA). Everything runs on free tiers.

> To rename the app, change `APP_NAME` in `src/lib/config.ts` and the names in `src/app/manifest.ts`.

---

## 1. Run it on your computer

Needs Node.js 20 or newer.

```bash
npm install
cp .env.example .env.local      # then fill in the two values (step 2)
npm run dev                     # http://localhost:3000
```

The service worker is switched off in `npm run dev`. To try offline mode locally, use `npm run build && npm start`.

## 2. Set up Supabase (free)

1. Create a project at https://supabase.com.
2. **SQL:** open *SQL Editor → New query*, paste all of [`supabase/schema.sql`](supabase/schema.sql) and press *Run*. This creates the four tables, turns on Row Level Security (each user can only read and write their own rows), adds the helper functions and turns on Realtime for documents and settings.
3. **Keys:** *Project Settings → API*. Copy the *Project URL* and the *anon public* key into `.env.local`:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=eyJ...
   ```
4. **URLs:** *Authentication → URL Configuration*
   - Site URL: your live address, e.g. `https://write.example.com`
   - Redirect URLs: add `http://localhost:3000/auth/callback` and `https://write.example.com/auth/callback`
5. **Email sign-in code (recommended):** *Authentication → Email Templates → Magic Link*. Add the code to the email so people can type it into the app. This matters on phones: a link in an email opens the browser, not the installed app.

   ```html
   <h2>Your sign-in link</h2>
   <p><a href="{{ .ConfirmationURL }}">Sign in</a></p>
   <p>Or type this code in the app: <strong>{{ .Token }}</strong></p>
   ```
6. **Google sign-in:** *Authentication → Sign In / Providers → Google → Enable*. Create an OAuth client in Google Cloud Console (*APIs & Services → Credentials → Create credentials → OAuth client ID → Web application*). Put Supabase's callback URL (shown on the Google provider page, `https://xxxx.supabase.co/auth/v1/callback`) under *Authorized redirect URIs*, then paste the Client ID and Secret back into Supabase.

The free Supabase email sender is limited to a few emails an hour. For real use, add your own SMTP (*Authentication → Emails → SMTP Settings*), for example Resend's free tier.

## 3. Deploy to Vercel (free)

1. Push this folder to a GitHub repository.
2. In Vercel: *Add New → Project*, import the repo. Framework: Next.js (detected).
3. Add the two environment variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`).
4. Deploy. Add your custom domain under *Settings → Domains* if you like, then put that address in Supabase's Site URL and Redirect URLs (step 2.4).

If the repo belongs to a GitHub organization, Vercel's free Hobby plan only deploys it when the repo is public. A repo connected after its last push won't build until the next push, or until you choose *Create Deployment* for `main`.

To install it: on iPhone, open the site in Safari → Share → *Add to Home Screen*. On Android/Chrome/Edge, use *Install app* in the menu.

## 4. Tests

```bash
npm test          # sync, offline, conflicts, encryption, text rules, editor
npm run typecheck
```

The sync tests run two simulated devices against an in-memory copy of the server and check: offline edits, catching up when back online, conflicts in both directions (no text is ever lost), network failure mid-sync, word counts adding up across devices, trash and permanent delete, locked documents only ever reaching the server as ciphertext, and a 48,000-word document.

---

## How it works

### Data model

| Table | What it holds |
| --- | --- |
| `documents` | `id, user_id, title, title_is_manual, content, tags[], status (idea/draft/finished), pinned, is_locked, encrypted_content, word_count, created_at, updated_at, deleted_at, server_updated_at` |
| `document_versions` | `id, document_id, user_id, content, word_count, reason, created_at` |
| `writing_stats` | `user_id, date, words_written` (one row per user per day) |
| `user_settings` | `user_id, theme, font, font_size, line_height, line_width, daily_word_goal, signature, pin_hash, pin_salt` |

Three small additions to the spec, all explained in `schema.sql`:
- `server_updated_at` is set by a database trigger on every write. Sync uses it to ask "what changed since I last looked?" so a device with a wrong clock can't make the app skip changes.
- `title_is_manual` remembers whether you typed a title yourself (otherwise the first line is the title).
- `line_height` and `signature` (for slides) live in settings.

### Local-first sync

- The app reads and writes only IndexedDB. Typing never waits for the network.
- Every change marks the document as unsynced. A background queue pushes when online, and pulls on start, when the window gets focus, when the connection comes back and when Supabase Realtime says another device changed something.
- **Conflicts:** each local copy remembers which server version it was based on. If this device has unsynced changes *and* the server copy changed since then, the copy with the newer `updated_at` stays the document and the other copy is saved in `document_versions` (shown as "From another device" in Version history). Text is never silently thrown away.
- Updates are conditional (`... where server_updated_at = <what we compared against>`), so two devices pushing at the same moment can't overwrite each other.
- Word counts are sent as "+N words today" through the `add_words` function, so writing on two devices on the same day adds up.
- The dot next to the library title shows *Synced*, *Saving…* or *Offline*.

### Locked documents

- You set a PIN (4 to 12 digits) in Settings. A key is made from it with PBKDF2 (SHA-256, 600,000 iterations, a random salt per user). Half of the derived bits is the AES-GCM key; a hash of the other half is stored as `pin_hash` to check the PIN. The PIN and the key never leave your device.
- A locked document's text is encrypted on the device before it is stored in IndexedDB or synced. The server only has ciphertext (`encrypted_content`, prefixed `enc1:`). Its versions are encrypted too, and older plain-text versions are deleted from the server when you lock it.
- It relocks after 5 minutes without activity, or straight away with *Lock now*.
- Locked documents are left out of search (except by title) and show no preview.
- **If you forget the PIN, locked documents can't be recovered by anyone.** The app says so before you set it.
- The title of a locked document stays readable so you can find it. Use a neutral title if the title itself is private.
- To change your PIN, remove the lock from your locked documents first.

### Version history

A version is saved after every 10 minutes of active writing, when you leave a document or the app goes into the background, and whenever you tap *Save version*. Restoring saves your current text as a version first.

### Instagram

- *Copy as caption* keeps every line break and blank line exactly, strips Markdown symbols, and counts characters (warns above 2,200).
- *Make slides* makes 1080 × 1350 PNGs in the browser. Slides split at paragraphs, and a line with only `---` always starts a new slide. Four templates (Light, Dark, Paper, Ink), three fonts, left or centred text, and an optional signature. Download one slide or all of them as a .zip.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl/Cmd + N | New document (some browsers keep this for a new window; it always works in the installed app) |
| Ctrl/Cmd + K | Search |
| Ctrl/Cmd + Shift + F | Focus mode: sentence → paragraph → off |
| Ctrl/Cmd + \\ | Show or hide the library |
| Ctrl/Cmd + F | Find in the document |

### What the writer sees

- Opens straight into the last document you edited (or a blank page). Blank pages you leave without typing are removed.
- No visible toolbar while you type: the top bar fades out and comes back when you move the mouse or tap.
- Nothing is auto-corrected or auto-paired: ellipses, parentheses, slashes, extra blank lines and capitals stay exactly as typed.
- Phones: full-screen editor; the library is one tap back, with a round New button; menus open as bottom sheets; the keyboard resizes the page so the cursor stays visible.
- Desktop: collapsible library on the left, editor on the right.
- Themes: Light, Dark, Paper (sepia), or follow the system. Fonts: Literata, Inter, IBM Plex Mono (bundled, so they work offline). Text size, line height and line width are adjustable.
- Respects "reduce motion", keyboard-navigable, and every theme's text colours meet WCAG AA contrast.

## Project layout

```
supabase/schema.sql         tables, RLS policies, functions, realtime
src/lib/db.ts               IndexedDB (Dexie) schema
src/lib/store.ts            local document operations (create, save, trash, versions)
src/lib/sync.ts             background sync, conflict handling, realtime
src/lib/crypto.ts, lock.ts  PIN key derivation, AES-GCM, auto-relock
src/lib/text.ts             word count, titles, caption and slide splitting, streaks
src/components/Editor.tsx   CodeMirror 6: Markdown styling, focus and typewriter modes
src/components/*            library, document view, history, slides, settings parts
src/app/sw.ts               service worker (offline)
tests/                      sync, text and editor tests
```
