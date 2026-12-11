# Amunet II Consumption Tracking System – Setup & Operation Guide

**Version:** 4.0, personal OneDrive edition · **Owner:** Environmental & Biodiversity Manager, Amunet II · **Date:** 11 Dec 2026

---

## 1. How it works

```
Subcontractor / POWERCHINA env officer (phone or PC)
   │  Form: company + access code → type → date → quantity → photo/PDF of invoice
   ▼
Cloudflare Worker "amn2-api"  (free)  ── database (D1): companies, logins, every entry, review status
   │  checks login, mandatory fields, dates, file type/size, duplicate invoice file
   │  gives Serial No yyyy-MMdd-NN, streams the invoice straight into your OneDrive
   ▼
Your personal OneDrive  (via Microsoft Graph, your one-time sign-in)
   Amunet II/3- Consumption/
     ├─ Power China/<Stream>/<Year>/<MM - Month>/<Serial>_<Ref>_INV.pdf
     ├─ Subcontractors/<Company>/<Stream>/<Year>/<MM - Month>/...
     └─ Registers/  4 Excel registers, rebuilt automatically
                     ▲
GitHub Action "Build registers"  (free): after every entry or review, plus hourly
```

| Part | Where it lives | What it does |
|---|---|---|
| Form `index.html` | GitHub Pages | What the team uses |
| Review page `admin.html` | GitHub Pages (admin key needed) | You and the env team verify or reject invoices, add companies, create logins, and manage the OneDrive connection |
| API `worker/worker.js` | Cloudflare Workers + D1 | Logins, validation, serials, uploads, database |
| Register builder `tools/publish_registers.py` | GitHub Actions | Builds the 4 registers in your Aqua/Southwind format and saves them to OneDrive |

**Why this design (personal OneDrive).** Power Automate doesn't accept personal Microsoft accounts, and Microsoft's Excel API can't write into Excel files on a personal OneDrive. So the database is the master record, and the Excel registers are regenerated from it and never edited by hand. Review happens on the review page, and the next rebuild picks it up.

