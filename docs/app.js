/* Amunet II – Consumption Tracking System – front-end logic
   No edits needed here for routine changes: use config.js. */
(function () {
  "use strict";
  const C = window.AMN2_CONFIG;
  const $ = (id) => document.getElementById(id);
  const form = $("entryForm");
  const API = (C.apiBase || "").replace(/\/+$/, "");
  const DEMO = !API;
  let COMPANIES = C.companies.filter((c) => c.active);
  const HISTORY_KEY = "amn2_history_v1";
  const PLACEHOLDER_VALUES = ["-", "--", ".", "na", "n/a", "n.a", "none", "nil", "null", "unknown", "?", "0", "x", "xx", "xxx", "test", "لا يوجد", "لايوجد", "غير معروف"];
  const ICONS = {
    fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M3 21h13M15 9h2a2 2 0 0 1 2 2v6a1.5 1.5 0 0 0 3 0V8l-3-3M7 7h5"/>',
    droplet: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    bottle: '<path d="M10 2h4M10 2v3l-2 3v13a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1V8l-2-3V2M8 12h8"/>',
    crane: '<path d="M4 21h8M7 21V4l12 3M7 4l5 4M19 7v5M17 12h4v3h-4zM7 9h4"/>',
    toilet: '<path d="M6 3h5v7H6zM4 10h16a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6zM9 16l-1 5h8l-1-5"/>'
  };

  let selectedStream = null;
  let selectedUnit = null;
  let files = [];
  let resetting = false;

  // ---------- helpers ----------
  const todayISO = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
  const toStd = (q, unit, std) => (unit === std ? q : unit === "m3" ? q * 1000 : q / 1000);
  const unitLabel = (u) => (u === "m3" ? "m³" : "L");
  const fmt = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 3 });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const val = (id) => ($(id) ? $(id).value.trim() : "");
  const isPlaceholder = (s) => PLACEHOLDER_VALUES.includes(s.trim().toLowerCase());
  const history = () => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; } };

  function refId(streamCode, coCode, date) {
    const rnd = Math.random().toString(36).slice(2, 6).toUpperCase();
    return [C.project.code, streamCode, coCode, date.replace(/-/g, ""), rnd].join("-");
  }

  // ---------- build UI from config ----------
  function init() {
    const br = C.branding || {};
    [["logoLeft", br.leftLogo], ["logoRight", br.rightLogo]].forEach(([id, l]) => {
      const box = $(id); if (!l) return;
      const img = new Image(); img.alt = l.alt; img.src = l.src;
      img.onload = () => { box.innerHTML = ""; box.appendChild(img); box.classList.add("has-img"); };
      box.textContent = l.alt; // text placeholder until the image loads
    });
    $("projLine").textContent = `${C.project.name} · ${C.project.capacity} · ${C.project.country} · EPC ${C.project.epc}`;
    if (C.project.contactEmail) $("footContact").innerHTML = `Questions: <a href="mailto:${esc(C.project.contactEmail)}">${esc(C.project.contactEmail)}</a>`;
    if (DEMO) { $("modeBanner").hidden = false; $("modeBanner").textContent = "DEMO MODE – entries are validated but NOT sent to OneDrive. (Set apiBase in config.js to go live.)"; }

    renderCompanies();
    if (!DEMO) fetch(API + "/companies").then((r) => r.json()).then((d) => {
      if (d.companies && d.companies.length) { const keep = val("company"); COMPANIES = d.companies; renderCompanies(); if (keep) $("company").value = keep; }
    }).catch(() => {});

    $("streamPicker").innerHTML = C.streams.map((s) => `
      <button type="button" class="stream" role="radio" aria-checked="false" data-code="${s.code}" style="--c:${s.color}">
        <span class="unitTag">${unitLabel(s.stdUnit)}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[s.icon] || ICONS.droplet}</svg>
        <b>${esc(s.name)}</b><span lang="ar" dir="rtl">${esc(s.ar || "")}</span>
      </button>`).join("");
    $("streamPicker").addEventListener("click", (e) => { const b = e.target.closest(".stream"); if (b) selectStream(b.dataset.code); });

    const r = C.rules;
    $("fileRules").textContent = `PDF, JPG or PNG · max ${r.maxFileMB} MB each · up to ${r.maxFiles} files (first file = invoice/manifest)`;
    const t = todayISO();
    $("entryDate").max = t; $("entryDate").min = C.project.projectStartDate;
    $("entryDate").value = t;

    $("files").addEventListener("change", (e) => { addFiles(e.target.files); e.target.value = ""; });
    const dz = $("dropZone");
    ["dragover", "dragenter"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
    ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
    dz.addEventListener("drop", (e) => addFiles(e.dataTransfer.files));

    $("quantity").addEventListener("input", updateHints);
    form.addEventListener("input", (e) => clearFieldError(e.target));
    form.addEventListener("change", (e) => clearFieldError(e.target));
    form.addEventListener("submit", onSubmit);
    form.addEventListener("reset", () => { if (!resetting) setTimeout(() => resetState(false), 0); });
    $("newEntryBtn").addEventListener("click", () => { $("receipt").hidden = true; form.hidden = false; resetState(true); window.scrollTo(0, 0); });

    // keep company/submitter between entries on the same device
    try {
      const p = JSON.parse(localStorage.getItem("amn2_profile") || "{}");
      ["company", "submitterName", "submitterRole", "submitterPhone"].forEach((k) => { if (p[k]) $(k).value = p[k]; });
    } catch {}
    renderHistory();
  }

  function renderCompanies() {
    $("company").innerHTML = '<option value="">Select your company…</option>' +
      COMPANIES.map((c) => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join("");
  }

  function selectStream(code) {
    selectedStream = C.streams.find((s) => s.code === code);
    document.querySelectorAll(".stream").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.code === code)));
    document.documentElement.style.setProperty("--stream", selectedStream.color);
    $("streamError").hidden = true;
    selectedUnit = selectedStream.units[0];
    $("unitPicker").innerHTML = selectedStream.units.map((u) => `<button type="button" role="radio" data-u="${u}" aria-checked="${u === selectedUnit}">${u === "m3" ? "Cubic metre (m³)" : "Litre (L)"}</button>`).join("");
    $("unitPicker").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; selectedUnit = b.dataset.u; [...$("unitPicker").children].forEach((x) => x.setAttribute("aria-checked", String(x === b))); updateHints(); };
    $("extraFields").innerHTML = (selectedStream.extraFields || []).map((f) => {
      const lab = `<label for="x_${f.id}">${esc(f.label)} <span class="ar">${esc(f.ar || "")}</span></label>`;
      if (f.type === "select") return `<div class="field">${lab}<select id="x_${f.id}" data-extra="${f.id}" ${f.required ? "required" : ""}><option value="">Select…</option>${f.options.map((o) => `<option>${esc(o)}</option>`).join("")}</select></div>`;
      return `<div class="field">${lab}<input id="x_${f.id}" data-extra="${f.id}" type="${f.type === "number" ? "number" : "text"}" ${f.type === "number" ? 'min="0" step="1" inputmode="numeric"' : ""} placeholder="${esc(f.placeholder || "")}" ${f.required ? "required" : ""}></div>`;
    }).join("");
    updateHints();
  }

  function updateHints() {
    if (!selectedStream) return;
    const q = parseFloat(val("quantity"));
    const s = selectedStream;
    if (q > 0) {
      const std = toStd(q, selectedUnit, s.stdUnit);
      $("stdHint").hidden = false;
      $("stdHintText").textContent = `Register value: ${fmt(std)} ${unitLabel(s.stdUnit)} (${s.name} register totals in ${unitLabel(s.stdUnit)}).`;
      const high = std > s.maxPerEntry;
      $("highQtyWrap").hidden = !high;
      $("highQtyText").textContent = `This is above the normal maximum for a single ${s.name} entry (${fmt(s.maxPerEntry)} ${unitLabel(s.stdUnit)}). I confirm the quantity is correct and have explained it in Remarks.`;
    } else { $("stdHint").hidden = true; $("highQtyWrap").hidden = true; }
  }

  // ---------- files ----------
  function addFiles(list) {
    for (const f of list) {
      if (files.length >= C.rules.maxFiles) { alertFiles(`Only ${C.rules.maxFiles} files allowed.`); break; }
      files.push(f);
    }
    renderFiles();
  }
  function fileProblem(f) {
    if (!C.rules.allowedFileTypes.includes(f.type)) return "Only PDF, JPG or PNG accepted";
    if (f.size > C.rules.maxFileMB * 1048576) return `Larger than ${C.rules.maxFileMB} MB – compress or rescan`;
    if (f.size < 5 * 1024) return "File looks empty or corrupted – rescan";
    return "";
  }
  function renderFiles() {
    $("fileList").innerHTML = files.map((f, i) => {
      const p = fileProblem(f);
      return `<li class="${p ? "bad" : ""}"><span>${i === 0 ? "<b>Invoice/manifest:</b> " : "Supporting: "}${esc(f.name)} · ${(f.size / 1048576).toFixed(2)} MB${p ? ` – <b>${p}</b>` : ""}</span><button type="button" data-i="${i}" aria-label="Remove ${esc(f.name)}">✕</button></li>`;
    }).join("");
    $("fileList").onclick = (e) => { const b = e.target.closest("button"); if (b) { files.splice(+b.dataset.i, 1); renderFiles(); } };
  }
  function alertFiles(msg) { showErrors([{ id: "dropZone", msg }]); }

  // ---------- validation ----------
  function validate() {
    const errs = [];
    const add = (id, msg) => errs.push({ id, msg });
    const req = (id, label, min = 2) => {
      const v = val(id);
      if (!v) add(id, `${label} is missing.`);
      else if (isPlaceholder(v)) add(id, `${label} cannot be "${v}" – enter the actual value from the document.`);
      else if (v.length < min) add(id, `${label} looks incomplete.`);
      return v;
    };

    // 1. company
    if (!val("company")) add("company", "Select your company.");
    req("accessCode", "Company access code", 4);
    const name = req("submitterName", "Your full name", 5);
    if (name && !/\s/.test(name)) add("submitterName", "Enter your full name (first and last name).");
    req("submitterRole", "Position");
    const phone = val("submitterPhone").replace(/[\s\-()]/g, "");
    if (!/^\+?\d{8,15}$/.test(phone)) add("submitterPhone", "Enter a valid mobile number.");

    // 2. stream
    if (!selectedStream) add("streamPicker", `Select the consumption type (${C.streams.map((s) => s.name).join(", ")}).`);

    // 3. date and quantity
    const t = todayISO();
    const d = val("entryDate");
    if (!d) add("entryDate", "Delivery / consumption date is missing.");
    else if (d > t) add("entryDate", "Date cannot be in the future.");
    else if (d < C.project.projectStartDate) add("entryDate", `Date is before the project start (${C.project.projectStartDate}).`);
    else if (daysBetween(d, t) > C.rules.maxBackdateDays) add("entryDate", `Entries older than ${C.rules.maxBackdateDays} days must be submitted through the Environmental team.`);
    const q = parseFloat(val("quantity"));
    if (!(q > 0)) add("quantity", "Quantity must be greater than zero.");
    if (selectedStream) {
      (selectedStream.extraFields || []).forEach((f) => {
        const v = val("x_" + f.id);
        if (f.required && !v) add("x_" + f.id, `${f.label} is missing.`);
        else if (v && isPlaceholder(v)) add("x_" + f.id, `${f.label} cannot be "${v}".`);
        else if (f.type === "number" && v && !(parseFloat(v) > 0)) add("x_" + f.id, `${f.label} must be greater than zero.`);
      });
    }

    if (!$("docComplete").checked) add("docComplete", "Confirm the uploaded document is clear and shows all required data.");
    const remarks = val("remarks");
    // 5. files and declarations
    if (!files.length) add("dropZone", "Attach the invoice / manifest.");
    files.forEach((f) => { const p = fileProblem(f); if (p) add("dropZone", `${f.name}: ${p}.`); });
    if (selectedStream && q > 0 && toStd(q, selectedUnit, selectedStream.stdUnit) > selectedStream.maxPerEntry) {
      if (!$("highQtyConfirm").checked) add("highQtyConfirm", "Confirm the unusually high quantity.");
      if (remarks.length < 10) add("remarks", "Explain the unusually high quantity in Remarks.");
    }
    if (!$("declaration").checked) add("declaration", "Tick the declaration.");

    return errs;
  }

  function clearFieldError(el) {
    const f = el.closest(".field"); if (!f) return;
    f.classList.remove("invalid"); f.querySelectorAll(".field-error").forEach((x) => x.remove());
  }
  function showErrors(errs, title) {
    document.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
    document.querySelectorAll(".field .field-error").forEach((x) => x.remove());
    const box = $("errorSummary");
    box.innerHTML = `<h3>${esc(title || "Entry not accepted – please correct and re-submit")}</h3><p lang="ar" dir="rtl" class="hint" style="margin:0 0 6px">لم يتم قبول البيان – برجاء استكمال البيانات الناقصة وإعادة الرفع</p><ul>${errs.map((e) => `<li><a href="#${e.id || ""}">${esc(e.msg)}</a></li>`).join("")}</ul>`;
    box.hidden = false;
    errs.forEach((e) => {
      const el = e.id && $(e.id); if (!el) return;
      if (e.id === "streamPicker") { $("streamError").textContent = e.msg; $("streamError").hidden = false; return; }
      const f = el.closest(".field");
      if (f) { f.classList.add("invalid"); if (!f.querySelector(".field-error")) f.insertAdjacentHTML("beforeend", `<p class="field-error">${esc(e.msg)}</p>`); }
    });
    box.focus(); box.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // ---------- submit ----------
  async function sha256(f) {
    try { const buf = await crypto.subtle.digest("SHA-256", await f.arrayBuffer()); return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join(""); }
    catch { return ""; }
  }
  const setOverlay = (t) => { $("overlayText").textContent = t; };

  async function onSubmit(e) {
    e.preventDefault();
    const errs = validate();
    if (errs.length) return showErrors(errs);
    $("errorSummary").hidden = true;

    const s = selectedStream, co = COMPANIES.find((c) => c.code === val("company"));
    const q = parseFloat(val("quantity"));
    const extras = {};
    document.querySelectorAll("[data-extra]").forEach((el) => (extras[el.dataset.extra] = el.value.trim()));
    const ref = refId(s.code, co.code, val("entryDate"));
    const payload = {
      schema: "amn2-consumption-v1",
      refId: ref,
      submittedAtUtc: new Date().toISOString(),
      accessCode: val("accessCode"),
      company: { code: co.code, name: co.name },
      stream: { code: s.code, name: s.name, stdUnit: s.stdUnit },
      submitter: { name: val("submitterName"), position: val("submitterRole"), phone: val("submitterPhone") },
      entry: { date: val("entryDate"), month: val("entryDate").slice(0, 7), year: val("entryDate").slice(0, 4), monthFolder: val("entryDate").slice(5, 7) + " - " + new Date(val("entryDate") + "T12:00:00").toLocaleString("en-GB", { month: "long" }), quantity: q, unit: selectedUnit, quantityStd: +toStd(q, selectedUnit, s.stdUnit).toFixed(4), highQuantityConfirmed: $("highQtyConfirm").checked },
      invoiceHash: "",
      extras,
      remarks: val("remarks"),
      files: []
    };

    setOverlay("Preparing…"); $("overlay").hidden = false; $("submitBtn").disabled = true;
    try {
      payload.invoiceHash = await sha256(files[0]);
      const dup = payload.invoiceHash && history().find((h) => h.hash === payload.invoiceHash);
      if (dup) return showErrors([{ id: "dropZone", msg: `This invoice file was already submitted (ref ${dup.ref}). Do not submit the same invoice twice.` }]);
      payload.files = files.map((f, i) => ({ role: i === 0 ? "invoice" : "supporting", originalName: f.name, contentType: f.type, size: f.size }));
      let result;
      if (DEMO) {
        await new Promise((r) => setTimeout(r, 900));
        result = { status: "accepted", refId: ref, demo: true };
      } else {
        const fail = (body, status) => showErrors((body.errors && body.errors.length ? body.errors : [`Server returned ${status}. Try again; if it repeats, contact the Environmental team.`]).map((m) => ({ id: "", msg: m })), "Entry rejected – please correct and re-submit");
        setOverlay("Checking your entry…");
        let resp = await fetch(API + "/submit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
        let body = await resp.json().catch(() => ({}));
        if (!resp.ok || body.status !== "pending_upload") return fail(body, resp.status);
        const { refId, uploadToken } = body;
        for (let i = 0; i < files.length; i++) {
          setOverlay(`Uploading file ${i + 1} of ${files.length} to OneDrive…`);
          const up = await fetch(`${API}/upload/${refId}/${i}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream", "X-Upload-Token": uploadToken }, body: files[i] });
          const ub = await up.json().catch(() => ({}));
          if (!up.ok) return fail(ub, up.status);
        }
        setOverlay("Saving to the register…");
        resp = await fetch(`${API}/finalize/${refId}`, { method: "POST", headers: { "X-Upload-Token": uploadToken } });
        body = await resp.json().catch(() => ({}));
        if (!resp.ok || body.status !== "accepted") return fail(body, resp.status);
        result = body;
      }
      saveHistory(payload, result.refId || ref);
      localStorage.setItem("amn2_profile", JSON.stringify({ company: co.code, submitterName: payload.submitter.name, submitterRole: payload.submitter.position, submitterPhone: payload.submitter.phone }));
      showReceipt(payload, result);
    } catch (err) {
      showErrors([{ id: "", msg: "Could not reach the server (no network or the link is blocked). Your entry was NOT saved – try again when you have signal." }], "Submission failed");
    } finally {
      $("overlay").hidden = true; $("submitBtn").disabled = false;
    }
  }

  function saveHistory(p, ref) {
    const h = history();
    h.unshift({ ref, date: p.entry.date, company: p.company.code, stream: p.stream.code, streamName: p.stream.name, qty: `${fmt(p.entry.quantity)} ${unitLabel(p.entry.unit)}`, file: p.files[0].originalName, hash: p.invoiceHash });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h.slice(0, 20)));
    renderHistory();
  }
  function renderHistory() {
    const h = history();
    $("historyCard").hidden = !h.length;
    $("historyTable").tBodies[0].innerHTML = h.map((r) => `<tr><td>${esc(r.ref)}</td><td>${esc(r.date)}</td><td>${esc(r.company)}</td><td>${esc(r.streamName)}</td><td>${esc(r.qty)}</td><td>${esc(r.file || r.invoiceNo || "")}</td></tr>`).join("");
  }
  function showReceipt(p, result) {
    $("rcptRef").textContent = result.refId || p.refId;
    if (result.serialNo) $("rcptRef").textContent += "  ·  Serial " + result.serialNo;
    const rows = [["Company", p.company.name], ["Type", p.stream.name], ["Date", p.entry.date], ["Quantity", `${fmt(p.entry.quantity)} ${unitLabel(p.entry.unit)} (= ${fmt(p.entry.quantityStd)} ${unitLabel(p.stream.stdUnit)})`], ["Invoice file", p.files[0].originalName], ["Files", p.files.length], ["Submitted by", p.submitter.name]];
    $("rcptBody").innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("");
    $("rcptNote").textContent = result.demo ? "Demo mode: nothing was sent. Keep this reference for your records." : "Saved to the Amunet II register. Keep this reference – the Environmental team will verify the invoice.";
    form.hidden = true; $("receipt").hidden = false; window.scrollTo(0, 0);
  }

  function resetState(keepProfile) {
    const p = keepProfile ? { company: val("company"), submitterName: val("submitterName"), submitterRole: val("submitterRole"), submitterPhone: val("submitterPhone") } : null;
    resetting = true; form.reset(); resetting = false;
    if (p) Object.entries(p).forEach(([k, v]) => ($(k).value = v));
    selectedStream = null; selectedUnit = null; files = [];
    document.querySelectorAll(".stream").forEach((b) => b.setAttribute("aria-checked", "false"));
    $("unitPicker").innerHTML = '<p class="hint" style="margin:8px">Select a type first</p>'; $("extraFields").innerHTML = "";
    $("stdHint").hidden = true; $("highQtyWrap").hidden = true; $("errorSummary").hidden = true;
    document.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
    document.querySelectorAll(".field-error").forEach((x) => { if (x.id !== "streamError") x.remove(); else x.hidden = true; });
    $("entryDate").value = todayISO();
    renderFiles();
  }

  init();
  resetState(true);
})();
