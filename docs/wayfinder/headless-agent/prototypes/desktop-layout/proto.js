/* PROTOTYPE ONLY. Shared parts for the ticket 16 mockups: icons, fake data, the chat list, the vault
   sidebar, the tab strip and the prototype control bar. All names, hosts and vaults are made up. */
(function () {
  const ICONS = window.ICONS || {};
  const I = (name, cls = "") =>
    `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  // Provider marks copied from src/components/ai/EngineLogo.tsx
  const LOGO = {
    claude: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" fill="currentColor" aria-label="Claude"><path d="M8 1.5a.75.75 0 0 1 .75.75v3.94l2.787-2.787a.75.75 0 1 1 1.06 1.06L9.81 7.25H13.75a.75.75 0 0 1 0 1.5H9.81l2.787 2.787a.75.75 0 1 1-1.06 1.06L8.75 9.81v3.94a.75.75 0 0 1-1.5 0V9.81l-2.787 2.787a.75.75 0 0 1-1.06-1.06L6.19 8.75H2.25a.75.75 0 0 1 0-1.5H6.19L3.403 4.463a.75.75 0 0 1 1.06-1.06L7.25 6.19V2.25A.75.75 0 0 1 8 1.5z"/></svg>`,
    codex: (s = 14) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor" aria-label="Codex"><path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/></svg>`,
  };

  const TYPE = {
    ssh: { icon: "square-terminal", color: "var(--ssh)", label: "SSH" },
    rdp: { icon: "monitor", color: "var(--rdp)", label: "RDP" },
    vnc: { icon: "monitor", color: "var(--vnc)", label: "VNC" },
    web: { icon: "globe", color: "var(--web)", label: "Web" },
    cred: { icon: "key-round", color: "var(--cred)", label: "Credential" },
    doc: { icon: "file-text", color: "var(--doc)", label: "Document" },
  };

  const CHATS = [
    { id: "c5", t: "Clean up pihole logs", prov: "claude", state: "done", group: "Pinned", pinned: true, sub: "Freed 2.1 GB on pihole" },
    { id: "c2", t: "Why is nas-01 slow", prov: "codex", state: "needs", group: "Active", sub: "Wants to see a password", need: "Reveal the password of NAS admin (Personal) to the agent?", always: true },
    { id: "c3", t: "Renew Birchwood certificate", prov: "claude", state: "needs", group: "Active", sub: "Wants to run a command on bw-app01", need: "Run certbot renew on bw-app01 (Birchwood Clinic)?" },
    { id: "c1", t: "Patch Harbor domain controller", prov: "claude", state: "running", group: "Active", sub: "Installing 3 updates on hd-dc01" },
    { id: "c9", t: "Claude Code in a terminal", prov: "claude", state: "running", group: "Active", sub: "Terminal chat", term: true },
    { id: "c6", t: "Audit admin accounts on bw-ts01", prov: "claude", state: "paused", group: "Active", sub: "Birchwood Clinic was locked" },
    { id: "c8", t: "Set up router VPN", prov: "codex", state: "paused", group: "Active", sub: "Paused when Conduit closed" },
    { id: "c4", t: "Weekly backup check", prov: "claude", state: "done", group: "Today", sub: "Scheduled run, all 4 backups OK", sched: true },
    { id: "c7", t: "Move the printer share", prov: "codex", state: "done", group: "Yesterday", sub: "Share moved to hd-files" },
    { id: "c10", t: "Check disk alerts on hd-backup", prov: "claude", state: "done", group: "Earlier", sub: "Nov 24" },
  ];
  const CHAT_LINK = { c1: "02-chat.html", c2: "03-approval.html?state=reveal", c3: "03-approval.html", c6: "08-paused.html?state=locked", c8: "08-paused.html", c9: "09-terminal-chat.html", c4: "02-chat.html", c5: "02-chat.html", c7: "02-chat.html", c10: "02-chat.html" };

  const VAULTS = [
    { name: "Personal", trusted: true, items: [
      { f: "Home lab" },
      { n: "nas-01", ty: "ssh", d: 1, live: "You" },
      { n: "pihole", ty: "ssh", d: 1 },
      { n: "Router admin", ty: "web", d: 1 },
      { n: "NAS admin", ty: "cred", d: 1 },
    ] },
    { name: "Northwind IT", team: true, trusted: true, items: [
      { f: "Harbor Dental" },
      { n: "hd-dc01", ty: "rdp", d: 1, live: "Agent" },
      { n: "hd-backup", ty: "ssh", d: 1, live: "Agent" },
      { n: "hd-files", ty: "ssh", d: 1 },
      { n: "hd-reception", ty: "vnc", d: 1 },
      { n: "Harbor firewall", ty: "web", d: 1 },
      { n: "Harbor domain admin", ty: "cred", d: 1 },
      { n: "Patch steps", ty: "doc", d: 1 },
    ] },
    { name: "Birchwood Clinic", team: true, trusted: false, items: [
      { n: "bw-app01", ty: "ssh", d: 0 },
      { n: "bw-ts01", ty: "rdp", d: 0 },
      { n: "Clinic portal", ty: "web", d: 0 },
    ] },
    { name: "Old servers", trusted: true, locked: true, items: [] },
  ];

  const SESSIONS = [
    { n: "hd-dc01", ty: "rdp", by: "Patch Harbor domain controller", agent: true, href: "05-session-tab.html" },
    { n: "hd-backup", ty: "ssh", by: "Patch Harbor domain controller", agent: true, href: "05-session-tab.html" },
    { n: "nas-01", ty: "ssh", by: "You", agent: false, href: "05-session-tab.html?state=manual" },
  ];

  function statusMark(c) {
    if (c.state === "running") return `<span class="status running" title="Running">${I("loader-circle", "sm spin")}Running</span>`;
    if (c.state === "needs") return `<span class="status needs" title="Needs you">${I("hand", "sm")}Needs you</span>`;
    if (c.state === "paused") return `<span class="status paused" title="Paused">${I("circle-pause", "sm")}Paused</span>`;
    if (c.sched) return `<span class="status done" title="Scheduled run, done">${I("clock", "sm")}</span>`;
    return `<span class="status done" title="Done">${I("check", "sm")}</span>`;
  }

  function chatRow(c, active) {
    return `<a class="chat-row" href="${CHAT_LINK[c.id] || "02-chat.html"}" data-id="${c.id}" ${c.id === active ? "data-active" : ""}>
      <span class="prov" title="${c.prov === "claude" ? "Claude" : "Codex"}">${c.term ? I("terminal", "") : LOGO[c.prov](14)}</span>
      <span class="t">${c.t}</span>${statusMark(c)}
      <span class="sub">${c.sub}</span>
      <span class="acts"><button class="iconbtn" title="${c.pinned ? "Unpin" : "Pin"}" data-act="pin">${I("pin", "sm")}</button><button class="iconbtn" title="Archive" data-act="archive">${I("archive", "sm")}</button><button class="iconbtn" title="More">${I("ellipsis", "sm")}</button></span>
    </a>`;
  }

  // Chat list. opts: { active, view: "all" | "needs", now }
  // now: { id: {state, sub, need} } for a chat whose status on this screen is later in its story.
  function chatList(el, opts = {}) {
    let view = opts.view || "all";
    const now = opts.now || {};
    const chats = CHATS.map((c) => ({ ...c, ...(now[c.id] || {}) }));
    const archived = [];
    const needs = () => chats.filter((c) => c.state === "needs");
    function render() {
      const order = ["Pinned", "Active", "Today", "Yesterday", "Earlier"];
      let body = "";
      if (view === "needs") {
        body = needs().map((c) => `<div class="need-card">
          <div style="display:flex;align-items:center;gap:6px">${LOGO[c.prov](13)}<b style="flex:1">${c.t}</b>${c.always ? `<span class="status needs">Always asks</span>` : ""}</div>
          <div class="q">${c.need}</div>
          <div style="display:flex;gap:6px">${c.always ? `<a class="btn" href="${CHAT_LINK[c.id]}">Open to answer</a>` : `<a class="btn" href="${CHAT_LINK[c.id]}">Open</a><button class="btn">Once</button><button class="btn">Deny</button>`}</div>
        </div>`).join("") + `<div class="group" style="padding-top:14px">Nothing else is waiting. Chats that only finished show in All chats.</div>`;
      } else {
        for (const g of order) {
          const rows = chats.filter((c) => (c.pinned ? "Pinned" : c.group === "Pinned" ? "Today" : c.group) === g);
          if (!rows.length) continue;
          body += `<div class="group">${g === "Active" ? "Working now" : g}</div>` + rows.map((c) => chatRow(c, opts.active)).join("");
        }
      }
      el.innerHTML = `
        <div class="tools chat-tools">
          <button class="btn primary" style="justify-content:center" onclick="location.href='07-new-chat.html'">${I("plus")}New chat</button>
          <div class="search">${I("search", "sm")}<input placeholder="Search chats" aria-label="Search chats"></div>
          <div class="seg" role="group" aria-label="Chat list view">
            <button aria-pressed="${view === "all"}" data-view="all">All chats</button>
            <button aria-pressed="${view === "needs"}" data-view="needs">${I("hand", "sm")}Needs you <span class="count">${needs().length}</span></button>
          </div>
        </div>
        <div class="list">${body}</div>
        <div class="foot">
          <a href="#" title="Scheduled chats run by themselves on a timer">${I("calendar")}Scheduled chats<span class="spacer"></span><span class="faint">2</span></a>
          <a href="#" data-archived>${I("archive")}Archived<span class="spacer"></span><span class="faint">${14 + archived.length}</span></a>
          <a href="#">${I("settings")}Settings</a>
        </div>`;
      el.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { view = b.dataset.view; render(); });
      el.querySelectorAll("[data-act]").forEach((b) => b.onclick = (e) => {
        e.preventDefault(); e.stopPropagation();
        const id = b.closest(".chat-row").dataset.id; const i = chats.findIndex((c) => c.id === id);
        if (b.dataset.act === "pin") chats[i].pinned = !chats[i].pinned;
        else { archived.push(chats[i]); chats.splice(i, 1); toast(`Archived. Its agent's sessions closed.`); }
        render();
      });
    }
    render();
  }

  function entryRow(it) {
    if (it.f) return `<div class="erow folder" style="--depth:0">${I("chevron-down", "sm")}${I("folder")}${it.f}</div>`;
    const ty = TYPE[it.ty];
    const live = it.live ? `<span class="live"><span class="live-dot"></span>${it.live === "Agent" ? I("bot", "sm") : ""}</span>` : "";
    const href = ["ssh", "rdp", "vnc", "web"].includes(it.ty) ? "05-session-tab.html?state=manual" : "#";
    return `<a class="erow" href="${href}" style="--depth:${it.d}" title="${ty.label}${href !== "#" ? ", click to open a manual session" : ""}"><span style="color:${ty.color};display:inline-flex">${I(ty.icon)}</span>${it.n}${live}</a>`;
  }

  // Vault sidebar. opts: { showSessions, title }
  function vaultSidebar(el, opts = {}) {
    let q = "";
    function body() {
      if (q) {
        let hits = "";
        for (const v of VAULTS.filter((v) => !v.locked)) for (const it of v.items) {
          if (it.n && it.n.toLowerCase().includes(q)) hits += entryRow({ ...it, d: 0 }).replace("</a>", `<span class="hit-vault">${v.name}</span></a>`);
        }
        return `<div class="sec-label">Results from 3 open vaults</div>${hits || `<div class="locked-note">No match in open vaults.</div>`}
          <div class="locked-note">${I("lock", "sm")}Old servers is locked, so it was not searched.</div>`;
      }
      const sess = opts.showSessions === false ? "" : `<div class="sessions-box"><div class="sec-label">${I("layers", "sm")}Open sessions<span class="spacer"></span>${SESSIONS.length}</div>
        ${SESSIONS.map((s) => `<a class="sess-row" href="${s.href}"><span class="live-dot"></span><span style="color:${TYPE[s.ty].color};display:inline-flex">${I(TYPE[s.ty].icon)}</span>${s.n}<span class="by" title="${s.agent ? "Opened by the agent in this chat" : "Manual session"}">${s.agent ? I("bot", "sm") + " " + s.by : "Manual"}</span></a>`).join("")}</div>`;
      return sess + VAULTS.map((v, i) => `<div class="vsec ${v.team ? "team" : ""}" ${v.locked ? "data-locked" : ""} data-i="${i}">
        <div class="vhead">${I("chevron-down", "sm chev")}<span style="display:inline-flex;color:${v.locked ? "var(--ink-disabled)" : "var(--ink-muted)"}" title="${v.locked ? "Locked" : "Open"}">${I(v.locked ? "lock" : "lock-open", "sm")}</span>
          <span class="vname" title="${v.name}">${v.name}</span>${v.team ? `<span class="team-tag">Team</span>` : ""}
          ${v.trusted ? `<span class="trust" title="Trusted vault: agents may open it without asking">${I("shield-check", "sm")}Trusted</span>` : `<a href="06-unlock.html?state=trust" class="untrusted" title="Agents must ask you to unlock this vault. Click to trust it.">Not trusted</a>`}
          <span class="spacer"></span>${v.locked ? `<a class="btn" style="height:22px;padding:0 8px" href="06-unlock.html">Unlock</a>` : `<button class="iconbtn" title="Lock ${v.name}" data-lock="${i}">${I("lock", "sm")}</button>`}
        </div>
        <div class="vbody">${v.locked ? `<div class="locked-note">Locked. Its chats wait until you unlock it.</div>` : v.items.map(entryRow).join("")}</div>
      </div>`).join("");
    }
    function render() {
      el.innerHTML = `${opts.noBar ? "" : `<div class="bar"><span class="bar-title">${opts.title || "Vaults"}</span><span class="spacer"></span><button class="iconbtn" title="Add an entry">${I("plus")}</button><button class="iconbtn" title="Open another vault">${I("folder")}</button></div>`}
        <div class="tools"><div class="search">${I("search", "sm")}<input placeholder="Search all open vaults" aria-label="Search all open vaults" value="${q}"></div></div>
        <div class="list" data-vlist>${body()}</div>`;
      const inp = el.querySelector("input");
      inp.oninput = () => { q = inp.value.toLowerCase(); el.querySelector("[data-vlist]").innerHTML = body(); wire(); };
      wire();
    }
    function wire() {
      el.querySelectorAll(".vsec:not([data-locked]) .vhead").forEach((h) => h.onclick = (e) => {
        if (e.target.closest("[data-lock]")) return;
        h.parentElement.toggleAttribute("data-collapsed");
      });
      el.querySelectorAll("[data-lock]").forEach((b) => b.onclick = (e) => {
        e.stopPropagation();
        const v = VAULTS[+b.dataset.lock];
        const users = v.name === "Northwind IT" ? 1 : v.name === "Birchwood Clinic" ? 1 : 0;
        if (users) lockWarning(v.name); else toast(`${v.name} locked.`);
      });
    }
    render();
  }

  function lockWarning(name) {
    const win = document.querySelector(".window");
    const s = document.createElement("div");
    s.className = "scrim";
    s.innerHTML = `<div class="dialog" role="dialog" aria-label="Lock ${name}">
      <div class="dh">${I("lock", "lg")}<h2>Lock ${name}?</h2></div>
      <div class="db"><div>1 chat is using this vault right now.</div>
        <div class="box"><b>Patch Harbor domain controller</b><div class="muted" style="font-size:12px">2 sessions open: hd-dc01, hd-backup</div></div>
        <div>If you lock it, those sessions close and the chat pauses. It can carry on after you unlock the vault again.</div></div>
      <div class="df"><button class="btn" data-x>Cancel</button><button class="btn primary" data-x>Lock and pause 1 chat</button></div></div>`;
    s.querySelectorAll("[data-x]").forEach((b) => b.onclick = () => s.remove());
    win.appendChild(s);
  }

  // Tab strip. tabs: [{label, kind:'chat'|'ssh'|..., agent, active, href}]
  function tabStrip(tabs) {
    return tabs.map((t) => {
      if (t.sep) return `<span class="tab-sep"></span>`;
      const icon = t.kind === "chat" ? `<span style="display:inline-flex">${I("message-square")}</span>` : `<span style="display:inline-flex;color:${TYPE[t.kind].color}">${I(TYPE[t.kind].icon)}</span>`;
      const owner = t.agent ? `<span class="owner" title="Opened by the agent in ${t.agent}">${I("bot", "sm")}</span>` : "";
      const held = t.held ? `<span title="You have control" style="color:var(--warning);display:inline-flex">${I("hand", "sm")}</span>` : "";
      return `<a class="tab" href="${t.href || "#"}" ${t.active ? "data-active" : ""} title="${t.title || t.label}">${icon}<span class="l">${t.label}</span>${owner}${held}${t.kind === "chat" ? "" : `<span class="iconbtn" style="width:18px;height:18px">${I("x", "sm")}</span>`}</a>`;
    }).join("");
  }

  const DEFAULT_TABS = (active = "chat") => [
    { label: "Patch Harbor domain controller", kind: "chat", active: active === "chat", href: "02-chat.html", title: "The open chat. Pick another chat in the list to show it here." },
    { sep: true },
    { label: "hd-dc01", kind: "rdp", agent: "Patch Harbor domain controller", active: active === "hd-dc01", href: "05-session-tab.html" },
    { label: "hd-backup", kind: "ssh", agent: "Patch Harbor domain controller", active: active === "hd-backup", href: "05-session-tab.html" },
    { label: "nas-01", kind: "ssh", active: active === "nas-01", href: "05-session-tab.html?state=manual", title: "Manual session, opened by you" },
  ];

  // Scroll el into view inside its own .scroll pane only. scrollIntoView would also scroll the page.
  function scrollInPane(el, block = "center") {
    const sc = el && el.closest(".scroll");
    if (!sc) return;
    const e = el.getBoundingClientRect(), p = sc.getBoundingClientRect();
    const top = e.top - p.top + sc.scrollTop, pad = 12;
    const to = block === "end" ? top + e.height + pad - sc.clientHeight
      : block === "start" ? top - pad
      : top - (sc.clientHeight - e.height) / 2;
    sc.scrollTop = Math.max(0, to);
  }

  function toast(text) {
    const win = document.querySelector(".window");
    const t = document.createElement("div");
    t.style.cssText = "position:absolute;right:16px;bottom:16px;z-index:90;background:var(--overlay);border:1px solid var(--stroke-dim);border-radius:6px;padding:8px 12px;display:flex;gap:8px;align-items:center;box-shadow:0 0 12px rgba(0,0,0,.3)";
    t.innerHTML = I("circle-check") + text;
    win.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  const PAGES = [
    ["index.html", "Index"],
    ["01-home-a.html", "1A Home, vaults right"],
    ["01-home-b.html", "1B Home, one left rail"],
    ["02-chat.html", "2 Chat view"],
    ["03-approval.html", "3 Approval"],
    ["04-rewind.html", "4 Rewind"],
    ["05-session-tab.html", "5 Session tab"],
    ["06-unlock.html", "6 Start unlock and trust"],
    ["07-new-chat.html", "7 New chat"],
    ["08-paused.html", "8 Paused chats"],
    ["09-terminal-chat.html", "9 Terminal chat"],
    ["10-tray.html", "10 Tray"],
  ];

  // Prototype bar: prev / index / next, theme toggle, and this page's states.
  // states: [{id, label}] ; onState(id) is called on change; initial from ?state=
  function protoBar(states, onState) {
    const here = location.pathname.split("/").pop() || "index.html";
    const i = PAGES.findIndex((p) => p[0] === here);
    const prev = PAGES[i - 1], next = PAGES[i + 1];
    const bar = document.createElement("div");
    bar.className = "proto-bar";
    const params = new URLSearchParams(location.search);
    let cur = params.get("state") || (states && states[0] && states[0].id);
    function draw() {
      bar.innerHTML = `${prev ? `<a href="${prev[0]}" title="${prev[1]}">${I("chevron-right", "sm").replace("<svg", '<svg style="transform:rotate(180deg)"')}Back</a>` : ""}
        <a href="index.html">All screens</a>
        ${next ? `<a href="${next[0]}" title="${next[1]}">Next${I("chevron-right", "sm")}</a>` : ""}
        <span class="sep"></span>
        <button data-theme>${I(document.documentElement.classList.contains("dark") ? "sun" : "moon", "sm")}${document.documentElement.classList.contains("dark") ? "Light" : "Dark"}</button>
        ${states && states.length > 1 ? `<span class="sep"></span><span class="lbl">State</span>` + states.map((s) => `<button aria-pressed="${s.id === cur}" data-s="${s.id}">${s.label}</button>`).join("") : ""}`;
      bar.querySelector("[data-theme]").onclick = () => {
        const dark = document.documentElement.classList.contains("dark");
        document.documentElement.classList.toggle("dark", !dark);
        document.documentElement.classList.toggle("light", dark);
        try { localStorage.setItem("proto-theme", dark ? "light" : "dark"); } catch (e) {}
        draw();
      };
      bar.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => { cur = b.dataset.s; setState(cur); draw(); });
    }
    function setState(id) {
      document.querySelectorAll("[data-state-show]").forEach((el) => el.toggleAttribute("data-on", el.dataset.stateShow.split(" ").includes(id)));
      document.body.dataset.state = id;
      if (onState) onState(id);
    }
    draw();
    document.body.appendChild(bar);
    if (states) setState(cur);
    return { set: (id) => { cur = id; setState(id); draw(); } };
  }

  try {
    const t = localStorage.getItem("proto-theme");
    if (t) { document.documentElement.classList.remove("dark", "light"); document.documentElement.classList.add(t); }
  } catch (e) {}

  // Fill icon placeholders: <i data-i="lock"></i>, <i data-logo="claude"></i>
  function hydrate(root = document) {
    root.querySelectorAll("i[data-i]").forEach((el) => { el.outerHTML = I(el.dataset.i, el.className); });
    root.querySelectorAll("i[data-logo]").forEach((el) => { el.outerHTML = LOGO[el.dataset.logo](+(el.dataset.size || 14)); });
  }
  document.addEventListener("DOMContentLoaded", () => {
    hydrate();
    document.querySelectorAll("[data-slot=chats]").forEach((el) => chatList(el, { active: el.dataset.active, view: el.dataset.view }));
    document.querySelectorAll("[data-slot=vaults]").forEach((el) => vaultSidebar(el, { noBar: el.dataset.nobar === "1" }));
    document.querySelectorAll("[data-slot=tabs]").forEach((el) => { el.innerHTML = tabStrip(DEFAULT_TABS(el.dataset.active || "chat")); });
    document.querySelectorAll(".tool").forEach((d) => d.querySelector("summary") && 0);
  });

  window.Proto = { I, LOGO, scrollInPane, chatList, vaultSidebar, tabStrip, DEFAULT_TABS, protoBar, toast, hydrate, PAGES, CHATS, lockWarning };
})();
