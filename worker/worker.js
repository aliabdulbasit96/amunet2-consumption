/* =====================================================================
   AMUNET II – CONSUMPTION SYSTEM API  (Cloudflare Worker, single file)
   ---------------------------------------------------------------------
   Bindings (Cloudflare dashboard → Worker → Settings):
     D1 database binding  : DB
     Secrets              : ADMIN_KEY, MS_CLIENT_ID, MS_CLIENT_SECRET
                            GH_TOKEN (optional – triggers instant register rebuild)
     Variables            : ALLOWED_ORIGIN  e.g. https://yourname.github.io  (or *)
                            GH_REPO         e.g. yourname/amunet2-consumption (optional)
   Cron trigger (daily)   : keeps the OneDrive sign-in alive
   No other code to edit. Streams are defined below; companies live in the database.
   ===================================================================== */

const STREAMS = {
  DSL: { name: "Diesel", stdUnit: "L" },
  DRW: { name: "Drinking Water", stdUnit: "m3" },
  CNW: { name: "Construction Water", stdUnit: "m3" },
  TLW: { name: "Toilet Water", stdUnit: "m3" },
};
const MAX_FILE_BYTES = 8 * 1048576;
const MAX_FILES = 3;
const FILE_TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" };
const MAX_BACKDATE_DAYS = 31;
const PROJECT_START = "2026-01-01";
const PROJECT_CODE = "AMN2";
const REGISTERS_FOLDER_KEY = "registers_folder"; // stored in settings, set from the review page
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const GRAPH = "https://graph.microsoft.com/v1.0";
const AUTH = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const SCOPES = "offline_access Files.ReadWrite User.Read";

