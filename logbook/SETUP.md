# Digital Logbook setup (about 10 minutes, done once)

You need: your Google Sheet, and your Cloudflare account (where the website is deployed).

## 1. Put the script in your Google Sheet
1. Open your Google Sheet. Menu: **Extensions > Apps Script**.
2. Delete the sample code, paste ALL of `logbook/Code.gs`, press the save icon.
3. In the function dropdown at the top pick **setup**, press **Run**.
   Google asks for permission: **Review permissions > your account > Advanced > Go to (project) > Allow**.
   This writes the six headings in row 1, sets the sheet clock to Philippine time (UTC+08:00) and creates a secret password.
4. Open **Project Settings (gear icon) > Script Properties**. Copy the value of **TOKEN**. (You can also change it to any long password you like.)

ca5c5bce-9b15-4260-bd67-c8de0802149c

## 2. Publish the script as a web app
1. **Deploy > New deployment > (gear) Web app**.
2. *Execute as*: **Me**. *Who has access*: **Anyone**. Press **Deploy**.
3. Copy the **Web app URL** (it ends with `/exec`).
4. Check: open that URL in a browser tab. You should see `{"ok":true,"service":"DLSU-D Pathfinder logbook"}`.

## 3. Give the two secrets to the website (Cloudflare Worker)
Terminal, in your project folder:

    npx wrangler secret put LOGBOOK_URL      (paste the Web app URL)
    npx wrangler secret put LOGBOOK_TOKEN    (paste the TOKEN)
    npx wrangler deploy

(Dashboard way: Workers & Pages > your Worker > Settings > Variables and Secrets > Add, type "Secret".)

## 4. Try it
Open the website as a normal visitor (NOT signed in as admin: admin tests are never saved),
make a route, wait for the red line to finish, tap Yes. Wait 5 seconds. A new row appears under the headings.

## If you edit Code.gs later
**Deploy > Manage deployments > pencil > Version: New version > Deploy.** (The URL stays the same.)
