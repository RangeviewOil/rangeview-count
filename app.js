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
  // One tap per tool. Each choice has its paint colour and where the tool goes.
  const STATUS = ["good", "repair", "scrap", "rental"];
  const condLabel = { good: "In service", repair: "Out of service", scrap: "Salvage", rental: "3rd Party Rental" };
  // Bases where every tool also gets Certified / Uncertified (set in config.js)
  const certHere = base => (C.certBases || []).includes(base);
  // "Other" = tools not in one of our yards: at a vendor, on location, at Command...
  const isAway = base => base === C.awayBase;
  const spotsFor = base => isAway(base) ? C.awaySpots : C.spots;
  const baseName = b => isAway(b) ? C.awayLabel : b;
  const certLabel = v => v === true ? "Certified" : v === false ? "Uncertified" : "";
  const MARK = {
    good: { paint: "Yellow", hex: "#f5c400", go: "Leave it where it is." },
    repair: { paint: "Blue", hex: "#1565c0", go: "Leave it where it is. Blue means nobody grabs it for a job." },
    scrap: { paint: "Red", hex: "#d32f2f", go: "Move it to the SALVAGE pallet." },
    rental: { paint: "Pink", hex: "#e94f9b", go: "Leave it where it is." }
  };
  const dot = k => `<span class="dot" style="background:${MARK[k].hex}"></span>`;
  // Ted's call (office_condition) wins over the crew's
  const status = c => c.office_condition || c.condition;
  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg; $toast.classList.remove("hide");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $toast.classList.add("hide"), Math.max(2600, msg.length * 70));
  }
  function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { } }
  function header(title, showHome, btnLabel) {
    document.getElementById("title").textContent = title;
    $hdrBtn.classList.toggle("hide", !showHome);
    $hdrBtn.textContent = btnLabel || "Home";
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
      fetchAll("tools", "id,serial,serial_key,classification,type,sub_type,description,fp_location,fp_status,od_size,renumbered_from", "id"),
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
    $app.innerHTML = `<img src="logo-badge.png" alt="Rangeview" style="display:block;width:220px;max-width:70%;margin:4px auto 12px">
      <h2>Who's counting?</h2><div id="names" class="stack"><p class="mute">Loading names…</p></div>`;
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
    S.base = lsGet("rv_base_" + S.me.id) || S.me.base || C.bases[0];
    // Back where they left off: straight to the serial box (admins start at home for the office view)
    const last = (lsGet("rv_spot_" + S.me.id) || "").split("|");
    if (S.me.role !== "admin" && last[0] === S.base && last[1]) openSpot(last[1]); else home();
  }
  async function signOut() { await sb.auth.signOut(); S.me = null; showLogin(); }

  // ---------- home ----------
  // One question only: where are you? Everything else is tucked below.
  function home() {
    clearInterval(S.officeTimer);
    S.spot = null; S.pick = null;
    header("Tool count", false);
    const latest = latestByTool();
    const foundAll = latest.size, totalAll = S.tools.length;
    const pct = totalAll ? Math.round(foundAll * 100 / totalAll) : 0;
    const away = isAway(S.base);
    const mySpots = S.spots.filter(a => a.base === S.base);
    const named = new Set(spotsFor(S.base));
    const extra = mySpots.filter(a => !named.has(a.name)).map(a => a.name);
    const spotBtn = name => {
      const sp = mySpots.find(a => a.name === name);
      const n = sp ? S.counts.filter(c => c.area_id === sp.id).length : 0;
      const tag = sp ? (sp.done ? `<span class="tag">Done · ${n}</span>` : `<span class="tag amber">${n} counted</span>`) : "";
      return `<button type="button" class="spotbtn" data-spot="${esc(name)}">${esc(name)}${tag ? "<br>" + tag : ""}</button>`;
    };
    const fo = finalOpen(S.base), left = stillToFind(S.base).length;
    const isAdmin = S.me.role === "admin";
    $app.innerHTML = `
      <p class="mute" style="margin:0">Hi ${esc(S.me.name)} · <b>${esc(baseName(S.base))}</b> <button type="button" class="linkbtn" id="chg">change</button></p>
      <div id="basePick" class="hide" style="margin-top:8px">
        <select id="base">${C.bases.map(b => `<option value="${esc(b)}" ${b === S.base ? "selected" : ""}>${esc(baseName(b))}</option>`).join("")}</select>
      </div>

      ${isAdmin ? `<div style="margin-top:14px"><button type="button" class="brown" id="office">Office view</button></div>
      <p class="mute" style="text-align:center;margin:10px 0 0">or count tools:</p>` : ""}

      <h2 class="bigq">${away ? "Where is the tool?" : "Where are you standing?"}</h2>
      <p class="mute" style="margin-top:-6px">${away ? "Type the place first. You'll type the tool number on the next screen." : "Tap your spot first. You'll type the tool number on the next screen."}</p>
      ${away
        ? `<div class="row"><input id="otherSpot" class="grow" placeholder="Type the place, e.g. Bold" autocomplete="off"><button type="button" class="small" id="otherGo">Go</button></div>
          ${extra.length ? `<p class="mute" style="margin-top:14px">Or pick one you've started:</p><div class="grid2">${extra.map(spotBtn).join("")}</div>` : ""}`
        : `<div class="grid2">${[...spotsFor(S.base).filter(s => s !== "Other"), ...extra].map(spotBtn).join("")}</div>
          <div class="row" style="margin-top:10px"><input id="otherSpot" class="grow" placeholder="Somewhere else? Type the place" autocomplete="off"><button type="button" class="small" id="otherGo">Go</button></div>`}

      ${fo && !away ? `<div class="card" style="margin-top:20px;border:2px solid var(--brown)"><b>Final check is open.</b> ${left} tools still to find at ${esc(S.base)}.<div style="margin-top:10px"><button type="button" class="brown" id="final">Open the final check list</button></div></div>` : ""}

      <details class="card" style="margin-top:24px"><summary><b>How it's going</b> <span class="mute">· ${foundAll} of ${totalAll} found (${pct}%)</span></summary>
        <div class="bar" style="margin:10px 0" aria-hidden="true"><i style="width:${pct}%"></i></div>
        <p class="mute">${S.counts.filter(c => c.base === S.base).length} counted at ${esc(baseName(S.base))} · ${mySpots.filter(a => a.done).length} spots done here</p>
        ${away ? "" : `<p class="mute">Don't forget: ${esc(C.alsoCheck.join(", ").toLowerCase())}.</p>`}
      </details>

      <div class="row" style="margin-top:16px;justify-content:center;gap:10px">
        <button type="button" class="small alt" id="refresh">Refresh</button>
        <button type="button" class="small alt" id="signout">Sign out</button>
      </div>`;
    document.getElementById("chg").onclick = () => document.getElementById("basePick").classList.toggle("hide");
    document.getElementById("base").onchange = e => { S.base = e.target.value; lsSet("rv_base_" + S.me.id, S.base); home(); };
    $app.querySelectorAll("[data-spot]").forEach(b => b.onclick = () => openSpot(b.dataset.spot));
    const goOther = () => {
      const v = document.getElementById("otherSpot").value.trim();
      if (!v) { toast(away ? "Type where the tool is first" : "Type where you are first"); return; }
      // Someone typed a tool number here by mistake
      if (S.byKey.has(keyOf(v))) { toast(`${v} is a tool number. ${away ? "Type the place first (e.g. Bold)" : "Tap where you're standing first"}, then type it on the next screen.`); return; }
      openSpot(v);
    };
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
    lsSet("rv_spot_" + S.me.id, sp.base + "|" + sp.name);
    header("Tool count", true, "Change spot");
    renderSpot();
  }

  // ---------- counting a spot ----------
  // Kept to one job per screen: type the serial, pick the tool, answer two taps, see "Saved", next tool.
  function renderSpot() {
    const a = S.spot;
    const here = S.counts.filter(c => c.area_id === a.id).sort((x, y) => y.counted_at.localeCompare(x.counted_at));
    $app.innerHTML = `
      <div class="where">You're at <b>${esc(baseName(a.base))} · ${esc(a.name)}</b> <button type="button" class="linkbtn" id="chgSpot">change</button><div class="mute" style="font-size:15px">${here.length} counted here</div></div>
      ${isAway(a.base)
        ? `<input id="detail" type="hidden" value="">`
        : `<div class="row"><label for="detail" style="margin:0;white-space:nowrap">Box / shelf</label>
        <input id="detail" class="grow" value="${esc(S.detail)}" placeholder="optional, e.g. Box 3" autocomplete="off" style="font-size:18px;padding:10px"></div>`}
      <label for="serial" style="font-size:22px">Type the serial number off the tool</label>
      <input id="serial" class="serial" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(S.typed)}" placeholder="e.g. RVM072">
      <div id="matches"></div>
      <div id="spotFoot">
        <div style="margin-top:12px"><button type="button" class="alt" id="notList">Not on the list? Add a tool</button></div>
        <details class="card" style="margin-top:16px"><summary><b>See what's counted here (${here.length})</b></summary>
        ${here.length ? `<ul class="list">${here.slice(0, 80).map(c => {
          const t = c.tool_id ? S.byId.get(c.tool_id) : null;
          const label = t ? `<b>${esc(t.serial)}</b> ${esc(t.description || t.type || "")}${c.kind === "unlisted" ? ` <span class="tag amber">Added</span>` : ""}` : `<b>${esc(c.serial_typed || "No serial")}</b> ${esc([c.what, c.size].filter(Boolean).join(" · "))}`;
          return `<li class="row"><div class="grow">${dot(status(c))}${label}<div class="mute">${esc([c.spot_detail, condLabel[status(c)], certLabel(c.certified), c.note, crewName(c.counted_by)].filter(Boolean).join(" · "))}</div></div>${c.counted_by === S.me.id ? `<button type="button" class="small alt" data-undo="${c.id}">Undo</button>` : ""}</li>`;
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
    document.getElementById("chgSpot").onclick = home;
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
      box.innerHTML = `<div class="card"><b>"${esc(S.typed)}" isn't on the list.</b><p class="mute">Check the number once more. If it's right, tap "Add a tool" below.</p></div>`;
      return;
    }
    const latest = latestByTool();
    box.innerHTML = `<p class="mute" style="margin-top:10px">Tap the one in front of you:</p>` + list.map(t => {
      const seen = latest.get(t.id);
      return `<button type="button" class="match" data-t="${t.id}"><b>${esc(t.serial)}</b>${seen ? ` <span class="tag amber">Already counted</span>` : ""}<div>${esc(t.description || t.type)}</div></button>`;
    }).join("");
    box.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { S.pick = S.byId.get(+b.dataset.t); S.sameOk = false; showMatches(); window.scrollTo(0, 0); });
  }

  // Notes box, Certified / Uncertified (cert bases only), then the three status buttons. Tapping a status saves.
  const statusButtons = () => {
    const cert = certHere(S.spot.base);
    return `
      <label for="note">Notes <span class="mute">(optional)</span></label>
      <input id="note" placeholder="e.g. possible sell" autocomplete="off">
      ${cert ? `<label>Certified?</label>
      <div class="grid2" id="certRow">
        <button type="button" data-cert="yes" class="alt">Certified</button>
        <button type="button" data-cert="no" class="alt">Uncertified</button>
      </div>` : ""}
      <label>Tap one to save</label>
      <div class="stack">${STATUS.map(k => `<button type="button" data-s="${k}" class="statusbtn" style="background:${MARK[k].hex};color:${k === "good" ? "#1d1d1b" : "#fff"}" ${cert && k !== "scrap" ? "disabled" : ""}>${condLabel[k]}</button>`).join("")}</div>
      ${cert ? `<p class="mute" id="certHint">Pick Certified or Uncertified first (not needed for Salvage).</p>` : ""}`;
  };
  // wires the Certified row and the status buttons inside root; save(cond, btn) runs on a status tap
  function wireStatus(root, save) {
    S.cert = null;
    root.querySelectorAll("[data-cert]").forEach(b => b.onclick = () => {
      S.cert = b.dataset.cert === "yes";
      root.querySelectorAll("[data-cert]").forEach(x => x.classList.toggle("alt", x !== b));
      root.querySelectorAll("[data-s]").forEach(x => x.disabled = false);
      const h = root.querySelector("#certHint"); if (h) h.classList.add("hide");
    });
    root.querySelectorAll("[data-s]").forEach(b => b.onclick = () => save(b.dataset.s, b));
  }
  const certValue = cond => certHere(S.spot.base) && cond !== "scrap" ? S.cert : null;

  // Two tools must never share a serial. Next free number: RVM072-2, RVM072-3...
  function nextFree(serial) {
    for (let i = 2; ; i++) { const c = `${serial}-${i}`; if (!S.byKey.has(keyOf(c))) return c; }
  }

  function showPick(box) {
    const t = S.pick;
    const seen = latestByTool().get(t.id);
    // Already counted somewhere? Ask if it's the same tool (moved) or a second tool with the same number.
    if (seen && !S.sameOk) {
      box.innerHTML = `<div class="card">
        <div class="big" style="font-size:28px">${esc(t.serial)}</div>
        <p style="margin-bottom:0"><b>${esc(t.description || t.type)}</b></p>
        <p style="font-size:19px"><b>This number was already counted</b> at ${esc(where(seen))} by ${esc(crewName(seen.counted_by))}, ${when(seen.counted_at)}.</p>
        <p style="font-size:19px">Is this the same tool?</p>
        <div class="stack">
          <button type="button" id="sameTool">Yes, same tool. It's here now</button>
          <button type="button" class="brown" id="diffTool">No, a different tool with the same number</button>
        </div>
      </div>
      <button type="button" class="alt" id="notThis">Wrong tool, go back</button>`;
      document.getElementById("sameTool").onclick = () => { S.sameOk = true; showPick(box); };
      document.getElementById("diffTool").onclick = () => unlistedForm("", t);
      document.getElementById("notThis").onclick = () => { S.pick = null; if (S.from === "final") finalCheck(""); else showMatches(); };
      return;
    }
    S.sameOk = false;
    box.innerHTML = `<div class="card">
      <div class="big" style="font-size:28px">${esc(t.serial)}</div>
      <p style="margin-bottom:0"><b>${esc(t.description || t.type)}</b></p>
      ${seen ? `<p class="mute">Moved here from ${esc(where(seen))}.</p>` : ""}
      ${statusButtons()}
    </div>
    <button type="button" class="alt" id="notThis">Wrong tool, go back</button>`;
    wireStatus(box, (c, b) => saveListed(t, c, b));
    document.getElementById("notThis").onclick = () => { S.pick = null; if (S.from === "final") finalCheck(""); else showMatches(); };
  }

  // If the office cleared the data while this phone had the app open, the spot it holds is gone:
  // reload and get the same spot again (by name) so the save still lands.
  async function recoverSpot() {
    if (!S.spot) return;
    const name = S.spot.name;
    await loadData();
    S.spot = null;
    const sp = await ensureSpot(name);
    if (sp) S.spot = sp;
  }
  async function insertCount(row) {
    let r = await sb.from("counts").insert(row).select().single();
    if (r.error && r.error.code === "23503" && S.spot) {
      await recoverSpot();
      r = await sb.from("counts").insert({ ...row, area_id: S.spot.id }).select().single();
    }
    return r;
  }

  async function saveListed(t, cond, btn) {
    btn.disabled = true;
    const note = (document.getElementById("note") || {}).value?.trim() || null;
    const row = { tool_id: t.id, area_id: S.spot.id, base: S.spot.base, kind: "listed", serial_typed: S.typed.trim() || t.serial, spot_detail: S.detail.trim() || null, condition: cond, decision: cond === "scrap" ? "scrap" : "keep", certified: certValue(cond), note, counted_by: S.me.id };
    const { data, error } = await insertCount(row);
    if (error) { btn.disabled = false; toast("Didn't save: " + error.message); return; }
    S.counts.push(data); S.pick = null; S.typed = "";
    saved(data, t.serial, t.description || t.type);
  }

  // One clear screen after every save: the paint colour, where it goes, Next tool.
  function saved(c, serial, desc, madeUp, dup) {
    const m = MARK[c.condition];
    const fromFinal = S.from === "final"; S.from = "spot";
    $app.innerHTML = `<div class="saved">
      <div class="ok">✓ Saved</div>
      <p style="font-size:22px;margin:8px 0 0"><b>${esc(serial || "Tool")}</b></p>
      <p class="mute" style="margin-top:0">${esc(desc || "")}</p>
      ${isAway(c.base)
        ? `<p class="paint">${esc(condLabel[c.condition]).toUpperCase()}</p>
      <p style="font-size:20px">Recorded at ${esc(where(c).replace(c.base, baseName(c.base)))}. It's not in our yard, so no paint mark. Mark it when it comes back.</p>`
        : `<div class="swatch" style="background:${m.hex}"></div>
      <p class="paint">${m.paint.toUpperCase()} MARK</p>
      <p style="font-size:20px">${esc(m.go)}</p>`}
      ${madeUp ? `<p style="font-size:20px">No serial, so it's now <b>${esc(serial)}</b>. Stamp that number on it.</p>` : ""}
      ${dup ? `<p style="font-size:20px">New number <b>${esc(serial)}</b>. Stamp it on, so it's never mixed up with ${esc(dup.serial)}.</p>` : ""}
      ${c.certified !== null && c.certified !== undefined ? `<p class="mute">${certLabel(c.certified)}</p>` : ""}
      ${c.note ? `<p class="mute">Note: ${esc(c.note)}</p>` : ""}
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
    const away = isAway(S.spot.base);
    $app.innerHTML = `<h2>Is everything ${away ? "at" : "in"} ${esc(S.spot.name)} ${away ? "recorded" : "counted"}?</h2>
      <p>${n} tools ${away ? "recorded" : "counted"} here.</p>
      ${away ? "" : `<p>Take one last look around. Every tool should have a yellow, blue or red paint mark. Anything without a mark hasn't been counted yet.</p>`}
      <div class="stack" style="margin-top:16px"><button type="button" id="yes" class="brown">${away ? "Yes, that's all of them" : "Yes, every tool has a mark"}</button><button type="button" id="no" class="alt">Not yet, keep counting</button></div>`;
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
    const names = [...new Set([...spotsFor(S.base).filter(s => s !== "Other"), ...S.spots.filter(a => a.base === S.base).map(a => a.name)])];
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
      S.spot = sp; S.detail = document.getElementById("fd").value; S.typed = t.serial; S.pick = t; S.from = "final";
      $app.innerHTML = `<div id="matches"></div>`;
      showPick(document.getElementById("matches"));
    };
  }

  // ---------- adding a tool that isn't on the list ----------
  // The crew adds it to the tool list right here. No serial? The app gives it a NEW- number to stamp on.
  // dup = a listed tool whose number this one shares; it gets the next free number instead.
  function unlistedForm(serial, dup) {
    const types = [...new Set(S.tools.map(t => t.type).filter(Boolean))].sort();
    S.dup = dup || null; S.sameOk = false;
    const newNo = dup ? nextFree(dup.serial) : "";
    $app.innerHTML = (dup ? `<h2>Same number, different tool</h2>
      <div class="card" style="border:3px solid var(--warn)"><p style="font-size:19px;margin:0">Two tools can't share a number. This one is now</p>
      <div class="big" style="margin:8px 0">${esc(newNo)}</div>
      <p style="font-size:19px;margin:0"><b>Stamp ${esc(newNo)} on it</b> so it never gets mixed up with ${esc(dup.serial)}.</p></div>`
      : `<h2>Add a tool</h2>`) + `
      <p class="mute">${dup ? "It goes on the list" : "For a tool that isn't on the list. It goes on the list right away"}, at ${esc(baseName(S.spot.base))} · ${esc(S.spot.name)}${S.detail ? " · " + esc(S.detail) : ""}.</p>
      <label for="ph">Photo <span class="mute">(show any stamped numbers)</span></label>
      <input id="ph" type="file" accept="image/*" capture="environment">
      <img id="phPrev" class="ph hide" alt="">
      <label for="what">What type of tool?</label>
      <select id="what"><option value="">Pick one</option>${types.map(t => `<option ${dup && dup.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}<option>Other</option></select>
      <label for="desc">Description and size</label>
      <input id="desc" placeholder="e.g. 5 blade mill 73mm" value="${esc(dup ? dup.description || "" : "")}" autocomplete="off">
      ${dup ? `<input id="ser" type="hidden" value="${esc(newNo)}">` : `<label for="ser">Serial number <span class="mute">(leave blank if it has none)</span></label>
      <input id="ser" class="serial" value="${esc(serial)}" autocomplete="off" autocapitalize="characters" spellcheck="false">`}
      ${statusButtons()}
      <p id="uErr" class="err"></p>
      <div style="margin-top:12px"><button type="button" class="alt" id="cancelU">Cancel</button></div>`;
    const ph = document.getElementById("ph");
    ph.onchange = () => {
      const f = ph.files[0]; const im = document.getElementById("phPrev");
      if (f) { im.src = URL.createObjectURL(f); im.classList.remove("hide"); }
    };
    wireStatus($app, saveUnlisted);
    document.getElementById("cancelU").onclick = () => { S.dup = null; S.pick = null; S.typed = ""; renderSpot(); };
  }

  async function saveUnlisted(cond, btn) {
    const f = document.getElementById("ph").files[0];
    const what = document.getElementById("what").value, desc = document.getElementById("desc").value.trim();
    let ser = document.getElementById("ser").value.trim();
    const note = document.getElementById("note").value.trim() || null;
    const err = document.getElementById("uErr");
    if (!what && !desc && !f) { err.textContent = "Pick the type, describe it, or add a photo."; return; }
    // Number already on the list: is it that tool, or a second tool with the same number?
    if (!S.dup && ser && S.byKey.has(keyOf(ser))) {
      const ex = S.byKey.get(keyOf(ser));
      err.innerHTML = `<span style="color:var(--ink)">${esc(ex.serial)} is already on the list (${esc(ex.description || ex.type || "")}). Is this that tool?</span>
        <div class="stack" style="margin-top:8px"><button type="button" id="isIt">Yes, count that one</button><button type="button" class="brown" id="notIt">No, a different tool. Give it a new number</button></div>`;
      document.getElementById("isIt").onclick = () => { S.typed = ex.serial; S.pick = ex; renderSpot(); };
      document.getElementById("notIt").onclick = () => unlistedForm("", ex);
      return;
    }
    const madeUp = !ser;
    if (madeUp) ser = "NEW-" + Date.now().toString(36).toUpperCase().slice(-5);
    btn.disabled = true;
    try {
      let photo_path = null;
      if (f) {
        const blob = await shrink(f);
        photo_path = `${S.spot.base.replace(/\W+/g, "-")}/${Date.now()}-${S.me.id.slice(0, 8)}.jpg`;
        const { error } = await sb.storage.from("photos").upload(photo_path, blob, { contentType: "image/jpeg" });
        if (error) throw error;
      }
      const tool = { serial: ser, type: what || null, description: desc || what || null, classification: "Asset", fp_location: null, fp_status: "Added in count", renumbered_from: S.dup ? S.dup.serial : null };
      const tr = await sb.from("tools").insert(tool).select().single();
      if (tr.error) throw tr.error;
      S.tools.push(tr.data); S.byKey.set(tr.data.serial_key, tr.data); S.byId.set(tr.data.id, tr.data);
      const row = { tool_id: tr.data.id, area_id: S.spot.id, base: S.spot.base, kind: "unlisted", serial_typed: madeUp ? null : ser, what: what || null, size: desc || null, spot_detail: S.detail.trim() || null, condition: cond, decision: cond === "scrap" ? "scrap" : "keep", certified: certValue(cond), note, photo_path, counted_by: S.me.id };
      const { data, error } = await insertCount(row);
      if (error) throw error;
      S.counts.push(data); S.typed = ""; S.pick = null;
      const wasDup = S.dup; S.dup = null;
      saved(data, ser, desc || what, madeUp, wasDup);
    } catch (e) {
      btn.disabled = false;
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
    const fpTools = S.tools.filter(t => t.fp_status !== "Added in count");
    const added = S.tools.filter(t => t.fp_status === "Added in count");
    const fpFound = fpTools.filter(t => latest.has(t.id)).length;
    const now = [...latest.values()];
    const by = k => now.filter(c => status(c) === k);
    const fpLocs = [...new Set(fpTools.map(t => t.fp_location || "(no location)"))].sort();
    const locRows = fpLocs.map(loc => {
      const ts = fpTools.filter(t => (t.fp_location || "(no location)") === loc);
      const f = ts.filter(t => latest.has(t.id));
      const same = f.filter(t => latest.get(t.id).base === loc).length;
      return { loc, n: ts.length, found: f.length, same, left: ts.length - f.length };
    }).sort((a, b) => b.n - a.n);
    const bases = C.bases.map(b => ({ b, n: now.filter(c => c.base === b).length, done: S.spots.filter(a => a.base === b && a.done).length, open: S.spots.filter(a => a.base === b && !a.done).length, fo: finalOpen(b), left: stillToFind(b).length }));
    const statRows = C.bases.map(b => {
      const r = now.filter(c => c.base === b);
      return { b, good: r.filter(c => status(c) === "good").length, repair: r.filter(c => status(c) === "repair").length, scrap: r.filter(c => status(c) === "scrap").length, rental: r.filter(c => status(c) === "rental").length, wait: r.filter(c => status(c) === "scrap" && !c.reviewed_at).length, uncert: r.filter(c => c.certified === false && status(c) !== "scrap").length };
    }).filter(r => r.good + r.repair + r.scrap + r.rental);
    // Each tool once, under whoever counted it last, so this always adds up to the total on top.
    const whoRows = [...new Set(now.map(c => c.counted_by))].map(id => {
      const r = now.filter(c => c.counted_by === id);
      return { name: crewName(id), n: r.length, last: r.map(c => c.counted_at).sort().pop(), places: C.bases.map(b => ({ b, n: r.filter(c => c.base === b).length })).filter(p => p.n) };
    }).sort((a, b) => b.n - a.n);
    const waiting = by("scrap").filter(c => !c.reviewed_at).length;
    const uncert = now.filter(c => c.certified === false && status(c) !== "scrap");

    $app.innerHTML = `
      <div class="card">
        <div class="big">${now.length} <span class="mute" style="font-size:20px">${now.length === 1 ? "tool" : "tools"} counted</span></div>
        <p><b>${fpFound}</b> on the FieldPro list + <b>${now.length - fpFound}</b> added by the crew</p>
        <div class="bar" style="margin:10px 0"><i style="width:${fpTools.length ? fpFound * 100 / fpTools.length : 0}%"></i></div>
        <p class="mute">${fpFound} of the ${fpTools.length} FieldPro tools found so far.</p>
        <p class="mute">${STATUS.map(k => `${dot(k)}${condLabel[k]}: ${by(k).length}`).join(" &nbsp; ")}</p>
        ${(C.certBases || []).length ? `<p class="mute">${esc(C.certBases.join(", "))}: certified ${now.filter(c => c.certified === true).length} · uncertified ${uncert.length}</p>` : ""}
      </div>

      <h3>Who counted</h3>
      ${whoRows.length ? `<table><tr><th>Name</th><th>Tools</th><th>Last one</th></tr>
      ${whoRows.map(r => `<tr><td>${esc(r.name)}<div class="mute">${r.places.map(p => `${esc(baseName(p.b))}: ${p.n}`).join("<br>")}</div></td><td><b>${r.n}</b></td><td>${esc(when(r.last))}</td></tr>`).join("")}
      <tr><td><b>Total</b></td><td><b>${now.length}</b></td><td></td></tr></table>` : `<p class="mute">Nothing counted yet.</p>`}

      <h3>As they count</h3>
      <p class="mute">Updates every minute while this page is open. ${waiting} salvage ${waiting === 1 ? "tool is" : "tools are"} waiting for Ted to confirm.</p>
      ${statRows.length ? `<div class="scroll"><table><tr><th>Base</th><th>${dot("good")}In service</th><th>${dot("repair")}Out of service</th><th>Uncertified</th><th>${dot("scrap")}Salvage</th><th>${dot("rental")}3rd party</th><th>Salvage to confirm</th></tr>
      ${statRows.map(r => `<tr><td>${esc(baseName(r.b))}</td><td>${r.good}</td><td>${r.repair}</td><td>${certHere(r.b) ? r.uncert : "–"}</td><td>${r.scrap}</td><td>${r.rental}</td><td>${r.wait ? `<b>${r.wait}</b>` : 0}</td></tr>`).join("")}</table></div>` : `<p class="mute">Nothing counted yet.</p>`}
      <div class="grid3" style="margin-top:10px" id="revTabs">
        <button type="button" data-rv="scrap" class="alt">${dot("scrap")}Salvage</button>
        <button type="button" data-rv="repair" class="alt">${dot("repair")}Out of service</button>
        <button type="button" data-rv="notes" class="alt">With notes</button>
      </div>
      <div style="margin-top:10px"><button type="button" data-rv="rental" class="alt">${dot("rental")}3rd Party Rental</button></div>
      ${(C.certBases || []).length ? `<div style="margin-top:10px"><button type="button" data-rv="uncert" class="alt">Uncertified (${esc(C.certBases.join(", "))})</button></div>` : ""}
      <div id="rev"></div>

      <h3>Each base</h3>
      <div class="scroll"><table><tr><th>Base</th><th>Counted</th><th>Spots done</th><th>Still to find</th><th>Final check</th></tr>
      ${bases.map(r => `<tr><td>${esc(baseName(r.b))}</td><td>${r.n}</td><td>${r.done} of ${r.done + r.open}</td><td>${r.left}</td><td><button type="button" class="small ${r.fo ? "alt" : ""}" data-fo="${esc(r.b)}">${r.fo ? "Close" : "Open"}</button></td></tr>`).join("")}</table></div>
      <p class="mute">Open the final check for a base once its spots are done. Until then the crew can't see the list of what's missing, which keeps the count honest.</p>

      <h3>FieldPro said vs. found</h3>
      <div class="scroll"><table><tr><th>FieldPro location</th><th>Listed</th><th>Found anywhere</th><th>Found there</th><th>Not found yet</th></tr>
      ${locRows.map(r => `<tr><td>${esc(r.loc)}</td><td>${r.n}</td><td>${r.found}</td><td>${r.same}</td><td>${r.left ? `<b>${r.left}</b>` : 0}</td></tr>`).join("")}</table></div>

      <h3>Downloads</h3>
      <div class="stack">
        <button type="button" id="dlAll">Every tool and where it is</button>
        <button type="button" class="alt" id="dlMissing">Not found yet</button>
        <button type="button" class="alt" id="dlAdded">Added by the crew</button>
        <button type="button" class="alt" id="dlRep">Out of service</button>
        <button type="button" class="alt" id="dlCert">Uncertified</button>
        <button type="button" class="alt" id="dlScrap">Salvage</button>
        <button type="button" class="alt" id="dlRent">3rd Party Rental</button>
      </div>

      <h3>Added by the crew (${added.length})</h3>
      <div id="unl">${added.length ? "" : `<p class="mute">None yet.</p>`}</div>

      <h3>Spots</h3>
      <ul class="list">${S.spots.slice().sort((a, b) => (a.base + a.name).localeCompare(b.base + b.name)).map(a => `<li>${esc(a.base)} · <b>${esc(a.name)}</b> <span class="tag ${a.done ? "" : "amber"}">${a.done ? "Done" : "Open"}</span><div class="mute">${S.counts.filter(c => c.area_id === a.id).length} tools</div></li>`).join("") || `<li class="mute">None yet.</li>`}</ul>

      <h3>Tool list</h3>
      <div class="card">
        <p>${fpTools.length} FieldPro tools loaded. To load or update from FieldPro: Supply Chain → Assets → Export, then pick that file here. Tools already loaded are updated, not doubled.</p>
        <input id="csv" type="file" accept=".csv,text/csv">
        <p id="impMsg" class="mute"></p>
      </div>

      <h3>People</h3>
      <ul class="list">${S.crew.map(c => `<li>${esc(c.name)} <span class="mute">· ${esc(c.base || "")} · ${esc(c.role)}</span></li>`).join("")}</ul>`;

    const lists = { scrap: by("scrap"), repair: by("repair"), rental: by("rental"), notes: now.filter(c => c.note), uncert };
    const showRev = k => {
      S.revTab = k;
      $app.querySelectorAll("[data-rv]").forEach(x => x.classList.toggle("alt", x.dataset.rv !== k));
      renderReview(lists[k].slice().sort((a, b) => (a.reviewed_at ? 1 : 0) - (b.reviewed_at ? 1 : 0) || b.counted_at.localeCompare(a.counted_at)));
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
    const rowOut = (t, c) => ({ Serial: t.serial, Type: t.type, "Sub type": t.sub_type, Description: t.description, "On FieldPro list": t.fp_status === "Added in count" ? "No, added in count" : "Yes", "Renumbered from": t.renumbered_from || "", "FieldPro location": t.fp_location, Found: c ? "Yes" : "No", "Found at": c ? c.base : "", Spot: c ? spotName(c.area_id) : "", "Box / shelf": c ? c.spot_detail || "" : "", Status: c ? condLabel[status(c)] : "", Certified: c ? certLabel(c.certified) : "", "Crew said": c ? condLabel[c.condition] : "", "Ted changed to": c && c.office_condition ? condLabel[c.office_condition] : "", Notes: c ? c.note || "" : "", "Counted by": c ? crewName(c.counted_by) : "", "Counted on": c ? c.counted_at : "" });
    const pairs = cs => cs.map(c => rowOut(S.byId.get(c.tool_id), c));
    document.getElementById("dlAll").onclick = () => download("tool-count-results.csv", S.tools.map(t => rowOut(t, latest.get(t.id))));
    document.getElementById("dlMissing").onclick = () => download("tools-not-found.csv", fpTools.filter(t => !latest.has(t.id)).map(t => rowOut(t, null)));
    document.getElementById("dlAdded").onclick = () => download("tools-added-in-count.csv", added.map(t => rowOut(t, latest.get(t.id))));
    document.getElementById("dlRep").onclick = () => download("out-of-service.csv", pairs(lists.repair));
    document.getElementById("dlCert").onclick = () => download("uncertified.csv", pairs(uncert));
    document.getElementById("dlScrap").onclick = () => download("salvage.csv", pairs(lists.scrap));
    document.getElementById("dlRent").onclick = () => download("3rd-party-rental.csv", pairs(lists.rental));
    document.getElementById("csv").onchange = importCsv;
    showAdded(added.map(t => latest.get(t.id)).filter(Boolean));
    if (quiet) window.scrollTo(0, y);
  }

  // Ted's lists: confirm the crew's call or change it
  function renderReview(list) {
    const box = document.getElementById("rev"); if (!box) return;
    if (!list.length) { box.innerHTML = `<p class="mute">Nothing here.</p>`; return; }
    box.innerHTML = list.slice(0, 200).map(c => {
      const t = S.byId.get(c.tool_id) || {};
      const st = c.reviewed_at
        ? `<span class="tag">Ted: ${esc(condLabel[status(c)])}</span>`
        : status(c) === "scrap" ? `<span class="tag amber">Waiting for Ted</span>` : "";
      return `<div class="card"><b>${esc(t.serial || "")}</b> ${esc(t.description || t.type || "")}
        <div class="mute">${esc([where(c), "crew said " + condLabel[c.condition], certLabel(c.certified), crewName(c.counted_by), when(c.counted_at)].filter(Boolean).join(" · "))}</div>
        ${c.note ? `<p><b>Note:</b> ${esc(c.note)}</p>` : ""}${st ? `<p>${st}</p>` : ""}
        <div class="grid2">${STATUS.map(k => `<button type="button" class="small ${c.reviewed_at && status(c) === k ? "" : "alt"}" data-rc="${c.id}" data-rd="${k}">${dot(k)}${condLabel[k]}</button>`).join("")}</div></div>`;
    }).join("") + (list.length > 200 ? `<p class="mute">Showing 200 of ${list.length}. Use the downloads for the full list.</p>` : "");
    box.querySelectorAll("[data-rc]").forEach(b => b.onclick = async () => {
      const id = +b.dataset.rc, d = b.dataset.rd;
      const patch = { office_condition: d, reviewed_by: S.me.id, reviewed_at: new Date().toISOString() };
      const { error } = await sb.from("counts").update(patch).eq("id", id);
      if (error) { toast("Couldn't save: " + error.message); return; }
      Object.assign(S.counts.find(c => c.id === id), patch);
      toast(`Set to ${condLabel[d]}. Tell the crew to change the paint mark to ${MARK[d].paint.toLowerCase()}.`);
      office(true);
    });
  }

  async function showAdded(list) {
    const box = document.getElementById("unl"); if (!box || !list.length) return;
    const paths = list.map(c => c.photo_path).filter(Boolean);
    let urls = {};
    if (paths.length) {
      const { data } = await sb.storage.from("photos").createSignedUrls(paths, 3600);
      (data || []).forEach(d => { if (d.signedUrl) urls[d.path] = d.signedUrl; });
    }
    box.innerHTML = list.slice().reverse().map(c => {
      const t = S.byId.get(c.tool_id) || {};
      return `<div class="card"><b>${esc(t.serial)}</b> ${esc(t.description || t.type || "")}${t.renumbered_from ? ` <span class="tag warn">Same number as ${esc(t.renumbered_from)}, renumbered</span>` : ""}
      <div class="mute">${esc([where(c), condLabel[status(c)], certLabel(c.certified), crewName(c.counted_by), when(c.counted_at)].filter(Boolean).join(" · "))}</div>
      ${c.note ? `<p><b>Note:</b> ${esc(c.note)}</p>` : ""}${urls[c.photo_path] ? `<img class="ph" loading="lazy" src="${esc(urls[c.photo_path])}" alt="Photo of tool">` : ""}
      <div style="margin-top:10px"><button type="button" class="small alt" data-fix="${t.id}">Fix details</button></div></div>`;
    }).join("");
    box.querySelectorAll("[data-fix]").forEach(b => b.onclick = () => fixTool(S.byId.get(+b.dataset.fix)));
  }

  // Office tidies a crew-added tool: serial, type, description.
  function fixTool(t) {
    const types = [...new Set(S.tools.map(x => x.type).filter(Boolean))].sort();
    header("Fix tool details", true);
    $app.innerHTML = `<h2>Fix tool details</h2>
      <label for="aSer">Serial number</label>
      <input id="aSer" class="serial" value="${esc(t.serial)}" autocomplete="off">
      <label for="aType">Type</label>
      <select id="aType"><option value="">Pick one</option>${types.map(x => `<option ${x === t.type ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>
      <label for="aDesc">Description</label>
      <input id="aDesc" value="${esc(t.description || "")}" autocomplete="off">
      <label for="aOd">OD size</label>
      <input id="aOd" value="${esc(t.od_size || "")}" autocomplete="off">
      <p id="aErr" class="err"></p>
      <div class="stack" style="margin-top:12px"><button type="button" id="aSave">Save</button><button type="button" class="alt" id="aCancel">Cancel</button></div>`;
    document.getElementById("aCancel").onclick = office;
    document.getElementById("aSave").onclick = async () => {
      const serial = document.getElementById("aSer").value.trim();
      if (!serial) { document.getElementById("aErr").textContent = "It needs a serial number."; return; }
      const other = S.byKey.get(keyOf(serial));
      if (other && other.id !== t.id) { document.getElementById("aErr").textContent = "That serial is already on the list."; return; }
      const patch = { serial, type: document.getElementById("aType").value || null, description: document.getElementById("aDesc").value.trim() || null, od_size: document.getElementById("aOd").value.trim() || null };
      const { error } = await sb.from("tools").update(patch).eq("id", t.id);
      if (error) { document.getElementById("aErr").textContent = "Didn't save: " + error.message; return; }
      toast("Saved"); office();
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

  // Coming back to the app (switching apps, waking the phone): quietly pick up changes from the office.
  document.addEventListener("visibilitychange", async () => {
    if (document.visibilityState !== "visible" || !S.me) return;
    try {
      await loadData();
      if (S.spot && !S.spots.some(a => a.id === S.spot.id)) await recoverSpot();
    } catch { }
  });

  start();
})();