// ------------------------------------------------------------------ utils
const json = (env, data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...cors(env) } });
const reject = (env, errors, status = 400) => json(env, { status: "rejected", errors: Array.isArray(errors) ? errors : [errors] }, status);
function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-Upload-Token",
    "Access-Control-Max-Age": "86400",
  };
}
const s = (v, max = 200) => (v == null ? "" : String(v).trim().slice(0, max));
const PLACEHOLDERS = new Set(["-", "--", ".", "na", "n/a", "n.a", "none", "nil", "null", "unknown", "?", "0", "x", "xx", "xxx", "test", "لا يوجد", "لايوجد", "غير معروف"]);
const isBlank = (v) => !v || PLACEHOLDERS.has(String(v).trim().toLowerCase());
const randomToken = (n = 24) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
const randomCode = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
function cairoToday() { return new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
function safeEq(a, b) {
  a = String(a || ""); b = String(b || "");
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const encPath = (p) => p.split("/").filter(Boolean).map(encodeURIComponent).join("/");
const cleanFolder = (p) => "/" + String(p || "").replace(/\\/g, "/").split("/").map((x) => x.trim()).filter(Boolean).join("/");

// ------------------------------------------------------------------ database
let schemaReady = false;
async function ensureSchema(env) {
  if (schemaReady) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS companies (code TEXT PRIMARY KEY, name TEXT NOT NULL, access_code TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, folder TEXT NOT NULL, focal TEXT, focal_mobile TEXT, sort INTEGER DEFAULT 100, created_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS entries (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_id TEXT UNIQUE, serial_no TEXT, stream_code TEXT, company_code TEXT, company_name TEXT, entry_date TEXT, month TEXT, qty REAL, unit TEXT, qty_std REAL, std_unit TEXT, details TEXT, submitter_name TEXT, position TEXT, phone TEXT, remarks TEXT, invoice_hash TEXT, folder_path TEXT, invoice_link TEXT, files TEXT, state TEXT, upload_token TEXT, created_at TEXT, submitted_at TEXT, invoice_no TEXT, truck_plate TEXT, driver_name TEXT, review_status TEXT DEFAULT 'Pending', reviewed_by TEXT, review_date TEXT, review_comments TEXT)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS ix_entries_hash ON entries(invoice_hash)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS ix_entries_co ON entries(company_code, stream_code)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)`),
  ]);
  schemaReady = true;
}
const getSetting = async (env, k) => (await env.DB.prepare("SELECT v FROM settings WHERE k=?").bind(k).first())?.v ?? null;
const setSetting = (env, k, v) => env.DB.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run();

// ------------------------------------------------------------------ Microsoft Graph (personal OneDrive)
async function graphToken(env) {
  if (env.MOCK_GRAPH === "1") return "mock";
  const cached = await getSetting(env, "access_token");
  const exp = Number(await getSetting(env, "access_exp") || 0);
  if (cached && Date.now() < exp - 120000) return cached;
  const rt = await getSetting(env, "refresh_token");
  if (!rt) throw new Error("OneDrive is not connected. Open the review page → System → Connect OneDrive.");
  const r = await fetch(`${AUTH}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.MS_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: rt, scope: SCOPES }),
  });
  const t = await r.json();
  if (!r.ok) { await setSetting(env, "last_error", `token refresh failed: ${t.error_description || t.error}`); throw new Error("OneDrive sign-in expired – reconnect it from the review page."); }
  await setSetting(env, "access_token", t.access_token);
  await setSetting(env, "access_exp", String(Date.now() + t.expires_in * 1000));
  if (t.refresh_token) await setSetting(env, "refresh_token", t.refresh_token);
  return t.access_token;
}
async function graph(env, method, path, body, extraHeaders = {}) {
  const tok = await graphToken(env);
  const r = await fetch(GRAPH + path, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { "Content-Type": "application/json" } : {}), ...extraHeaders }, body: body ? JSON.stringify(body) : undefined });
  const data = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`OneDrive error ${r.status}: ${data?.error?.message || "unknown"}`);
  return data;
}
/* Streams a request body straight into OneDrive (no buffering – keeps CPU time tiny). */
async function streamToOneDrive(env, fullPath, bodyStream, size, conflict) {
  if (env.MOCK_GRAPH === "1") {
    await bodyStream.pipeTo(new WritableStream());
    const id = "mock-" + randomToken(6);
    return { id, webUrl: `https://onedrive.example/${encPath(fullPath)}` };
  }
  const sess = await graph(env, "POST", `/me/drive/root:/${encPath(fullPath)}:/createUploadSession`, { item: { "@microsoft.graph.conflictBehavior": conflict } });
  const fls = new FixedLengthStream(size);
  const pump = bodyStream.pipeTo(fls.writable);
  const r = await fetch(sess.uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes 0-${size - 1}/${size}` }, body: fls.readable });
  await pump;
  const item = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Upload failed (${r.status}): ${item?.error?.message || ""}`);
  return item;
}
async function shareLink(env, itemId) {
  if (env.MOCK_GRAPH === "1") return `https://1drv.example/view/${itemId}`;
  try { return (await graph(env, "POST", `/me/drive/items/${itemId}/createLink`, { type: "view", scope: "anonymous" })).link.webUrl; }
  catch { return (await graph(env, "GET", `/me/drive/items/${itemId}?$select=webUrl`)).webUrl; }
}
async function triggerRebuild(env) {
  if (!env.GH_TOKEN || !env.GH_REPO) return;
  await fetch(`https://api.github.com/repos/${env.GH_REPO}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.GH_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "amn2-consumption-worker", "Content-Type": "application/json" },
    body: JSON.stringify({ event_type: "rebuild-registers" }),
  }).catch(() => {});
}

// ------------------------------------------------------------------ public: submission
async function submit(req, env) {
  let p; try { p = await req.json(); } catch { return reject(env, "Invalid request."); }
  const errs = [];
  const co = await env.DB.prepare("SELECT * FROM companies WHERE code=?").bind(s(p?.company?.code, 20)).first();
  if (!co || !co.active || !safeEq(co.access_code, s(p.accessCode, 20)))
    return reject(env, "Company access code is wrong or the company is not active. Contact the Amunet II Environmental team.", 401);
  const st = STREAMS[s(p?.stream?.code, 5)];
  if (!st) errs.push("Select a valid consumption type.");
  const name = s(p?.submitter?.name, 80), pos = s(p?.submitter?.position, 80), phone = s(p?.submitter?.phone, 20).replace(/[\s\-()]/g, "");
  if (isBlank(name) || name.length < 5) errs.push("Your full name is missing.");
  if (isBlank(pos)) errs.push("Position is missing.");
  if (!/^\+?\d{8,15}$/.test(phone)) errs.push("Mobile number is not valid.");
  const d = s(p?.entry?.date, 10), today = cairoToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) errs.push("Delivery date is missing.");
  else if (d > today) errs.push("Delivery date cannot be in the future.");
  else if (d < PROJECT_START) errs.push(`Delivery date is before the project start (${PROJECT_START}).`);
  else if (daysBetween(d, today) > MAX_BACKDATE_DAYS) errs.push(`Entries older than ${MAX_BACKDATE_DAYS} days must go through the Environmental team.`);
  const qty = Number(p?.entry?.quantity), unit = s(p?.entry?.unit, 3);
  if (!(qty > 0) || qty > 1e7) errs.push("Quantity must be greater than zero.");
  if (!["L", "m3"].includes(unit)) errs.push("Unit must be L or m³.");
  const details = {};
  for (const [k, v] of Object.entries(p?.extras || {}).slice(0, 6)) { const val = s(v, 120); if (isBlank(val)) errs.push(`${k} is missing.`); details[s(k, 30)] = val; }
  const files = Array.isArray(p?.files) ? p.files : [];
  if (!files.length) errs.push("Attach the invoice / manifest.");
  if (files.length > MAX_FILES) errs.push(`Maximum ${MAX_FILES} files.`);
  files.forEach((f, i) => {
    if (!FILE_TYPES[f.contentType]) errs.push(`File ${i + 1}: only PDF, JPG or PNG.`);
    if (!(f.size > 5120 && f.size <= MAX_FILE_BYTES)) errs.push(`File ${i + 1}: size must be between 5 KB and 8 MB.`);
  });
  const hash = s(p.invoiceHash, 64).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(hash)) errs.push("Invoice file could not be fingerprinted – use an up-to-date browser.");
  if (errs.length) return reject(env, errs);

  const dup = await env.DB.prepare("SELECT ref_id, serial_no FROM entries WHERE invoice_hash=? AND state='submitted' AND IFNULL(review_status,'')<>'Rejected' LIMIT 1").bind(hash).first();
  if (dup) return reject(env, `This invoice file is already registered (Serial ${dup.serial_no}, ref ${dup.ref_id}). Do not submit the same invoice twice.`, 409);

  const qtyStd = +(unit === st.stdUnit ? qty : unit === "m3" ? qty * 1000 : qty / 1000).toFixed(4);
  const [Y, M, D] = d.split("-");
  const monthFolder = `${M} - ${MONTHS[+M - 1]}`;
  const folder = `${cleanFolder(co.folder)}/${st.name}/${Y}/${monthFolder}`;
  const ref = [PROJECT_CODE, p.stream.code, co.code, d.replace(/-/g, ""), randomToken(2).toUpperCase()].join("-");
  const token = randomToken(16);
  const fileMeta = files.map((f, i) => ({ i, role: i === 0 ? "invoice" : "supporting", originalName: s(f.originalName || f.fileName, 120), contentType: f.contentType, size: f.size, ext: FILE_TYPES[f.contentType] }));
  // serial = yyyy-MMdd-NN, NN = running number per company within this stream (atomic in one statement)
  await env.DB.prepare(`INSERT INTO entries (ref_id, serial_no, stream_code, company_code, company_name, entry_date, month, qty, unit, qty_std, std_unit, details, submitter_name, position, phone, remarks, invoice_hash, folder_path, files, state, upload_token, created_at)
    VALUES (?1, ?2 || '-' || printf('%02d', (SELECT COUNT(*)+1 FROM entries WHERE company_code=?4 AND stream_code=?3)), ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, 'uploading', ?20, ?21)`)
    .bind(ref, `${Y}-${M}${D}`, p.stream.code, co.code, co.name, d, `${Y}-${M}`, qty, unit, qtyStd, st.stdUnit, JSON.stringify(details), name, pos, phone, s(p.remarks, 500), hash, folder, JSON.stringify(fileMeta), token, new Date().toISOString()).run();
  const row = await env.DB.prepare("SELECT serial_no FROM entries WHERE ref_id=?").bind(ref).first();
  return json(env, { status: "pending_upload", refId: ref, serialNo: row.serial_no, uploadToken: token, files: fileMeta.map((f) => ({ i: f.i })) });
}

async function upload(req, env, ref, i) {
  const e = await env.DB.prepare("SELECT * FROM entries WHERE ref_id=?").bind(ref).first();
  if (!e || e.state !== "uploading" || !safeEq(e.upload_token, req.headers.get("X-Upload-Token"))) return reject(env, "Upload not allowed (expired or already completed).", 403);
  const files = JSON.parse(e.files);
  const f = files[i];
  if (!f) return reject(env, "Unknown file.", 400);
  const len = Number(req.headers.get("Content-Length"));
  if (len !== f.size) return reject(env, "File size does not match.", 400);
  const fname = `${e.serial_no}_${e.ref_id}_${i === 0 ? "INV" : "SUP" + i}.${f.ext}`;
  try {
    const item = await streamToOneDrive(env, `${e.folder_path}/${fname}`, req.body, f.size, "rename");
    f.itemId = item.id; f.fileName = item.name || fname; f.link = await shareLink(env, item.id);
  } catch (err) { return reject(env, `Could not save the file to OneDrive: ${err.message}. Try again.`, 502); }
  files[i] = f;
  await env.DB.prepare("UPDATE entries SET files=?, invoice_link=CASE WHEN ?=0 THEN ? ELSE invoice_link END WHERE ref_id=?").bind(JSON.stringify(files), i, f.link, ref).run();
  return json(env, { status: "uploaded", i });
}

async function finalize(req, env, ref, ctx) {
  const e = await env.DB.prepare("SELECT * FROM entries WHERE ref_id=?").bind(ref).first();
  if (!e || !safeEq(e.upload_token, req.headers.get("X-Upload-Token"))) return reject(env, "Not allowed.", 403);
  if (e.state === "submitted") return json(env, { status: "accepted", refId: ref, serialNo: e.serial_no });
  const files = JSON.parse(e.files);
  if (files.some((f) => !f.link)) return reject(env, "Not all files were uploaded – submit again.", 400);
  await env.DB.prepare("UPDATE entries SET state='submitted', submitted_at=?, upload_token=NULL WHERE ref_id=?").bind(new Date().toISOString(), ref).run();
  ctx.waitUntil(triggerRebuild(env));
  return json(env, { status: "accepted", refId: ref, serialNo: e.serial_no });
}

// ------------------------------------------------------------------ admin (review page + register builder)
async function admin(req, env, path, url, ctx) {
  const auth = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.ADMIN_KEY || !safeEq(auth, env.ADMIN_KEY)) return json(env, { error: "Wrong admin key." }, 401);
  const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};

  if (path === "/admin/status") {
    const connected = !!(await getSetting(env, "refresh_token")) || env.MOCK_GRAPH === "1";
    return json(env, { connected, account: await getSetting(env, "account"), registersFolder: await getSetting(env, REGISTERS_FOLDER_KEY), lastBuild: await getSetting(env, "last_build"), lastError: await getSetting(env, "last_error"), autoRebuild: !!(env.GH_TOKEN && env.GH_REPO), streams: STREAMS });
  }
  if (path === "/admin/settings") {
    if (body.registersFolder) await setSetting(env, REGISTERS_FOLDER_KEY, cleanFolder(body.registersFolder));
    return json(env, { ok: true });
  }
  if (path === "/admin/entries") {
    const q = url.searchParams, where = ["1=1"], args = [];
    if (q.get("state") !== "all") where.push("state='submitted'");
    for (const [k, col] of [["stream", "stream_code"], ["company", "company_code"], ["status", "review_status"]]) if (q.get(k)) { where.push(`${col}=?`); args.push(q.get(k)); }
    if (q.get("from")) { where.push("entry_date>=?"); args.push(q.get("from")); }
    if (q.get("to")) { where.push("entry_date<=?"); args.push(q.get("to")); }
    const rows = await env.DB.prepare(`SELECT * FROM entries WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 2000`).bind(...args).all();
    return json(env, { entries: rows.results.map(strip) });
  }
  if (path === "/admin/review") {
    const allowed = ["Pending", "Verified", "Query raised", "Rejected"];
    if (!allowed.includes(body.review_status)) return json(env, { error: "Bad status" }, 400);
    if (body.review_status === "Verified" && (isBlank(body.invoice_no) || isBlank(body.truck_plate) || isBlank(body.driver_name)))
      return json(env, { error: "To verify, record the invoice no., truck plate and driver name from the document. If any is missing on the invoice, reject it." }, 400);
    await env.DB.prepare("UPDATE entries SET review_status=?, invoice_no=?, truck_plate=?, driver_name=?, reviewed_by=?, review_comments=?, review_date=? WHERE ref_id=?")
      .bind(body.review_status, s(body.invoice_no, 60), s(body.truck_plate, 30), s(body.driver_name, 60), s(body.reviewed_by, 60), s(body.review_comments, 500), cairoToday(), s(body.ref_id, 60)).run();
    ctx.waitUntil(triggerRebuild(env));
    return json(env, { ok: true });
  }
  if (path === "/admin/companies" && req.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM companies ORDER BY sort, code").all();
    return json(env, { companies: rows.results });
  }
  if (path === "/admin/companies") {
    const code = s(body.code, 12).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code) return json(env, { error: "Code required (letters/numbers)." }, 400);
    const ex = await env.DB.prepare("SELECT * FROM companies WHERE code=?").bind(code).first();
    if (!ex) {
      if (isBlank(body.name) || isBlank(body.folder)) return json(env, { error: "Name and OneDrive folder are required." }, 400);
      const ac = randomCode();
      await env.DB.prepare("INSERT INTO companies (code,name,access_code,active,folder,focal,focal_mobile,sort,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
        .bind(code, s(body.name, 80), ac, 1, cleanFolder(body.folder), s(body.focal, 80), s(body.focal_mobile, 20), Number(body.sort) || 100, new Date().toISOString()).run();
    } else {
      await env.DB.prepare("UPDATE companies SET name=?, active=?, folder=?, focal=?, focal_mobile=?, sort=?, access_code=? WHERE code=?")
        .bind(s(body.name ?? ex.name, 80), body.active === undefined ? ex.active : body.active ? 1 : 0, cleanFolder(body.folder ?? ex.folder), s(body.focal ?? ex.focal, 80), s(body.focal_mobile ?? ex.focal_mobile, 20), Number(body.sort ?? ex.sort) || 100, body.regenerate ? randomCode() : ex.access_code, code).run();
    }
    ctx.waitUntil(triggerRebuild(env));
    return json(env, { ok: true, company: await env.DB.prepare("SELECT * FROM companies WHERE code=?").bind(code).first() });
  }
  if (path === "/admin/rebuild") { await triggerRebuild(env); return json(env, { ok: true, autoRebuild: !!(env.GH_TOKEN && env.GH_REPO) }); }
  if (path === "/admin/export") {
    const companies = (await env.DB.prepare("SELECT code,name,active,folder,sort FROM companies ORDER BY sort, code").all()).results;
    const entries = (await env.DB.prepare("SELECT * FROM entries WHERE state='submitted' ORDER BY entry_date, id").all()).results.map(strip);
    return json(env, { generatedAt: new Date().toISOString(), streams: STREAMS, companies, entries, registersFolder: await getSetting(env, REGISTERS_FOLDER_KEY) });
  }
  if (path.startsWith("/admin/register/") && req.method === "PUT") {
    const folder = await getSetting(env, REGISTERS_FOLDER_KEY);
    if (!folder) return json(env, { error: "Registers folder not set (review page → System)." }, 400);
    const name = decodeURIComponent(path.slice("/admin/register/".length)).replace(/[\\/]/g, "");
    if (!/\.xlsx$/i.test(name)) return json(env, { error: "Only .xlsx" }, 400);
    try {
      await streamToOneDrive(env, `${folder}/${name}`, req.body, Number(req.headers.get("Content-Length")), "replace");
      await setSetting(env, "last_build", new Date().toISOString());
      return json(env, { ok: true });
    } catch (err) { await setSetting(env, "last_error", `register upload: ${err.message}`); return json(env, { error: err.message }, 502); }
  }
  return json(env, { error: "Not found" }, 404);
}
function strip(e) { const { upload_token, ...rest } = e; rest.files = e.files ? JSON.parse(e.files) : []; rest.details = e.details ? JSON.parse(e.details) : {}; return rest; }

// ------------------------------------------------------------------ OneDrive sign-in (one time)
async function authStart(env, url) {
  if (!safeEq(url.searchParams.get("key"), env.ADMIN_KEY)) return new Response("Wrong admin key", { status: 401 });
  const state = randomToken(12);
  await setSetting(env, "oauth_state", state);
  const q = new URLSearchParams({ client_id: env.MS_CLIENT_ID, response_type: "code", redirect_uri: `${url.origin}/auth/callback`, response_mode: "query", scope: SCOPES, state, prompt: "select_account" });
  return Response.redirect(`${AUTH}/authorize?${q}`, 302);
}
async function authCallback(env, url) {
  const state = await getSetting(env, "oauth_state");
  if (!state || url.searchParams.get("state") !== state) return new Response("Invalid sign-in state – start again from the review page.", { status: 400 });
  if (url.searchParams.get("error")) return new Response("Sign-in failed: " + url.searchParams.get("error_description"), { status: 400 });
  const r = await fetch(`${AUTH}/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.MS_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET, grant_type: "authorization_code", code: url.searchParams.get("code"), redirect_uri: `${url.origin}/auth/callback`, scope: SCOPES }),
  });
  const t = await r.json();
  if (!r.ok) return new Response("Token exchange failed: " + (t.error_description || t.error), { status: 400 });
  await setSetting(env, "refresh_token", t.refresh_token);
  await setSetting(env, "access_token", t.access_token);
  await setSetting(env, "access_exp", String(Date.now() + t.expires_in * 1000));
  await setSetting(env, "oauth_state", "");
  await setSetting(env, "last_error", "");
  let who = "";
  try { const me = await graph(env, "GET", "/me"); who = me.userPrincipalName || me.mail || me.displayName || ""; await setSetting(env, "account", who); } catch {}
  return new Response(`<!doctype html><meta charset=utf-8><body style="font:16px system-ui;padding:40px"><h2>✓ OneDrive connected</h2><p>${who ? "Account: " + who.replace(/[<>&]/g, "") : ""}</p><p>You can close this tab and return to the review page.</p>`, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

// ------------------------------------------------------------------ router
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    try {
      await ensureSchema(env);
      if (path === "/" || path === "/health") return json(env, { ok: true, service: "Amunet II consumption API" });
      if (path === "/companies" && req.method === "GET") {
        const rows = await env.DB.prepare("SELECT code, name FROM companies WHERE active=1 ORDER BY sort, code").all();
        return json(env, { companies: rows.results });
      }
      if (path === "/submit" && req.method === "POST") return await submit(req, env);
      let m;
      if ((m = path.match(/^\/upload\/([A-Za-z0-9-]+)\/(\d)$/)) && req.method === "PUT") return await upload(req, env, m[1], +m[2]);
      if ((m = path.match(/^\/finalize\/([A-Za-z0-9-]+)$/)) && req.method === "POST") return await finalize(req, env, m[1], ctx);
      if (path.startsWith("/admin/")) return await admin(req, env, path, url, ctx);
      if (path === "/auth/start") return await authStart(env, url);
      if (path === "/auth/callback") return await authCallback(env, url);
      return json(env, { error: "Not found" }, 404);
    } catch (err) {
      return reject(env, `Server error: ${err.message}. Your entry was NOT saved – try again in a few minutes.`, 500);
    }
  },
  // daily cron: refresh the sign-in so it never expires (personal accounts expire after ~90 days unused)
  async scheduled(event, env, ctx) {
    await ensureSchema(env);
    ctx.waitUntil(graphToken(env).catch(() => {}));
  },
};