**Cost:** nothing, on free plans. The Cloudflare limits that matter are 100,000 requests a day (you'll use under 100) and 10 ms of CPU per request. The Worker passes files through as a stream rather than processing them, so it stays inside that limit. Building the registers happens on GitHub, which has no such limit.

---

## 2. One-time setup (about 60–90 minutes)

Do the steps in order. Keep a notepad open for the values marked 📝.

### Step A: Cloudflare (API and database)
1. Sign up free at **dash.cloudflare.com**.
2. Go to **Storage & databases → D1 → Create database**, name it `amn2`, and click Create.
3. Go to **Workers & Pages → Create → Worker**, name it `amn2-api`, and click Deploy (it deploys a hello-world first).
4. Click **Edit code**, delete everything, paste in the whole of `worker/worker.js`, and click **Deploy**.
5. 📝 Copy the Worker URL, e.g. `https://amn2-api.ali-eid.workers.dev`. This is your **API_URL**.
6. In the Worker, go to **Settings → Bindings → Add → D1 database**. Set the variable name to `DB`, pick the `amn2` database, and Save.
7. In the Worker, go to **Settings → Variables and Secrets** and add:

| Name | Type | Value |
|---|---|---|
| `ADMIN_KEY` | Secret | 📝 a long password you make up (20+ characters). It opens the review page. |
| `ALLOWED_ORIGIN` | Text | `*` for now. After Step C, change it to `https://<your-github-username>.github.io` |
| `MS_CLIENT_ID` | Text | from Step B |
| `MS_CLIENT_SECRET` | Secret | from Step B |
| `GH_REPO` | Text | `<your-github-username>/amunet2-consumption` |
| `GH_TOKEN` | Secret | from Step C5 (optional, enables instant register rebuild) |

8. In the Worker, go to **Settings → Trigger events → Add → Cron** and enter `0 3 * * *` (daily). This keeps the OneDrive sign-in alive.
9. Open `API_URL/health` in a browser. You should see `{"ok":true,...}`.

### Step B: Microsoft app registration (lets the system write to your OneDrive)
1. Go to **portal.azure.com** and sign in with the **same personal Microsoft account that owns the OneDrive**. If it says you have no directory or subscription, choose **Sign up for Azure free account**. It asks for a card for identity verification only. Nothing in this setup uses paid services.
2. Search for **App registrations** and click **New registration**:
   - Name: `Amunet II Consumption`
   - Supported account types: **Personal Microsoft accounts only**
   - Redirect URI: **Web** → `API_URL/auth/callback` (e.g. `https://amn2-api.ali-eid.workers.dev/auth/callback`)
   - Click Register.
3. 📝 Copy the **Application (client) ID** from **Overview** into the Cloudflare variable `MS_CLIENT_ID`.
4. Go to **Certificates & secrets → New client secret** and set the expiry to **24 months**. 📝 Copy the **Value** (it's shown only once) into the Cloudflare secret `MS_CLIENT_SECRET`.
   ⚠️ Set a calendar reminder 2 weeks before it expires. At that point you'll create a new secret and paste it into Cloudflare. If you don't, uploads stop.
5. Go to **API permissions → Add → Microsoft Graph → Delegated**, tick `Files.ReadWrite`, `offline_access` and `User.Read`, and click Add.

### Step C: GitHub (form, review page, register builder)
1. Create a **public** repository named `amunet2-consumption`.
2. Upload the whole package: `docs/`, `tools/`, `worker/`, `guide/` and `README.md`.
   The workflow file lives in a hidden folder, so create it by hand: click **Add file → Create new file**, name it `.github/workflows/build-registers.yml`, paste in the file's content, and Commit.
3. Edit `docs/config.js`, set `apiBase: "API_URL"`, and Commit.
4. Go to **Settings → Pages**, set Source to *Deploy from a branch*, pick `main` / **`/docs`**, and Save. After about a minute you'll have:
   - Form: `https://<user>.github.io/amunet2-consumption/`
   - Review page: `https://<user>.github.io/amunet2-consumption/admin.html`
   Now set the Cloudflare variable `ALLOWED_ORIGIN` to `https://<user>.github.io`.
5. **Instant rebuild (recommended):** in GitHub, click your avatar and go to **Settings → Developer settings → Fine-grained tokens → Generate**. Set Repository access to *only* `amunet2-consumption` and Permissions to **Contents: Read and write**, then Generate. 📝 Copy the token into the Cloudflare secret `GH_TOKEN`. Set a reminder for its expiry too.
6. In the repo, go to **Settings → Secrets and variables → Actions → New repository secret** and add `API_URL` and `ADMIN_KEY`, with the same values as in Cloudflare.

### Step D: Connect and configure (on the review page)
1. Open `admin.html` and enter your `ADMIN_KEY`.
2. Go to **System → Connect / reconnect OneDrive**, sign in with the OneDrive account, and click Accept. You should see "✓ OneDrive connected".
3. Under **System → Registers folder**, enter `/Amunet II/3- Consumption/Registers` and Save. Use the exact path from your OneDrive root, as shown in the folder breadcrumb.
4. Under **Companies & logins → Add company**, add `PCH` / `Power China` with folder `/Amunet II/3- Consumption/Power China` and order `1`, then add each subcontractor. Their folder fills in automatically as `…/Subcontractors/<name>`.
5. Click **System → Rebuild registers now**. After 1–2 minutes the 4 registers appear in `Registers`.

### Step E: Go-live test (everything must pass before you share the link)
| # | Test | Expected |
|---|---|---|
| 1 | Submit the form with a wrong access code | "Company access code is wrong…" |
| 2 | Blank field, `n/a`, no file, or a future date | Rejected in the browser, with a list of what's missing |
| 3 | Valid toilet-water entry for a subcontractor, dated in November | Receipt shows Serial `2026-11dd-01`; file lands in `Subcontractors/<Co>/Toilet Water/2026/11 - November/` |
| 4 | Same invoice file again, from another phone | "already registered (Serial …)" |
| 5 | On the review page, open the entry and Reject it without a comment | It asks for a comment; with a comment it becomes Rejected |
| 6 | Wait 2 minutes, then open the Toilet register | Company sheet shows the row struck through; Summary total leaves it out |
| 7 | Upload a phone photo over site 4G | Accepted and readable |

---

## 3. Daily operation

### Adding a subcontractor (2 minutes, no code)
On the review page, go to **Companies & logins**, enter a code (e.g. `UGA`) and a name (`Uganda Co`), check the folder, and click **Add company & create login**.
- The company appears in the form straight away, and in the registers at the next rebuild.
- **Copy login message** gives you a ready-made WhatsApp text (link, company, access code and invoice rules) to send to the focal point.
- You don't need to create any folders. The first October toilet-water invoice creates `Uganda Co/Toilet Water/2026/10 - October/`, and the first November one creates `11 - November`.
- **New code** cancels the old access code immediately, e.g. when a specialist leaves. **Deactivate** closes the company but keeps its history.

### Reviewing invoices (suggested twice a week)
1. On the review page, filter by **Status: Pending**.
2. Click a row, then **Open invoice ↗**, and check the invoice no., date, truck no., driver name, that the quantity matches the entered quantity, and the receiver signature/stamp.
3. Type the **Invoice no., Truck plate and Driver name** from the document.
4. Click **Verified** (it needs all three fields). If anything is missing or wrong, click **Reject** and write what's missing in the comment (e.g. "driver name missing"). Then WhatsApp the Serial No to the focal point so they can re-submit a completed invoice. Use **Query raised** when you only need a clarification.
5. The registers update automatically. Rejected rows stay visible, struck through, and are left out of the totals. Nothing is ever deleted.

### Registers (what's in each of the 4 files)
- **Summary:** "Consumption Register – <Company>" blocks with months across, like your previous registers, plus a project total. Diesel shows L, m³ and **tonnes**. Tonnes use a density of 0.845 kg/L, which is an assumption you can change through the GitHub Action env variable `DIESEL_DENSITY`. Your old registers labelled L ÷ 1000 as "ton", but L ÷ 1000 is m³.
- **One sheet per company:** Date, Consumption (L), Serial No, Hyper Link ("Open invoice"), Submitted by, Review status, Invoice no., Truck, Driver and comments, grouped by month with a "Sum (L)" row.
- **All Entries:** every field plus the review trail, with filters.
- These files are rebuilt from the database each time. **Don't edit them**, because any edit gets overwritten. Make changes on the review page instead.

### LESA quarterly audit
- Share **`3- Consumption`** (Registers + Power China + Subcontractors) as **View only**, with an expiry date. Personal OneDrive allows "Anyone with the link".
- For sampling, the auditor picks a company sheet and a month, then rows. "Open invoice" opens the source document, and the Serial No is also the start of the file name in the month folder.
- Never share the admin key or the review page.

---

## 4. Security and continuity

| Item | Control |
|---|---|
| Company logins | A 6-digit access code per company, checked on every submission, revocable instantly |
| Review page | `ADMIN_KEY` (long secret). Give it only to env team members who review |
| OneDrive access | The system reaches your OneDrive only through the app registration. You can revoke it anytime at account.microsoft.com → Privacy → Apps and services |
| Secrets in GitHub | None in the code. Keys live only in the Cloudflare and GitHub secret stores |
| Expiring items | Azure client secret (24 months) and GitHub token (whatever expiry you set). Set reminders for both |
| Sign-in expiry | Personal accounts expire after about 90 days without use. The daily cron prevents that. If the review page shows "Not connected", click Connect OneDrive again |
| Backup | The Excel registers in OneDrive are a full copy, rebuilt after every change. A raw database export is at `API_URL/admin/export` (needs the admin key) |
| Scheduled runs | GitHub pauses hourly schedules after 60 days without repo activity. Instant rebuild (GH_TOKEN) keeps working either way; you can re-enable the schedule on the Actions tab |

## 5. Assumptions to confirm
| # | Assumption | Where to change |
|---|---|---|
| A1 | Streams: Diesel (L), Drinking water (m³), Construction water (m³), Toilet water (m³) | `worker.js` STREAMS + `docs/config.js` streams |
| A2 | Invoice details are verified by the env team at review, not typed by the submitter | Review page |
| A3 | Entries older than 31 days are rejected (submit those through the env team) | `worker.js` MAX_BACKDATE_DAYS + `config.js` |
| A4 | Max per entry: diesel 40,000 L; drinking 50 m³; construction 500 m³; toilet 100 m³ (above that needs a confirmation and a remark) | `config.js` maxPerEntry |
| A5 | Serial NN runs per company per register; an abandoned upload can leave a gap in the numbering | – |
| A6 | Diesel density 0.845 kg/L for tonnes | GitHub Action env `DIESEL_DENSITY` |
