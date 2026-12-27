# Setting up health.vedsen.com

The same pattern as Expenses: every push deploys through Workers Builds, and Cloudflare Access handles sign-in. About 15 minutes.
Until steps 3 and 4 are done, the app refuses everyone or shows an error. That is deliberate.

## 1. Connect the repo

Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → `vedsen26/health`.
- Project name: **health** (it must match `name` in `wrangler.jsonc`)
- Build command: leave empty
- Deploy command: `npx wrangler deploy`

The first build attaches `health.vedsen.com`.

## 2. Create a Notion connection that sees only three tables

In Notion's developer portal, create an **internal connection** called **Health app**.
- Capabilities: read, update and insert content. No comments, no user information.
- Use an internal connection, **not a personal access token**. A personal token could reach everything you can see in Notion.

Then open each table as a full page → **•••** → **More** → **Connections** → add **Health app**:
1. Fitness 2027 (inside Fitness Tracker)
2. Health markers (inside VS Health)
3. Health checks (inside VS Health)

Add it to the tables themselves, not to the pages that hold them.

## 3. Give the token to Cloudflare

Workers & Pages → **health → Settings → Variables and secrets** → add a **Secret** named `NOTION_TOKEN` and paste the connection's token.
Never put the token in the code, in GitHub or in a chat.

## 4. Lock it down with Cloudflare Access

Workers & Pages → **health → Settings → Domains & Routes** → `health.vedsen.com` → enable **Cloudflare Access**,
scope **All traffic**, policy **Allow → Emails →** your address only.
Copy the **AUD tag** into `ACCESS_AUD` in `wrangler.jsonc` and push. (The AUD tag is not secret, so you can send it to Claude.)

In Zero Trust → **Access → Applications → health**, choose the session length. One month is convenient; a week is safer for health data.

## 5. Put it on your phone

Open **https://health.vedsen.com** and sign in.
- iPhone (Safari): Share → **Add to Home Screen**
- Android (Chrome): ⋮ → **Install app**

## Check it works

1. In a private browser window, the address should ask you to sign in.
2. `https://health.vedsen.com/api/status` should show `"ok": true, "notion": true`.
3. Save a blood pressure reading in **Log**. Two rows should appear in Health markers.
