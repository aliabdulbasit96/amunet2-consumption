/* Amunet II – review page logic */
(function () {
  "use strict";
  const C = window.AMN2_CONFIG;
  const API = (C.apiBase || "").replace(/\/+$/, "");
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 3 });
  const unitL = (u) => (u === "m3" ? "m³" : "L");
  let KEY = sessionStorage.getItem("amn2_admin") || "";
  let STATUS = null, ENTRIES = [], COS = [], current = null;

  // logos (same as the form)
  const br = C.branding || {};
  [["logoLeft", br.leftLogo], ["logoRight", br.rightLogo]].forEach(([id, l]) => {
    if (!l) return; const box = $(id); box.textContent = l.alt;
    const img = new Image(); img.alt = l.alt; img.src = l.src; img.onload = () => { box.innerHTML = ""; box.appendChild(img); box.classList.add("has-img"); };
  });

  async function call(method, path, body) {
    const r = await fetch(API + path, { method, headers: { Authorization: "Bearer " + KEY, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || (d.errors || []).join(" ") || "HTTP " + r.status);
    return d;
  }
  function flash(msg, ok = true) { $("flash").innerHTML = `<div class="msg ${ok ? "ok" : "err"}">${esc(msg)}</div>`; setTimeout(() => ($("flash").innerHTML = ""), 6000); }

  async function login() {
    if (!API) { $("loginMsg").textContent = "Set apiBase in config.js first."; return; }
    KEY = $("adminKey").value.trim() || KEY;
    try {
      STATUS = await call("GET", "/admin/status");
      sessionStorage.setItem("amn2_admin", KEY);
      $("loginCard").hidden = true; $("app").hidden = false;
      $("fStream").innerHTML = '<option value="">All</option>' + Object.entries(STATUS.streams).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("");
      $("eBy").value = localStorage.getItem("amn2_reviewer") || "";
      await loadCompanies(); await loadEntries(); renderSystem();
    } catch (e) { $("loginMsg").textContent = e.message; }
  }
  $("loginBtn").onclick = login;
  $("adminKey").addEventListener("keydown", (e) => { if (e.key === "Enter") login(); });
  if (KEY) login();

  document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
    document.querySelectorAll(".tabs button").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    ["review", "companies", "system"].forEach((t) => ($("t-" + t).hidden = t !== b.dataset.t));
    if (b.dataset.t === "system") refreshStatus();
  }));

  // ---------------- review
  async function loadEntries() {
    const q = new URLSearchParams();
    [["stream", "fStream"], ["company", "fCompany"], ["status", "fStatus"], ["from", "fFrom"], ["to", "fTo"]].forEach(([k, id]) => { if ($(id).value) q.set(k, $(id).value); });
    ENTRIES = (await call("GET", "/admin/entries?" + q)).entries;
    const cnt = (s) => ENTRIES.filter((e) => (e.review_status || "Pending") === s).length;
    $("stats").innerHTML = ["Pending", "Query raised", "Verified", "Rejected"].map((s) => `<span class="stat"><b>${cnt(s)}</b> ${s}</span>`).join("") + `<span class="stat"><b>${ENTRIES.length}</b> shown</span>`;
    const SN = STATUS.streams;
    $("tbl").tBodies[0].innerHTML = ENTRIES.map((e, i) => {
      const st = e.review_status || "Pending";
      return `<tr class="row" data-i="${i}"><td>${esc(e.serial_no)}</td><td>${esc(e.entry_date)}</td><td>${esc(e.company_name)}</td><td>${esc(SN[e.stream_code]?.name || e.stream_code)}</td><td class="qty">${fmt(e.qty)} ${unitL(e.unit)}</td><td>${esc(e.submitter_name)}</td><td>${e.invoice_link ? `<a href="${esc(e.invoice_link)}" target="_blank" rel="noopener">Open ↗</a>` : "–"}</td><td><span class="pill p-${st.split(" ")[0]}">${esc(st)}</span></td></tr>`;
    }).join("") || '<tr><td colspan="8">No entries for this filter.</td></tr>';
  }
  ["fStream", "fCompany", "fStatus", "fFrom", "fTo"].forEach((id) => $(id).addEventListener("change", loadEntries));
  $("reload").onclick = loadEntries;
  $("tbl").addEventListener("click", (ev) => {
    if (ev.target.closest("a")) return;
    const tr = ev.target.closest("tr.row"); if (!tr) return;
    document.querySelectorAll("tr.sel").forEach((x) => x.classList.remove("sel")); tr.classList.add("sel");
    current = ENTRIES[+tr.dataset.i];
    const e = current, det = Object.entries(e.details || {}).map(([k, v]) => `${k}: ${v}`).join(" · ");
    $("edTitle").textContent = `${e.serial_no} · ${e.company_name} · ${STATUS.streams[e.stream_code]?.name}`;
    $("edInfo").textContent = `${e.entry_date} · ${fmt(e.qty)} ${unitL(e.unit)} · by ${e.submitter_name} (${e.position}, ${e.phone})${det ? " · " + det : ""}${e.remarks ? " · Remarks: " + e.remarks : ""} · ${Math.max(0, (e.files || []).length - 1)} supporting file(s)`;
    $("eInv").value = e.invoice_no || ""; $("eTruck").value = e.truck_plate || ""; $("eDriver").value = e.driver_name || ""; $("eComm").value = e.review_comments || "";
    $("eOpen").href = e.invoice_link || "#";
    $("editor").hidden = false; $("eInv").focus();
  });
  document.querySelectorAll("#editor [data-s]").forEach((b) => (b.onclick = async () => {
    if (!current) return;
    const st = b.dataset.s;
    if ((st === "Rejected" || st === "Query raised") && !$("eComm").value.trim()) { flash("Write what is missing/wrong in Review comments – the company needs it to re-submit.", false); $("eComm").focus(); return; }
    localStorage.setItem("amn2_reviewer", $("eBy").value.trim());
    try {
      await call("POST", "/admin/review", { ref_id: current.ref_id, review_status: st, invoice_no: $("eInv").value, truck_plate: $("eTruck").value, driver_name: $("eDriver").value, reviewed_by: $("eBy").value, review_comments: $("eComm").value });
      flash(`${current.serial_no} marked ${st}.`); $("editor").hidden = true; current = null; await loadEntries();
    } catch (e) { flash(e.message, false); }
  }));

  // ---------------- companies
  async function loadCompanies() {
    COS = (await call("GET", "/admin/companies")).companies;
    $("fCompany").innerHTML = '<option value="">All</option>' + COS.map((c) => `<option value="${esc(c.code)}">${esc(c.name)}</option>`).join("");
    $("coTbl").tBodies[0].innerHTML = COS.map((c) => `<tr data-code="${esc(c.code)}"><td><b>${esc(c.code)}</b></td><td>${esc(c.name)}</td><td class="code">${esc(c.access_code)}</td>
      <td>${c.active ? "Yes" : "<b style='color:#b42318'>No</b>"}</td><td style="white-space:normal;max-width:320px">${esc(c.folder)}</td><td>${esc(c.focal || "")} ${esc(c.focal_mobile || "")}</td>
      <td><button class="btn ghost" data-a="msg" type="button">Copy login message</button> <button class="btn ghost" data-a="regen" type="button">New code</button> <button class="btn ghost" data-a="toggle" type="button">${c.active ? "Deactivate" : "Activate"}</button> <button class="btn ghost" data-a="edit" type="button">Edit</button></td></tr>`).join("");
  }
  $("cName").addEventListener("input", () => {
    if ($("cFolder").dataset.touched) return;
    const base = (C.defaultCompanyFolderRoot || "/Amunet II/3- Consumption/Subcontractors").replace(/\/+$/, "");
    $("cFolder").value = $("cName").value.trim() ? `${base}/${$("cName").value.trim()}` : "";
  });
  $("cFolder").addEventListener("input", () => ($("cFolder").dataset.touched = "1"));
  $("addCo").onclick = async () => {
    try {
      const d = await call("POST", "/admin/companies", { code: $("cCode").value, name: $("cName").value, folder: $("cFolder").value, sort: $("cSort").value, focal: $("cFocal").value, focal_mobile: $("cMobile").value });
      flash(`${d.company.name} added. Access code ${d.company.access_code}. It appears in the form immediately.`);
      ["cCode", "cName", "cFolder", "cFocal", "cMobile"].forEach((id) => ($(id).value = "")); delete $("cFolder").dataset.touched;
      await loadCompanies();
    } catch (e) { flash(e.message, false); }
  };
  $("coTbl").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button[data-a]"); if (!b) return;
    const c = COS.find((x) => x.code === b.closest("tr").dataset.code);
    try {
      if (b.dataset.a === "msg") {
        const link = location.href.replace(/admin\.html.*$/, "");
        const txt = `Amunet II – consumption reporting\nLink: ${link}\nCompany: ${c.name}\nAccess code: ${c.access_code}\n\nOne entry per invoice/manifest. The photo/PDF must clearly show invoice no., date, truck no., driver name, quantity and receiver signature – incomplete invoices are rejected.\n\nرابط تسجيل الاستهلاك – إدخال واحد لكل فاتورة، ويجب أن توضح الفاتورة رقمها والتاريخ ورقم السيارة واسم السائق والكمية وتوقيع المستلم.`;
        await navigator.clipboard.writeText(txt).then(() => flash("Login message copied – paste it in WhatsApp to the focal point."), () => prompt("Copy this message:", txt));
        return;
      }
      if (b.dataset.a === "regen" && !confirm(`Create a new access code for ${c.name}? The old code stops working immediately.`)) return;
      if (b.dataset.a === "edit") {
        const name = prompt("Company name", c.name); if (name === null) return;
        const folder = prompt("OneDrive folder", c.folder); if (folder === null) return;
        const sort = prompt("Order in registers (number)", c.sort); if (sort === null) return;
        await call("POST", "/admin/companies", { code: c.code, name, folder, sort });
      } else {
        await call("POST", "/admin/companies", { code: c.code, ...(b.dataset.a === "regen" ? { regenerate: true } : { active: !c.active }) });
      }
      flash("Saved."); await loadCompanies();
    } catch (e) { flash(e.message, false); }
  });

  // ---------------- system
  async function refreshStatus() { try { STATUS = await call("GET", "/admin/status"); renderSystem(); } catch (e) { flash(e.message, false); } }
  function renderSystem() {
    const s = STATUS;
    $("sysInfo").innerHTML = `<table><tbody>
      <tr><th>OneDrive</th><td>${s.connected ? `<b style="color:#067647">Connected</b> ${esc(s.account || "")}` : '<b style="color:#b42318">Not connected – click Connect OneDrive</b>'}</td></tr>
      <tr><th>Registers folder</th><td>${esc(s.registersFolder || "not set")}</td></tr>
      <tr><th>Registers last published</th><td>${esc(s.lastBuild ? new Date(s.lastBuild).toLocaleString("en-GB") : "never")}</td></tr>
      <tr><th>Instant rebuild after each entry</th><td>${s.autoRebuild ? "On" : "Off (hourly only) – add GH_TOKEN and GH_REPO to the Worker"}</td></tr>
      <tr><th>Last error</th><td>${esc(s.lastError || "none")}</td></tr></tbody></table>`;
    $("regFolder").value = s.registersFolder || "";
  }
  $("saveReg").onclick = async () => { try { await call("POST", "/admin/settings", { registersFolder: $("regFolder").value }); flash("Registers folder saved."); refreshStatus(); } catch (e) { flash(e.message, false); } };
  $("connect").onclick = () => window.open(`${API}/auth/start?key=${encodeURIComponent(KEY)}`, "_blank");
  $("rebuild").onclick = async () => { try { const d = await call("POST", "/admin/rebuild"); flash(d.autoRebuild ? "Rebuild started – registers update in about 1–2 minutes." : "Instant rebuild is off; registers update on the hourly run. (Or run the GitHub action by hand.)", d.autoRebuild); } catch (e) { flash(e.message, false); } };
})();
