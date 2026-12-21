// Rangeview tool count — phone app for the shop crews and an office view.
(() => {
  const C = window.RV_CONFIG;
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true }
  });

  const $app = document.getElementById("app");
  const $hdrBtn = document.getElementById("hdrBtn");
  const $toast = document.getElementById("toast");

  const S = {
    me: null, crew: [], tools: [], byKey: new Map(), byId: new Map(),
    counts: [], spots: [], baseStatus: [], base: null, spot: null, detail: "",
    pick: null, typed: "", decision: "unsure", from: "spot"
  };

  // ---------- helpers ----------
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const keyOf = s => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const when = t => t ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  const crewName = id => (S.crew.find(c => c.id === id) || {}).name || "someone";
  const condLabel = { good: "In service", repair: "Out of service", scrap: "Salvage" };
  const certLabel = v => v === true ? "Certified" : v === false ? "Not certified" : "";
  const decLabel = { keep: "Keep", sell: "Sell", scrap: "Salvage", unsure: "Not sure" };
  const DECISIONS = ["keep", "scrap", "unsure"];
  // paint colour and where the tool goes for each decision
  const MARK = {
    keep: { paint: "Yellow", hex: "#f5c400", go: "Leave it where it is." },
    sell: { paint: "White", hex: "#ffffff", go: "" },
    scrap: { paint: "Red", hex: "#d32f2f", go: "Move it to the SALVAGE pallet." },
    unsure: { paint: "Yellow", hex: "#f5c400", go: "Leave it where it is. Ted decides." }
  };
  // second mark for anything out of service (beside the yellow)
  const REPAIR = { paint: "Blue", hex: "#1565c0" };
  const dot = k => `<span class="dot" style="background:${k === "repair" ? REPAIR.hex : MARK[k].hex}"></span>`;
  // office's call wins over the crew's
  const finalDec = c => c.office_decision || c.decision || "unsure";
  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg; $toast.classList.remove("hide");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $toast.classList.add("hide"), 2600);
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { } }
  function header(title, showHome) {
    document.getElementById("title").textContent = title;
    $hdrBtn.classList.toggle("hide", !showHome);
  }
  $hdrBtn.onclick = () => home();

  async function fetchAll(table, select, order) {
    const out = []; const size = 1000;
    for (let from = 0; ; from += size) {
      let q = sb.from(table).select(select).range(from, from + size - 1);
      if (order) q = q.order(order, { ascending: true });
      const { data, error } = await q;
      if (error) throw error;
      out.push(...data);
      if (data.length < size) break;
    }
    return out;
  }

  async function loadData() {
    const [tools, counts, spots, crew, baseStatus] = await Promise.all([
      fetchAll("tools", "id,serial,serial_key,classification,type,sub_type,description,fp_location,fp_status,od_size", "id"),
      fetchAll("counts", "*", "id"),
      fetchAll("areas", "*", "id"),
      fetchAll("crew", "id,name,base,role,email", "name"),
      fetchAll("base_status", "*", "base")
    ]);
    S.tools = tools; S.counts = counts; S.spots = spots; S.crew = crew; S.baseStatus = baseStatus;
    S.byKey = new Map(); S.byId = new Map();
    for (const t of tools) { S.byKey.set(t.serial_key, t); S.byId.set(t.id, t); }
  }

  // newest count per listed tool = where it is now
  function latestByTool() {
    const m = new Map();
    for (const c of S.counts) if (c.tool_id) {
      const p = m.get(c.tool_id);
      if (!p || c.counted_at > p.counted_at) m.set(c.tool_id, c);
    }
    return m;
  }
  const spotName = id => (S.spots.find(a => a.id === id) || {}).name || "";
  const where = c => [c.base, spotName(c.area_id), c.spot_detail].filter(Boolean).join(" · ");
  const finalOpen = base => !!(S.baseStatus.find(b => b.base === base) || {}).final_open;
  const stillToFind = base => { const l = latestByTool(); return S.tools.filter(t => t.fp_location === base && !l.has(t.id)); };

  // ---------- sign in ----------
  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    if (session) return afterLogin(session.user);
    showLogin();
  }

  async function showLogin() {
    header("Rangeview tool count", false);
    $app.innerHTML = `<h2>Who's counting?</h2><div id="names" class="stack"><p class="mute">Loading names…</p></div>`;
    const { data, error } = await sb.from("crew").select("name,email,base").order("name");
    const box = document.getElementById("names");
    if (error) { box.innerHTML = `<p class="err">Can't reach the database. Check signal and try again.</p>`; return; }
    if (!data.length) { box.innerHTML = `<p class="mute">No one is set up yet.</p>`; return; }
    box.innerHTML = data.map((c, i) => `<button type="button" data-i="${i}" class="alt">${esc(c.name)}${c.base ? ` <span class="mute">· ${esc(c.base)}</span>` : ""}</button>`).join("");
    box.querySelectorAll("button").forEach(b => b.onclick = () => showPin(data[+b.dataset.i]));
  }

  function showPin(person) {
    let pin = "";
    $app.innerHTML = `
      <h2>Hi ${esc(person.name)}</h2><p class="mute">Enter your 4-digit PIN</p>
      <div class="card pin" id="pinShow">&nbsp;</div>
      <p id="pinErr" class="err"></p>
      <div class="keys">${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" data-n="${n}">${n}</button>`).join("")}
        <button type="button" id="back">⌫</button><button type="button" data-n="0">0</button><button type="button" id="cancel" style="font-size:18px">Not me</button></div>`;
    const show = () => document.getElementById("pinShow").textContent = pin ? "•".repeat(pin.length) : "\u00a0";
    $app.querySelectorAll("[data-n]").forEach(b => b.onclick = async () => {
      if (pin.length >= 4) return;
      pin += b.dataset.n; show();
      if (pin.length === 4) {
        document.getElementById("pinErr").textContent = "Checking…";
        const { data, error } = await sb.auth.signInWithPassword({ email: person.email, password: pin + (C.pinSuffix || "") });
        if (error) { pin = ""; show(); document.getElementById("pinErr").textContent = "That PIN didn't work. Try again."; return; }
        afterLogin(data.user);
      }
    });
    document.getElementById("back").onclick = () => { pin = pin.slice(0, -1); show(); };
    document.getElementById("cancel").onclick = showLogin;
  }

  async function afterLogin(user) {
    $app.innerHTML = `<p class="mute">Loading the tool list…</p>`;
    try { await loadData(); } catch (e) { $app.innerHTML = `<p class="err">Couldn't load: ${esc(e.message)}</p><button type="button" id="rt">Try again</button>`; document.getElementById("rt").onclick = () => afterLogin(user); return; }
    S.me = S.crew.find(c => c.id === user.id);
    if (!S.me) { $app.innerHTML = `<p class="err">This login isn't set up as crew yet. Ask the office.</p><button type="button" id="so">Sign out</button>`; document.getElementById("so").onclick = signOut; return; }
    S.base = lsGet("rv_base") || S.me.base || C.bases[0];
    home();
  }
  async function signOut() { await sb.auth.signOut(); S.me = null; showLogin(); }

  // ---------- home ----------
  function home() {
    clearInterval(S.officeTimer);
    S.spot = null; S.pick = null;
    header("Tool count", false);
    const latest = latestByTool();
    const foundAll = latest.size, totalAll = S.tools.length;
    const hereCounts = S.counts.filter(c => c.base === S.base);
    const pct = totalAll ? Math.round(foundAll * 100 / totalAll) : 0;
    const mySpots = S.spots.filter(a => a.base === S.base);
    const named = new Set(C.spots);
    const extra = mySpots.filter(a => !named.has(a.name)).map(a => a.name);
    const spotBtn = name => {
      const sp = mySpots.find(a => a.name === name);
      const n = sp ? S.counts.filter(c => c.area_id === sp.id).length : 0;
      const status = sp ? (sp.done ? `<span class="tag">Done · ${n}</span>` : `<span class="tag amber">Started · ${n}</span>`) : "";
      return `<button type="button" class="alt spotbtn" data-spot="${esc(name)}">${esc(name)}${status ? "<br>" + status : ""}</button>`;
    };
    const fo = finalOpen(S.base), left = stillToFind(S.base).length;
    $app.innerHTML = `
      <p class="mute">Signed in as <b>${esc(S.me.name)}</b></p>
      <label for="base">You're counting at</label>
      <select id="base">${C.bases.map(b => `<option ${b === S.base ? "selected" : ""}>${esc(b)}</option>`).join("")}</select>

      <div class="card">
        <div class="row"><div class="grow"><div class="big">${hereCounts.length}</div><div class="mute">tools counted at ${esc(S.base)}</div></div>
        <div class="grow"><div class="big">${mySpots.filter(a => a.done).length}</div><div class="mute">spots done here</div></div></div>
        <h3>Whole company</h3>
        <div class="bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
        <p class="mute">${foundAll} of ${totalAll} listed tools found so far (${pct}%)</p>
      </div>

      <h3>Where are you counting?</h3>
      <p class="mute">Pick the spot you're standing in. Do one spot at a time, and tap "done" when every tool there has a paint mark.</p>
      <div class="card marks"><b>Paint marks</b>
        <div>${dot("keep")} <b>Yellow</b>: keep. Leave it where it is.</div>
        <div>${dot("scrap")} <b>Red</b>: salvage. Move it to the salvage pallet.</div>
        <div>${dot("repair")} <b>Blue</b>: out of service. Add it beside the yellow mark.</div>
        <div class="mute">Not sure? Yellow, and Ted decides.</div></div>
      <div class="grid2">${[...C.spots.filter(s => s !== "Other"), ...extra].map(spotBtn).join("")}</div>
      <div class="row" style="margin-top:10px"><input id="otherSpot" class="grow" placeholder="Somewhere else? Type it" autocomplete="off"><button type="button" class="small" id="otherGo">Go</button></div>

      <div class="card" style="margin-top:20px">
        <b>Final check</b>
        ${fo
          ? `<p>${left} tools the list says are at ${esc(S.base)} haven't been found yet. Go through the list and look for each one.</p><button type="button" class="brown" id="final">Open the final check list</button>`
          : `<p class="mute">When every spot here is done, the office opens a list of tools that still haven't turned up so you can hunt for them.</p>`}
      </div>

      <div class="card"><b>Don't forget</b><ul>${C.alsoCheck.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>

      <div class="grid2" style="margin-top:24px">
        ${S.me.role === "admin" ? `<button type="button" class="brown" id="office">Office view</button>` : ""}
        <button type="button" class="alt" id="refresh">Refresh</button>
        <button type="button" class="alt" id="signout">Sign out</button>
      </div>`;
    document.getElementById("base").onchange = e => { S.base = e.target.value; lsSet("rv_base", S.base); home(); };
    $app.querySelectorAll("[data-spot]").forEach(b => b.onclick = () => openSpot(b.dataset.spot));
    const goOther = () => { const v = document.getElementById("otherSpot").value.trim(); if (v) openSpot(v); else toast("Type where you are first"); };
    document.getElementById("otherGo").onclick = goOther;
    document.getElementById("otherSpot").onkeydown = e => { if (e.key === "Enter") goOther(); };
    document.getElementById("signout").onclick = signOut;
    document.getElementById("refresh").onclick = async () => { await loadData(); home(); toast("Up to date"); };
    const off = document.getElementById("office"); if (off) off.onclick = office;
    const fin = document.getElementById("final"); if (fin) fin.onclick = () => finalCheck("");
  }

  // one record per base + spot name; reopened if it was marked done
  async function ensureSpot(name) {
    let sp = S.spots.find(a => a.base === S.base && a.name === name);
    if (sp) return sp;
    const { data, error } = await sb.from("areas").insert({ base: S.base, name, started_by: S.me.id }).select().single();
    if (error) { toast("Couldn't start: " + error.message); return null; }
    S.spots.push(data); return data;
  }

  async function openSpot(name) {
    const sp = await ensureSpot(name); if (!sp) return;
    if (sp.done) {
      await sb.from("areas").update({ done: false, done_at: null }).eq("id", sp.id);
      sp.done = false;
    }
    S.spot = sp; S.pick = null; S.typed = ""; S.from = "spot";
    S.detail = lsGet("rv_detail_" + sp.id) || "";
    header(sp.name, true);
    renderSpot();
  }

  // ---------- counting a spot ----------
  // Kept to one job per screen: type the serial, pick the tool, answer two taps, see "Saved", next tool.
  function renderSpot() {
    const a = S.spot;
    const here = S.counts.filter(c => c.area_id === a.id).sort((x, y) => y.counted_at.localeCompare(x.counted_at));
    $app.innerHTML = `
      <p class="mute">${esc(a.base)} · ${esc(a.name)} · <b>${here.length}</b> counted here</p>
      <div class="row"><label for="detail" style="margin:0;white-space:nowrap">Box / shelf</label>
        <input id="detail" class="grow" value="${esc(S.detail)}" placeholder="optional, e.g. Box 3" autocomplete="off" style="font-size:18px;padding:10px"></div>
      <label for="serial">Type the serial number off the tool</label>
      <input id="serial" class="serial" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(S.typed)}" placeholder="e.g. RVM072">
      <div id="matches"></div>
      <div id="spotFoot">
        <div style="margin-top:12px"><button type="button" class="alt" id="notList">No serial, or it's not on the list</button></div>
        <details class="card" style="margin-top:16px"><summary><b>See what's counted here (${here.length})</b></summary>
        ${here.length ? `<ul class="list">${here.slice(0, 80).map(c => {
          const t = c.tool_id ? S.byId.get(c.tool_id) : null;
          const label = t ? `<b>${esc(t.serial)}</b> ${esc(t.description || t.type)}` : `<b>${esc(c.serial_typed || "No serial")}</b> ${esc([c.what, c.size].filter(Boolean).join(" · "))}`;
          return `<li class="row"><div class="grow">${dot(finalDec(c))}${label}<div class="mute">${esc([c.spot_detail, decLabel[finalDec(c)], condLabel[c.condition], certLabel(c.certified), crewName(c.counted_by)].filter(Boolean).join(" · "))}</div></div>${c.counted_by === S.me.id ? `<button type="button" class="small alt" data-undo="${c.id}">Undo</button>` : ""}</li>`;
        }).join("")}</ul>` : `<p class="mute">Nothing yet.</p>`}</details>
        <div style="margin-top:16px"><button type="button" class="brown" id="finish">Everything here is counted</button></div>
      </div>`;
    const det = document.getElementById("detail");
    det.oninput = () => { S.detail = det.value; lsSet("rv_detail_" + a.id, det.value); };
    const inp = document.getElementById("serial");
    inp.oninput = () => { S.typed = inp.value; S.pick = null; showMatches(); };
    showMatches();
    if (!S.pick) inp.focus();
    document.getElementById("notList").onclick = () => unlistedForm(inp.value.trim());
    document.getElementById("finish").onclick = finishSpot;
    $app.querySelectorAll("[data-undo]").forEach(b => b.onclick = () => undo(+b.dataset.undo));
  }

  function showMatches() {
    const box = document.getElementById("matches");
    const foot = document.getElementById("spotFoot");
    const k = keyOf(S.typed);
    if (foot) foot.classList.toggle("hide", !!S.pick);
    if (S.pick) return showPick(box);
    if (k.length < 2) { box.innerHTML = ""; return; }
    const exact = S.byKey.get(k);
    const starts = [], has = [];
    for (const t of S.tools) {
      if (t === exact) continue;
      if (t.serial_key.startsWith(k)) starts.push(t);
      else if (k.length >= 3 && t.serial_key.includes(k)) has.push(t);
      if (starts.length + has.length > 40) break;
    }
    const list = [exact, ...starts, ...has].filter(Boolean).slice(0, 8);
    if (!list.length) {
      box.innerHTML = `<div class="card"><b>"${esc(S.typed)}" isn't on the list.</b><p class="mute">Check the number once more. If it's right, tap the button below.</p></div>`;
      return;
    }
    const latest = latestByTool();
    box.innerHTML = `<p class="mute" style="margin-top:10px">Tap the one in front of you:</p>` + list.map(t => {
      const seen = latest.get(t.id);
      return `<button type="button" class="match" data-t="${t.id}"><b>${esc(t.serial)}</b>${seen ? ` <span class="tag amber">Already counted</span>` : ""}<div>${esc(t.description || t.type)}</div></button>`;
    }).join("");
    box.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { S.pick = S.byId.get(+b.dataset.t); S.decision = null; S.cert = null; showMatches(); window.scrollTo(0, 0); });
  }

  // Every tool gets a decision. Nothing is picked until they tap one.
  const decisionRow = () => `
      <label>1. What happens to it?</label>
      <div class="grid3" id="dec">${DECISIONS.map(k => `<button type="button" data-d="${k}" class="dec ${S.decision === k ? "" : "alt"}">${dot(k)}${decLabel[k]}</button>`).join("")}</div>
      <p id="decHelp" class="markhelp">${S.decision ? `<b>${MARK[S.decision].paint} mark.</b> ${MARK[S.decision].go}` : "Keep = we still run it. Salvage = junk. Not sure = Ted decides."}</p>`;
  function wireDecision(root, after) {
    root.querySelectorAll("#dec [data-d]").forEach(b => b.onclick = () => {
      S.decision = b.dataset.d;
      root.querySelectorAll("#dec [data-d]").forEach(x => x.classList.toggle("alt", x !== b));
      root.querySelector("#decHelp").innerHTML = `<b>${MARK[S.decision].paint} mark.</b> ${esc(MARK[S.decision].go)}`;
      if (after) after();
    });
  }
  // steps 2 and 3: certified, then in/out of service (which saves). Salvage skips both: just Save.
  const condRow = () => {
    if (!S.decision) return `<p class="mute" style="margin-top:14px">Pick one above first.</p>`;
    if (S.decision === "scrap") return `<div style="margin-top:14px"><button type="button" data-c="scrap">Save</button></div>`;
    const off = S.cert === null || S.cert === undefined;
    return `<label>2. Certified?</label>
      <div class="grid2">
        <button type="button" data-cert="yes" class="${S.cert === true ? "" : "alt"}">Certified</button>
        <button type="button" data-cert="no" class="${S.cert === false ? "" : "alt"}">Not certified</button>
      </div>
      <label>3. In service or out of service? <span class="mute">(tap to save)</span></label>
      <div class="grid2">
        <button type="button" data-c="good" ${off ? "disabled" : ""}>In service</button>
        <button type="button" data-c="repair" style="background:${REPAIR.hex}" ${off ? "disabled" : ""}>Out of service</button>
      </div>${off ? `<p class="mute">Answer "Certified?" first.</p>` : ""}`;
  };
  // wires the step buttons inside a box; save(cond, btn) runs on the last tap
  function wireSteps(box, save) {
    box.innerHTML = condRow();
    box.querySelectorAll("[data-cert]").forEach(b => b.onclick = () => { S.cert = b.dataset.cert === "yes"; wireSteps(box, save); });
    box.querySelectorAll("[data-c]").forEach(b => b.onclick = () => save(b.dataset.c, b));
  }

  function showPick(box) {
    const t = S.pick;
    const seen = latestByTool().get(t.id);
    box.innerHTML = `<div class="card">
      <div class="big" style="font-size:28px">${esc(t.serial)}</div>
      <p style="margin-bottom:0"><b>${esc(t.description || t.type)}</b></p>
      ${seen ? `<p class="mute">Already counted at ${esc(where(seen))}. If it's here now, count it again.</p>` : ""}
      ${decisionRow()}
      <div id="condBox"></div>
    </div>
    <button type="button" class="alt" id="notThis">Wrong tool, go back</button>`;
    const cb = box.querySelector("#condBox");
    const doSave = (c, b) => saveListed(t, c, b);
    wireDecision(box, () => { S.cert = null; wireSteps(cb, doSave); });
    wireSteps(cb, doSave);
    document.getElementById("notThis").onclick = () => { S.pick = null; if (S.from === "final") finalCheck(""); else showMatches(); };
  }

  async function saveListed(t, cond, btn) {
    if (!S.decision) return;
    btn.disabled = true;
    const row = { tool_id: t.id, area_id: S.spot.id, base: S.spot.base, kind: "listed", serial_typed: S.typed.trim() || t.serial, spot_detail: S.detail.trim() || null, condition: cond, decision: S.decision, certified: cond === "scrap" ? null : S.cert, counted_by: S.me.id };
    const { data, error } = await sb.from("counts").insert(row).select().single();
    if (error) { btn.disabled = false; toast("Didn't save: " + error.message); return; }
    S.counts.push(data); S.pick = null; S.typed = "";
    saved(data, t.serial, t.description || t.type);
  }

  // One clear screen after every save: the paint colour, where it goes, Next tool.
  function saved(c, serial, desc) {
    const m = MARK[c.decision];
    const fromFinal = S.from === "final"; S.from = "spot";
    $app.innerHTML = `<div class="saved">
      <div class="ok">✓ Saved</div>
      <p style="font-size:22px;margin:8px 0 0"><b>${esc(serial || "Tool")}</b></p>
      <p class="mute" style="margin-top:0">${esc(desc || "")}</p>
      <div class="row" style="justify-content:center;gap:16px">
        <div class="swatch" style="background:${m.hex}"></div>
        ${c.condition === "repair" ? `<div class="swatch" style="background:${REPAIR.hex}"></div>` : ""}
      </div>
      <p class="paint">${c.condition === "repair" ? `${m.paint.toUpperCase()} + BLUE MARKS` : `${m.paint.toUpperCase()} MARK`}</p>
      <p style="font-size:20px">${esc(m.go)}</p>
      ${c.condition === "repair" ? `<p style="font-size:18px">Blue = out of service, so nobody grabs it for a job.</p>` : ""}
      ${c.decision !== "scrap" ? `<p class="mute">${esc([certLabel(c.certified), condLabel[c.condition]].filter(Boolean).join(" · "))}</p>` : ""}
    </div>
    <button type="button" id="next" style="min-height:72px;font-size:22px">${fromFinal ? "Back to the list" : "Next tool"}</button>
    <div style="margin-top:12px"><button type="button" class="alt" id="undoLast">Undo, I made a mistake</button></div>`;
    window.scrollTo(0, 0);
    document.getElementById("next").onclick = () => fromFinal ? finalCheck("") : renderSpot();
    document.getElementById("undoLast").onclick = () => undo(c.id);
  }

  async function undo(id) {
    const { error } = await sb.from("counts").delete().eq("id", id);
    if (error) { toast("Couldn't undo: " + error.message); return; }
    S.counts = S.counts.filter(c => c.id !== id);
    toast("Removed"); renderSpot();
  }

  async function finishSpot() {
    if (!S.spot) return;
    const n = S.counts.filter(c => c.area_id === S.spot.id).length;
    $app.innerHTML = `<h2>Is everything in ${esc(S.spot.name)} counted?</h2>
      <p>${n} tools counted here.</p>
      <p>Take one last look around. Every tool should have a yellow, white or red paint mark. Anything without a mark hasn't been counted yet.</p>
      <div class="stack" style="margin-top:16px"><button type="button" id="yes" class="brown">Yes, every tool has a mark</button><button type="button" id="no" class="alt">Not yet, keep counting</button></div>`;
    document.getElementById("no").onclick = renderSpot;
    document.getElementById("yes").onclick = async () => {
      const { error } = await sb.from("areas").update({ done: true, done_at: new Date().toISOString() }).eq("id", S.spot.id);
      if (error) { toast("Couldn't save: " + error.message); return; }
      S.spot.done = true; toast("Spot done. Nice work."); home();
    };
  }

  // ---------- final check: tools the list says are here that haven't turned up ----------
  function finalCheck(filter) {
    header("Final check", true);
    const left = stillToFind(S.base);
    const k = keyOf(filter);
    const shown = k ? left.filter(t => t.serial_key.includes(k) || keyOf(t.description).includes(k) || keyOf(t.type).includes(k)) : left;
    const byType = {};
    for (const t of shown) (byType[t.type || "Other"] ||= []).push(t);
    $app.innerHTML = `
      <p class="mute">${left.length} tools the list says are at ${esc(S.base)} haven't been found yet. Look for each one. If you find it, tap it. If it isn't anywhere, leave it. The office follows up.</p>
      <input id="ff" value="${esc(filter)}" placeholder="Filter: serial, type or size" autocomplete="off">
      ${Object.keys(byType).sort().map(ty => `<h3>${esc(ty)} (${byType[ty].length})</h3>${byType[ty].slice(0, 150).map(t => `<button type="button" class="match" data-f="${t.id}"><b>${esc(t.serial)}</b><div>${esc(t.description || "")}</div></button>`).join("")}`).join("") || `<p>Nothing left to find here.</p>`}`;
    const ff = document.getElementById("ff");
    ff.oninput = () => { const v = ff.value; finalCheck(v); const n = document.getElementById("ff"); n.focus(); n.setSelectionRange(v.length, v.length); };
    $app.querySelectorAll("[data-f]").forEach(b => b.onclick = () => foundInFinal(S.byId.get(+b.dataset.f)));
  }

  function foundInFinal(t) {
    const names = [...new Set([...C.spots.filter(s => s !== "Other"), ...S.spots.filter(a => a.base === S.base).map(a => a.name)])];
    $app.innerHTML = `<h2>Found ${esc(t.serial)}</h2><p>${esc(t.description || t.type)}</p>
      <label for="fs">Where was it?</label>
      <select id="fs">${names.map(n => `<option>${esc(n)}</option>`).join("")}</select>
      <label for="fd">Box / shelf <span class="mute">(optional)</span></label>
      <input id="fd" autocomplete="off">
      <div style="margin-top:12px"><button type="button" id="fgo">Next</button></div>
      <div style="margin-top:10px"><button type="button" class="alt" id="fback">Back to the list</button></div>`;
    document.getElementById("fback").onclick = () => finalCheck("");
    document.getElementById("fgo").onclick = async () => {
      const sp = await ensureSpot(document.getElementById("fs").value); if (!sp) return;
      S.spot = sp; S.detail = document.getElementById("fd").value; S.typed = t.serial; S.pick = t; S.decision = null; S.cert = null; S.from = "final";
      $app.innerHTML = `<div id="matches"></div>`;
      showPick(document.getElementById("matches"));
    };
  }

  // ---------- tool not on the list ----------
  // It counts as found the moment it's saved. The office gives it a proper name and number later.
  function unlistedForm(serial) {
    const types = [...new Set(S.tools.map(t => t.type).filter(Boolean))].sort();
    S.decision = null; S.cert = null;
    $app.innerHTML = `<h2>Not on the list</h2>
      <p class="mute">Snap a photo and answer two questions. It's counted as soon as you save. The office adds it to the list properly.</p>
      <label for="ph">Photo (show any stamped numbers)</label>
      <input id="ph" type="file" accept="image/*" capture="environment">
      <img id="phPrev" class="ph hide" alt="">
      <label for="what">What is it? <span class="mute">(optional)</span></label>
      <select id="what"><option value="">Skip</option>${types.map(t => `<option>${esc(t)}</option>`).join("")}<option>Other</option></select>
      <label for="ser">Serial number <span class="mute">(if it has one)</span></label>
      <input id="ser" class="serial" value="${esc(serial)}" autocomplete="off" autocapitalize="characters" spellcheck="false">
      ${decisionRow()}
      <div id="condWrap"></div>
      <p id="uErr" class="err"></p>
      <div style="margin-top:12px"><button type="button" class="alt" id="cancelU">Cancel</button></div>`;
    const ph = document.getElementById("ph");
    ph.onchange = () => {
      const f = ph.files[0]; const im = document.getElementById("phPrev");
      if (f) { im.src = URL.createObjectURL(f); im.classList.remove("hide"); }
    };
    const wrap = document.getElementById("condWrap");
    wireDecision($app, () => { S.cert = null; wireSteps(wrap, saveUnlisted); });
    document.getElementById("cancelU").onclick = renderSpot;
  }

  async function saveUnlisted(cond, btn) {
    const f = document.getElementById("ph").files[0];
    const what = document.getElementById("what").value, ser = document.getElementById("ser").value.trim();
    const err = document.getElementById("uErr");
    if (!f && !ser && !what) { err.textContent = "Add a photo, or say what it is."; return; }
    btn.disabled = true; btn.textContent = "Saving…";
    try {
      let photo_path = null;
      if (f) {
        const blob = await shrink(f);
        photo_path = `${S.spot.base.replace(/\W+/g, "-")}/${Date.now()}-${S.me.id.slice(0, 8)}.jpg`;
        const { error } = await sb.storage.from("photos").upload(photo_path, blob, { contentType: "image/jpeg" });
        if (error) throw error;
      }
      const row = { area_id: S.spot.id, base: S.spot.base, kind: "unlisted", serial_typed: ser || null, what: what || null, spot_detail: S.detail.trim() || null, condition: cond, decision: S.decision, certified: cond === "scrap" ? null : S.cert, photo_path, counted_by: S.me.id };
      const { data, error } = await sb.from("counts").insert(row).select().single();
      if (error) throw error;
      S.counts.push(data); S.typed = "";
      saved(data, ser || "No serial", what || "Not on the list");
    } catch (e) {
      btn.disabled = false; btn.textContent = "Save";
      err.textContent = "Didn't save: " + e.message;
    }
  }

  // phone photos are large; keep them around 1600px
  async function shrink(file) {
    try {
      const bmp = await createImageBitmap(file);
      const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement("canvas");
      cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
      cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
      return await new Promise(r => cv.toBlob(b => r(b || file), "image/jpeg", 0.75));
    } catch { return file; }
  }

  // ---------- office view ----------
  async function office(quiet) {
    header("Office view", true);
    const y = window.scrollY;
    if (!quiet) $app.innerHTML = `<p class="mute">Loading…</p>`;
    await loadData();
    const latest = latestByTool();
    const listedFound = latest.size, total = S.tools.length;
    const unlisted = S.counts.filter(c => c.kind === "unlisted");
    const now = [...latest.values(), ...unlisted];
    const fpLocs = [...new Set(S.tools.map(t => t.fp_location || "(no location)"))].sort();
    const locRows = fpLocs.map(loc => {
      const ts = S.tools.filter(t => (t.fp_location || "(no location)") === loc);
      const f = ts.filter(t => latest.has(t.id));
      const same = f.filter(t => latest.get(t.id).base === loc).length;
      return { loc, n: ts.length, found: f.length, same, left: ts.length - f.length };
    }).sort((a, b) => b.n - a.n);
    const bases = C.bases.map(b => ({ b, n: S.counts.filter(c => c.base === b).length, done: S.spots.filter(a => a.base === b && a.done).length, open: S.spots.filter(a => a.base === b && !a.done).length, fo: finalOpen(b), left: stillToFind(b).length }));
    const tally = (key, labels) => Object.keys(labels).map(k => `${labels[k]}: ${now.filter(c => (key === "decision" ? finalDec(c) : c[key]) === k).length}`).join(" · ");
    // salvage, out of service, or waiting for a call: newest count of each tool, plus unlisted finds
    const reviewable = now.filter(c => ["scrap", "unsure"].includes(c.decision) || c.office_decision === "scrap" || c.condition === "repair");
    const notCert = now.filter(c => c.certified === false && finalDec(c) !== "scrap");
    const needsRepair = now.filter(c => c.condition === "repair" && finalDec(c) !== "scrap");
    const waiting = reviewable.filter(c => !c.reviewed_at).length;
    const palletRows = C.bases.map(b => {
      const r = reviewable.filter(c => c.base === b);
      const n = k => r.filter(c => finalDec(c) === k).length;
      return { b, scrap: n("scrap"), unsure: n("unsure"), repair: r.filter(c => c.condition === "repair" && finalDec(c) !== "scrap").length, wait: r.filter(c => !c.reviewed_at).length };
    }).filter(r => r.scrap + r.unsure + r.repair + r.wait);

    $app.innerHTML = `
      <div class="card">
        <div class="big">${listedFound} <span class="mute" style="font-size:20px">of ${total} listed tools found</span></div>
        <div class="bar" style="margin:10px 0"><i style="width:${total ? listedFound * 100 / total : 0}%"></i></div>
        <p>${unlisted.length} found that weren't on the list.</p>
        <p class="mute">${tally("condition", condLabel)}</p>
        <p class="mute">${tally("decision", { keep: "Keep", scrap: "Salvage", unsure: "Not sure" })}</p>
        <p class="mute">Certified: ${now.filter(c => c.certified === true).length} · Not certified: ${notCert.length}</p>
      </div>

      <h3>Salvage and out of service</h3>
      <p class="mute">Updates every minute while this page is open. ${waiting} ${waiting === 1 ? "tool is" : "tools are"} waiting for a decision.</p>
      ${palletRows.length ? `<div class="scroll"><table><tr><th>Base</th><th>${dot("scrap")}Salvage</th><th>${dot("repair")}Out of service</th><th>Not sure</th><th>Waiting</th></tr>
      ${palletRows.map(r => `<tr><td>${esc(r.b)}</td><td>${r.scrap}</td><td>${r.repair}</td><td>${r.unsure}</td><td>${r.wait ? `<b>${r.wait}</b>` : 0}</td></tr>`).join("")}</table></div>` : `<p class="mute">Nothing marked salvage, out of service or not sure yet.</p>`}
      <div class="grid3" style="margin-top:10px" id="revTabs">
        <button type="button" data-rv="scrap" class="alt">${dot("scrap")}Salvage</button>
        <button type="button" data-rv="repair" class="alt">${dot("repair")}Out of service</button>
        <button type="button" data-rv="unsure" class="alt">Not sure</button>
      </div>
      <div id="rev"></div>

      <h3>Each base</h3>
      <div class="scroll"><table><tr><th>Base</th><th>Counted</th><th>Spots done</th><th>Still to find</th><th>Final check</th></tr>
      ${bases.map(r => `<tr><td>${esc(r.b)}</td><td>${r.n}</td><td>${r.done} of ${r.done + r.open}</td><td>${r.left}</td><td><button type="button" class="small ${r.fo ? "alt" : ""}" data-fo="${esc(r.b)}">${r.fo ? "Close" : "Open"}</button></td></tr>`).join("")}</table></div>
      <p class="mute">Open the final check for a base once its spots are done. Until then the crew can't see the list of what's missing, which keeps the count honest.</p>

      <h3>FieldPro said vs. found</h3>
      <div class="scroll"><table><tr><th>FieldPro location</th><th>Listed</th><th>Found anywhere</th><th>Found there</th><th>Not found yet</th></tr>
      ${locRows.map(r => `<tr><td>${esc(r.loc)}</td><td>${r.n}</td><td>${r.found}</td><td>${r.same}</td><td>${r.left ? `<b>${r.left}</b>` : 0}</td></tr>`).join("")}</table></div>

      <h3>Downloads</h3>
      <div class="stack">
        <button type="button" id="dlAll">Results: every listed tool and where it was found</button>
        <button type="button" class="alt" id="dlMissing">Not found yet</button>
        <button type="button" class="alt" id="dlUnl">Tools not on the list</button>
        <button type="button" class="alt" id="dlRep">Out of service list</button>
        <button type="button" class="alt" id="dlCert">Not certified list</button>
      </div>

      <h3>Not on the list (${unlisted.length})</h3>
      <div id="unl">${unlisted.length ? "" : `<p class="mute">None yet.</p>`}</div>

      <h3>Spots</h3>
      <ul class="list">${S.spots.slice().sort((a, b) => (a.base + a.name).localeCompare(b.base + b.name)).map(a => `<li>${esc(a.base)} · <b>${esc(a.name)}</b> <span class="tag ${a.done ? "" : "amber"}">${a.done ? "Done" : "Open"}</span><div class="mute">${S.counts.filter(c => c.area_id === a.id).length} tools</div></li>`).join("") || `<li class="mute">None yet.</li>`}</ul>

      <h3>Tool list</h3>
      <div class="card">
        <p>${total} tools loaded. To load or update from FieldPro: Supply Chain → Assets → Export, then pick that file here. Tools already loaded are updated, not doubled.</p>
        <input id="csv" type="file" accept=".csv,text/csv">
        <p id="impMsg" class="mute"></p>
      </div>

      <h3>People</h3>
      <ul class="list">${S.crew.map(c => `<li>${esc(c.name)} <span class="mute">· ${esc(c.base || "")} · ${esc(c.role)}</span></li>`).join("")}</ul>`;

    const showRev = k => {
      S.revTab = k;
      $app.querySelectorAll("[data-rv]").forEach(x => x.classList.toggle("alt", x.dataset.rv !== k));
      renderReview((k === "repair" ? needsRepair : reviewable.filter(c => finalDec(c) === k)).sort((a, b) => (a.reviewed_at ? 1 : 0) - (b.reviewed_at ? 1 : 0) || b.counted_at.localeCompare(a.counted_at)));
    };
    $app.querySelectorAll("[data-rv]").forEach(b => b.onclick = () => showRev(b.dataset.rv));
    showRev(S.revTab || "scrap");
    clearInterval(S.officeTimer);
    S.officeTimer = setInterval(() => { if (document.getElementById("revTabs") && !document.activeElement?.matches("input,select")) office(true); }, 60000);
    $app.querySelectorAll("[data-fo]").forEach(b => b.onclick = async () => {
      const base = b.dataset.fo, val = !finalOpen(base);
      const { error } = await sb.from("base_status").upsert([{ base, final_open: val }], { onConflict: "base" });
      if (error) { toast("Couldn't change: " + error.message); return; }
      toast(val ? `Final check open for ${base}` : `Final check closed for ${base}`); office();
    });
    const rowOut = (t, c) => ({ Serial: t ? t.serial : c.serial_typed, Type: t ? t.type : c.what, "Sub type": t ? t.sub_type : "", Description: t ? t.description : c.size, "FieldPro location": t ? t.fp_location : "", Found: c ? "Yes" : "No", "Found at": c ? c.base : "", Spot: c ? spotName(c.area_id) : "", "Box / shelf": c ? c.spot_detail || "" : "", Condition: c ? condLabel[c.condition] || "" : "", Certified: c ? certLabel(c.certified) : "", "Crew said": c ? decLabel[c.decision || "unsure"] : "", "Office decided": c && c.office_decision ? decLabel[c.office_decision] : "", "Decision": c ? decLabel[finalDec(c)] : "", "Counted by": c ? crewName(c.counted_by) : "", "Counted on": c ? c.counted_at : "" });
    document.getElementById("dlAll").onclick = () => download("tool-count-results.csv", S.tools.map(t => rowOut(t, latest.get(t.id))));
    document.getElementById("dlMissing").onclick = () => download("tools-not-found.csv", S.tools.filter(t => !latest.has(t.id)).map(t => ({ Serial: t.serial, Type: t.type, Description: t.description, "FieldPro location": t.fp_location, Classification: t.classification })));
    document.getElementById("dlUnl").onclick = () => download("tools-not-on-list.csv", unlisted.map(c => ({ ...rowOut(null, c), Note: c.note, Photo: c.photo_path ? "Yes" : "No" })));
    document.getElementById("dlRep").onclick = () => download("out-of-service.csv", needsRepair.map(c => rowOut(c.tool_id ? S.byId.get(c.tool_id) : null, c)));
    document.getElementById("dlCert").onclick = () => download("not-certified.csv", notCert.map(c => rowOut(c.tool_id ? S.byId.get(c.tool_id) : null, c)));
    document.getElementById("csv").onchange = importCsv;
    showUnlisted(unlisted);
    if (quiet) window.scrollTo(0, y);
  }

  // Ted's list: agree with the crew's call or change it
  function renderReview(list) {
    const box = document.getElementById("rev"); if (!box) return;
    if (!list.length) { box.innerHTML = `<p class="mute">Nothing here.</p>`; return; }
    box.innerHTML = list.slice(0, 200).map(c => {
      const t = c.tool_id ? S.byId.get(c.tool_id) : null;
      const title = t ? `<b>${esc(t.serial)}</b> ${esc(t.description || t.type)}` : `<span class="tag amber">Not on list</span> ${esc([c.serial_typed, c.what, c.size].filter(Boolean).join(" · ") || "Unknown tool")}`;
      const status = c.reviewed_at
        ? `<span class="tag">${esc(decLabel[c.office_decision])} · decided by ${esc(crewName(c.reviewed_by))}</span>`
        : `<span class="tag amber">Waiting</span>`;
      return `<div class="card">${title}
        <div class="mute">${esc([where(c), condLabel[c.condition], certLabel(c.certified), "crew said " + decLabel[c.decision || "unsure"], crewName(c.counted_by), when(c.counted_at)].filter(Boolean).join(" · "))}</div>
        <p>${status}</p>
        <div class="grid2">${["keep", "scrap"].map(k => `<button type="button" class="small ${c.reviewed_at && c.office_decision === k ? "" : "alt"}" data-rc="${c.id}" data-rd="${k}">${dot(k)}${decLabel[k]}</button>`).join("")}</div></div>`;
    }).join("") + (list.length > 200 ? `<p class="mute">Showing 200 of ${list.length}. Use the downloads for the full list.</p>` : "");
    box.querySelectorAll("[data-rc]").forEach(b => b.onclick = async () => {
      const id = +b.dataset.rc, d = b.dataset.rd;
      const patch = { office_decision: d, reviewed_by: S.me.id, reviewed_at: new Date().toISOString() };
      const { error } = await sb.from("counts").update(patch).eq("id", id);
      if (error) { toast("Couldn't save: " + error.message); return; }
      Object.assign(S.counts.find(c => c.id === id), patch);
      toast(`Marked ${decLabel[d]}${d === "keep" ? ". Move it back off the pallet, yellow mark." : ""}`);
      office(true);
    });
  }

  async function showUnlisted(list) {
    const box = document.getElementById("unl"); if (!box || !list.length) return;
    const paths = list.map(c => c.photo_path).filter(Boolean);
    let urls = {};
    if (paths.length) {
      const { data } = await sb.storage.from("photos").createSignedUrls(paths, 3600);
      (data || []).forEach(d => { if (d.signedUrl) urls[d.path] = d.signedUrl; });
    }
    box.innerHTML = list.slice().reverse().map(c => `<div class="card"><b>${esc([c.what, c.size].filter(Boolean).join(" · ") || "Unknown tool")}</b>${c.serial_typed ? ` <span class="tag">${esc(c.serial_typed)}</span>` : ""}
      <div class="mute">${esc([where(c), condLabel[c.condition], decLabel[finalDec(c)], crewName(c.counted_by), when(c.counted_at)].filter(Boolean).join(" · "))}</div>
      ${c.note ? `<p>${esc(c.note)}</p>` : ""}${urls[c.photo_path] ? `<img class="ph" loading="lazy" src="${esc(urls[c.photo_path])}" alt="Photo of tool">` : ""}
      <div style="margin-top:10px"><button type="button" class="small" data-add="${c.id}">Add to the tool list</button></div></div>`).join("");
    box.querySelectorAll("[data-add]").forEach(b => b.onclick = () => addToList(S.counts.find(c => c.id === +b.dataset.add)));
  }

  // Office turns a "not on the list" find into a real tool on the list.
  function addToList(c) {
    const types = [...new Set(S.tools.map(t => t.type).filter(Boolean))].sort();
    header("Add to the tool list", true);
    $app.innerHTML = `<h2>Add to the tool list</h2>
      <p class="mute">Found at ${esc(where(c))}. It stays counted as found there.</p>
      <label for="aSer">Serial number</label>
      <input id="aSer" class="serial" value="${esc(c.serial_typed || "")}" placeholder="new Rangeview number if it has none" autocomplete="off">
      <label for="aType">Type</label>
      <select id="aType">${types.map(t => `<option ${t === c.what ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
      <label for="aDesc">Description</label>
      <input id="aDesc" value="${esc([c.what, c.size].filter(Boolean).join(" : "))}" autocomplete="off">
      <label for="aOd">OD size</label>
      <input id="aOd" value="${esc(c.size || "")}" autocomplete="off">
      <p id="aErr" class="err"></p>
      <div class="stack" style="margin-top:12px"><button type="button" id="aSave">Add it</button><button type="button" class="alt" id="aCancel">Cancel</button></div>`;
    document.getElementById("aCancel").onclick = office;
    document.getElementById("aSave").onclick = async () => {
      const serial = document.getElementById("aSer").value.trim();
      if (!serial) { document.getElementById("aErr").textContent = "It needs a serial number."; return; }
      if (S.byKey.has(keyOf(serial))) { document.getElementById("aErr").textContent = "That serial is already on the list."; return; }
      const row = { serial, type: document.getElementById("aType").value, description: document.getElementById("aDesc").value.trim() || null, od_size: document.getElementById("aOd").value.trim() || null, classification: "Asset", fp_location: null, fp_status: "Added in count" };
      const { data, error } = await sb.from("tools").insert(row).select().single();
      if (error) { document.getElementById("aErr").textContent = "Didn't save: " + error.message; return; }
      const up = await sb.from("counts").update({ tool_id: data.id, kind: "listed" }).eq("id", c.id);
      if (up.error) { document.getElementById("aErr").textContent = "Added, but couldn't link the count: " + up.error.message; return; }
      toast("Added " + serial); office();
    };
  }

  function download(name, rows) {
    const csv = Papa.unparse(rows);
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  function importCsv(e) {
    const f = e.target.files[0]; if (!f) return;
    const msg = document.getElementById("impMsg"); msg.textContent = "Reading the file…";
    Papa.parse(f, {
      header: true, skipEmptyLines: true,
      complete: async res => {
        const rows = res.data.filter(r => (r["Serial Number"] || "").trim()).map(r => ({
          serial: r["Serial Number"].trim(), classification: r["Classification"] || null, type: r["Type"] || null,
          sub_type: r["Sub Type"] || null, description: r["Description"] || null, fp_location: r["Location"] || null,
          fp_status: r["Status"] || null, od_size: r["OD Size"] || null
        }));
        if (!rows.length) { msg.textContent = "That file doesn't look like FieldPro's asset export (no Serial Number column)."; return; }
        for (let i = 0; i < rows.length; i += 500) {
          msg.textContent = `Loading ${Math.min(i + 500, rows.length)} of ${rows.length}…`;
          const { error } = await sb.from("tools").upsert(rows.slice(i, i + 500), { onConflict: "serial" });
          if (error) { msg.textContent = "Stopped: " + error.message; return; }
        }
        msg.textContent = `Done: ${rows.length} tools loaded.`;
        office();
      },
      error: err => { msg.textContent = "Couldn't read the file: " + err.message; }
    });
  }

  start();
})();
