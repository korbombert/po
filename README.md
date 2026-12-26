# Portfolio site

A dark, rainy page in plain HTML, CSS and JavaScript on Cloudflare. No framework and no build step.
Notes and visits are stored in a Cloudflare D1 database.

```
wrangler.jsonc          Cloudflare settings, including your database ID
public/                 the website itself
  index.html              page structure, with EDIT comments where your details go
  styles.css              layout and styling; colors are at the top
  app.js                  Discord status, notes, visitor stats
  scenery.js              everything drawn: rain, skyline, wet window, globe
  globe.json              map data for the globe
  _headers                security headers
  fonts/                  Big Shoulders, Spectral, Caveat, plus flags for Windows visitors
worker/                 the code behind /api/notes and /api/analytics
schema.sql              database tables, created automatically on first use
```

## 1. Make it yours

- **Name, bio, links:** search `public/index.html` for `EDIT`. Your name is drawn as the skyline, one building per letter,
  and fits itself to the screen. On phones each word gets its own row. It's shown in capitals and works with
  Latin letters, accents included.
- **Discord:** join the [Lanyard server](https://discord.gg/UrXF2cfJ7F) with your account and stay in it.
  Lanyard can't see your status otherwise. Your User ID is at the top of `public/app.js`. Your status also switches the
  windows in the skyline: many when online, a few when idle, red for do not disturb, dark when offline.
- **Colors:** page colors are at the top of `public/styles.css`. The sky and buildings are at the top of the matching
  parts of `public/scenery.js`.

## 2. Put it online

1. **Create the database.** In the [Cloudflare dashboard](https://dash.cloudflare.com), open **D1 SQL database**,
   select **Create Database** and name it `portfolio-db`. Copy its **Database ID**.
2. **Add the ID to `wrangler.jsonc`.** Replace `PASTE-YOUR-DATABASE-ID-HERE` and keep the quotation marks.
3. **Put these files in a GitHub repository.** Upload what's inside this folder, not the folder itself, so
   `wrangler.jsonc` sits at the top level.
4. **Connect it to Cloudflare.** Open **Workers & Pages** and choose **Create application > From Git repository >
   Continue with GitHub**, then pick your repository. Leave the build command empty and the deploy command as
   `npx wrangler deploy`.
5. **Set your owner key.** Open the new project and go to **Settings > Variables and Secrets > Add**. Choose the type
   **Secret**, name it `ADMIN_KEY` and use a long random value from your password manager, at least 16 characters.

The tables are created the first time someone opens the site. After this, every change you commit on GitHub goes live
by itself.

### Check it worked

Open `/api/notes` on your site's address. You should see `{"notes":[]}`. If something is missing, the message there says
what to fix.

## 3. Your private view

Select **Owner sign-in** at the bottom of the page and enter your `ADMIN_KEY`. You get:

- all-time visits on the globe and in the list, with a chart by day (by month after 60 days)
- a delete button on every note

The server checks the key on every request, so visitors can't reach the all-time numbers by other means.
To lock out an old key, change `ADMIN_KEY` in the dashboard.

You can also query the database directly in the D1 console:

```sql
SELECT country, COUNT(*) AS visits FROM visits GROUP BY country ORDER BY visits DESC;
```

## 4. Preview on your own computer

This needs [Node.js](https://nodejs.org). Run it inside this folder:

```sh
npx wrangler dev --var ADMIN_KEY:local-test-key-only
```

Then open http://localhost:8787. It uses a separate test database on your computer, so nothing you do there reaches
the real one.

## How it behaves

**Rain.** Anyone can press "Stop the rain", and the site remembers it. It starts stopped for people whose device
asks for less motion. Drawings pause when they're off screen, to save battery.

**Visits.** Stored as a 2-letter country and a time, nothing else. Reloading within 30 minutes isn't a new visit,
and known bots are skipped. The public page only ever shows the last 24 hours. Older rows are kept for your
all-time view.

**Notes.** One every 20 seconds and five an hour per visitor. To enforce that, a scrambled one-way code made from the
visitor's address sits beside a new note. It's wiped the next time notes are loaded after an hour. The address itself
is never stored. The window shows the newest 150 notes. These limits are at the top of `worker/notes.js`.

**Safety.** Notes are shown strictly as text, so HTML or scripts in them never run. Database queries use prepared
statements, and `public/_headers` blocks scripts from anywhere but your site. If you later embed something from another site
or turn on Cloudflare Web Analytics, add its address there.

Map data comes from Natural Earth (public domain). Font and flag licenses are in `public/fonts/LICENSES.txt`.
