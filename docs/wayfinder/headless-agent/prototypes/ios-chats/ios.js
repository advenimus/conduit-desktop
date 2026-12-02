/* PROTOTYPE ONLY. Shared parts for the ticket 17 phone mockups: icons, made-up data that matches the
   desktop prototype (../desktop-layout/proto.js), phone screen builders, the page frame and the control bar.
   All names, hosts, vaults and servers are made up. */
(function () {
  const ICONS = Object.assign(window.ICONS || {}, {
    "scan-face": '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
    "qr-code": '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
    "laptop": '<path d="M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z"/><path d="M20.054 15.987H3.946"/>',
    "trash": '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    "house": '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    "wifi-off": '<path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/>',
    "chevron-left": '<path d="m15 18-6-6 6-6"/>',
    "camera": '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    "unlink": '<path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"/><line x1="8" x2="8" y1="2" y2="5"/><line x1="2" x2="5" y1="8" y2="8"/><line x1="16" x2="16" y1="19" y2="22"/><line x1="19" x2="22" y1="16" y2="16"/>',
    "image": '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    "square-pen": '<path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z"/>',
    "messages": '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
    "copy": '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    "star": '<path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z"/>',
    "bolt": '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  });
  const I = (name, cls = "") =>
    `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  // Provider marks copied from src/components/ai/EngineLogo.tsx (via the desktop prototype)
  const LOGO = {
    claude: (s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 16 16" fill="currentColor" aria-label="Claude"><path d="M8 1.5a.75.75 0 0 1 .75.75v3.94l2.787-2.787a.75.75 0 1 1 1.06 1.06L9.81 7.25H13.75a.75.75 0 0 1 0 1.5H9.81l2.787 2.787a.75.75 0 1 1-1.06 1.06L8.75 9.81v3.94a.75.75 0 0 1-1.5 0V9.81l-2.787 2.787a.75.75 0 0 1-1.06-1.06L6.19 8.75H2.25a.75.75 0 0 1 0-1.5H6.19L3.403 4.463a.75.75 0 0 1 1.06-1.06L7.25 6.19V2.25A.75.75 0 0 1 8 1.5z"/></svg>`,
    codex: (s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="currentColor" aria-label="Codex"><path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/></svg>`,
  };

  // ---------- Made-up data, the same story as the desktop prototype ----------
  const HOSTS = [
    { id: "studio", name: "Studio Mac", os: "macOS", state: "online", sub: "2 need you, 2 working", paired: "Nov 12", used: "Now" },
    { id: "front", name: "Front desk PC", os: "Windows", state: "unlock", sub: "Needs unlock since 8:12 am", paired: "Nov 20", used: "Today at 8:05 am" },
    { id: "den", name: "Den Linux box", os: "Linux", state: "offline", sub: "Last seen yesterday at 11:40 pm", paired: "Oct 30", used: "Yesterday at 11:40 pm" },
  ];

  const CHATS = [
    { id: "c5", t: "Clean up pihole logs", prov: "claude", state: "done", group: "Pinned", sub: "Freed 2.1 GB on pihole" },
    { id: "c2", t: "Why is nas-01 slow", prov: "codex", state: "needs", group: "Active", sub: "Wants to see a password", need: "Show the agent the password of NAS admin?", vault: "Personal", always: true },
    { id: "c3", t: "Renew Birchwood certificate", prov: "claude", state: "needs", group: "Active", sub: "Wants to run a command on bw-app01", need: "Run certbot renew on bw-app01?", vault: "Birchwood Clinic" },
    { id: "c1", t: "Patch Harbor domain controller", prov: "claude", state: "running", group: "Active", sub: "Installing 3 updates on hd-dc01" },
    { id: "c9", t: "Claude Code in a terminal", prov: "claude", state: "running", group: "Active", sub: "Terminal chat. Open it on Studio Mac.", term: true },
    { id: "c6", t: "Audit admin accounts on bw-ts01", prov: "claude", state: "paused", group: "Active", sub: "Birchwood Clinic was locked" },
    { id: "c8", t: "Set up router VPN", prov: "codex", state: "paused", group: "Active", sub: "Paused when Conduit closed" },
    { id: "c4", t: "Weekly backup check", prov: "claude", state: "done", group: "Today", sub: "Scheduled run, all 4 backups OK", sched: true },
    { id: "c7", t: "Move the printer share", prov: "codex", state: "done", group: "Yesterday", sub: "Share moved to hd-files" },
    { id: "c10", t: "Check disk alerts on hd-backup", prov: "claude", state: "done", group: "Earlier", sub: "Nov 24" },
  ];
  const CHAT_LINK = { c1: "06-chat.html", c2: "07-approval.html?state=always", c4: "06-chat.html", c5: "06-chat.html", c7: "06-chat.html", c10: "06-chat.html" };

  // ---------- Small builders ----------
  function statusMark(c) {
    if (c.state === "running") return `<span class="status running">${I("loader-circle", "spin")}Running</span>`;
    if (c.state === "needs") return `<span class="status needs">${I("hand")}Needs you</span>`;
    if (c.state === "paused") return `<span class="status paused">${I("circle-pause")}Paused</span>`;
    if (c.sched) return `<span class="status sched" title="Scheduled run">${I("clock")}</span>`;
    return `<span class="status done">${I("check")}</span>`;
  }
  function chatRow(c) {
    const href = CHAT_LINK[c.id];
    const why = c.term ? "Terminal chats open only on the host. See question 9 in NOTES.md." : c.state === "needs" ? "Opens the chat at its question, as on screen 7. This chat is not mocked." : "Not mocked on the phone. Same as desktop screen 8, Paused chats.";
    const tag = href ? `a href="${href}"` : `div data-toast="${why}" role="button" tabindex="0" style="cursor:pointer"`;
    return `<${tag} class="crow ${c.term ? "dim" : ""}" data-id="${c.id}">
      <span class="pv">${c.term ? I("terminal") : LOGO[c.prov](15)}</span>
      <span class="tt">${c.t}</span>${statusMark(c)}
      <span class="sub">${c.sub}</span></${href ? "a" : "div"}>`;
  }
  function chatGroups(now = {}) {
    const chats = CHATS.map((c) => ({ ...c, ...(now[c.id] || {}) }));
    const order = ["Pinned", "Active", "Today", "Yesterday", "Earlier"];
    return order.map((g) => {
      const rows = chats.filter((c) => c.group === g);
      if (!rows.length) return "";
      return `<div class="sec"><div class="sec-h">${g === "Active" ? "Working now" : g}</div><div class="group">${rows.map(chatRow).join("")}</div></div>`;
    }).join("");
  }
  function needCards(now = {}, host = false) {
    const chats = CHATS.map((c) => ({ ...c, ...(now[c.id] || {}) })).filter((c) => c.state === "needs");
    return chats.map((c) => `<div class="need ${c.always ? "always" : ""}" data-need="${c.id}">
      <div class="hd">${LOGO[c.prov](13)}<span style="flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${host ? "Studio Mac, " : ""}${c.t}</span>${c.always ? `<span class="status always">Always asks</span>` : ""}</div>
      <div class="q">${c.need}</div>
      <div class="footnote">In ${c.vault}${c.always ? ". Needs Face ID, so it opens the chat." : ""}</div>
      <div class="acts">${c.always
        ? `<a class="btn tint md" href="${CHAT_LINK[c.id]}">${I("scan-face")}Open to answer</a>`
        : `<button class="btn fill md" data-answer="Once">Once</button><button class="btn gray md" data-answer="Deny">Deny</button><button class="btn gray md" style="width:auto" data-toast="Opens the chat at its question, as on screen 7. This chat is not mocked." aria-label="Open chat">${I("chevron-right")}</button>`}</div>
    </div>`).join("");
  }

  function statusBar(light, clock) {
    return `<div class="sb" ${light ? 'style="color:#fff"' : ""}><span>${clock || "10:14"}</span><span class="r">
      <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>
      <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor"><path d="M8 2.6c2.2 0 4.2.8 5.7 2.2l1.1-1.2A10 10 0 0 0 8 1 10 10 0 0 0 1.2 3.6l1.1 1.2A8.3 8.3 0 0 1 8 2.6zm0 3.3c1.3 0 2.5.5 3.4 1.3l1.1-1.2A6.6 6.6 0 0 0 8 4.3 6.6 6.6 0 0 0 3.5 6l1.1 1.2C5.5 6.4 6.7 5.9 8 5.9zm0 3.3c.5 0 .9.2 1.2.5L8 11 6.8 9.7c.3-.3.7-.5 1.2-.5z"/></svg>
      <svg width="27" height="12" viewBox="0 0 27 12" fill="none"><rect x=".5" y=".5" width="23" height="11" rx="3.5" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="17" height="8" rx="2" fill="currentColor"/><path d="M25 4v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2z" fill="currentColor" opacity=".4"/></svg></span></div>`;
  }
  function phone(inner, o = {}) {
    return `<div class="phone-wrap"><div class="device ${o.ipad ? "ipad" : ""}"><div class="screen ${o.cls || ""}" ${o.bg ? `style="background:${o.bg}"` : ""}>
      ${o.ipad ? "" : `<div class="island"></div>`}${o.noStatus ? "" : statusBar(o.lightStatus, o.clock)}${inner}<div class="homebar" ${o.lightStatus ? 'style="background:#fff"' : ""}></div></div></div>
      ${o.label ? `<div class="label-under">${o.label}${o.sub ? `<small>${o.sub}</small>` : ""}</div>` : ""}</div>`;
  }
  function nav(o = {}) {
    return `<div class="nav ${o.line ? "barline" : ""}" ${o.style ? `style="${o.style}"` : ""}><div class="l">${o.left || ""}</div><div class="t">${o.title || ""}${o.sub ? `<small>${o.sub}</small>` : ""}</div><div class="r">${o.right || ""}</div></div>`;
  }
  const back = (label, href) => `<a class="nbtn back" href="${href || "#"}">${I("chevron-left")}${label}</a>`;

  // ---------- Chat view parts (text matches the desktop chat.js) ----------
  function chips(o = {}) {
    const prov = o.prov || "claude";
    return `<div class="chips">
      <span class="chip" title="Provider is fixed for this chat">${LOGO[prov](13)}${prov === "claude" ? "Claude" : "Codex"}<span class="k">${prov === "claude" ? "Sonnet" : "Default"}</span></span>
      <button class="chip" title="Approval mode">${I("shield-check")}${o.mode || "Ask for changes"}${I("chevron-down", "chev")}</button>
      <button class="chip" title="Vaults on the host this chat can reach">${I("lock-open")}<span class="k">Can reach</span>${o.reach || `<span class="vchip team">Northwind IT</span><span class="vchip">Personal</span>`}${I("chevron-down", "chev")}</button>
    </div>`;
  }
  function tool(label, kind, body, open) {
    return `<details class="tool" ${open ? "open" : ""}><summary>${I("chevron-right", "chev")}${I(kind === "Look" ? "eye" : "wrench")}<span class="x">${label}</span><span class="kind">${kind}</span><span class="ok">${I("check")}</span></summary><div class="body">${body}</div></details>`;
  }
  const termLines = `<span class="g">agent@hd-backup</span>:<span class="b">~</span>$ df -h /srv/backup
Filesystem   Size  Used Avail Use% Mounted on
/dev/sdb1    1.8T  1.4T  412G  77% /srv/backup
<span class="g">agent@hd-backup</span>:<span class="b">~</span>$ ls -t /srv/backup/hd-dc01 | head -3
hd-dc01-2026-12-01.vhdx
hd-dc01-2026-11-30.vhdx
hd-dc01-2026-11-29.vhdx
<span class="g">agent@hd-backup</span>:<span class="b">~</span>$`;
  const rdpPic = `<div class="rdp"><div class="icons"><i></i><i></i><i></i></div><div class="win"><div class="wt">Updates</div><div class="wb"><div class="row hi"></div><div class="row"></div><div class="row"></div><div class="row" style="width:70%"></div><div class="btnr"></div></div></div><div class="taskbar"></div></div>`;
  function sessionCard(kind, o = {}) {
    const ssh = kind === "ssh";
    const name = ssh ? "hd-backup" : "hd-dc01";
    return `<div class="scard" style="--rail:var(--${kind})">
      <div class="rail"></div><div class="inner">
        <div class="sh"><span style="color:var(--${kind});display:inline-flex">${I(ssh ? "square-terminal" : "monitor")}</span><span class="name">${name}</span><span class="where">${ssh ? "SSH" : "RDP"}</span><span class="who"><span class="live-dot"></span>${I("bot")}Agent</span></div>
        <a class="pic" href="06-chat.html?state=${ssh ? "pic-ssh" : "pic"}" aria-label="Open the picture of ${name}">${ssh ? `<div class="term">${termLines}</div>` : rdpPic}<span class="stamp">${I("image")}${o.age || "3 s ago"}</span></a>
        <div class="sf">${I("eye")}<span>Picture only. Take over at Studio Mac.</span></div>
      </div></div>`;
  }
  function partOne() {
    return `
      <div class="sysline">Today 10:02</div>
      <div class="msg-user">Install this month's Windows updates on hd-dc01. Check that hd-backup has room for a fresh backup first.</div>
      <div class="msg-agent"><p>I'll check the backup server's free space first, then open the domain controller.</p></div>
      <div>${tool("Opened a session to hd-backup", "Look", `<span class="lbl">Northwind IT, hd-backup (SSH), as the saved credential "Harbor backup".</span>Connected in 0.8 s`)}
        ${tool("Ran <code>df -h /srv/backup</code> on hd-backup", "Act", `<span class="lbl">Allowed: "This asset in this chat", given 10:02.</span>/dev/sdb1  1.8T  1.4T  412G  77%  /srv/backup`)}
        ${tool("Ran <code>ls -t /srv/backup/hd-dc01</code> on hd-backup", "Act", `hd-dc01-2026-12-01.vhdx\nhd-dc01-2026-11-30.vhdx\nhd-dc01-2026-11-29.vhdx`)}</div>
      ${sessionCard("ssh", { age: "12 s ago" })}
      <div class="msg-agent"><p>hd-backup has 412 GB free and last night's backup of hd-dc01 is there. That is plenty. Opening hd-dc01 now.</p></div>`;
  }
  const STREAM = "Three updates are waiting on hd-dc01. One of them needs a restart.||I'll install all three now. Before restarting, I'll ask you, because a restart of the domain controller logs everyone out for a few minutes.";
  function partTwo(done) {
    return `
      <div>${tool("Opened a session to hd-dc01", "Look", `<span class="lbl">Northwind IT, hd-dc01 (RDP), as "Harbor domain admin". The password was typed by Conduit; the agent did not see it.</span>Connected, 1600 x 900`)}
        ${tool("Took a screenshot of hd-dc01", "Look", `<span class="lbl">Screenshot kept with the chat on the host for 30 days.</span>[picture 1600 x 900]`)}
        ${tool("Clicked Check for updates on hd-dc01", "Act", `click at 812, 404`)}</div>
      ${sessionCard("rdp")}
      <div class="msg-agent" data-stream>${done ? STREAM.split("||").map((p) => `<p>${p}</p>`).join("") : ""}</div>`;
  }
  function stream(el, done) {
    let i = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    (function tick() {
      if (!el.isConnected) return;
      i = reduce ? STREAM.length : Math.min(STREAM.length, i + 3);
      const html = STREAM.slice(0, i).split("||").map((p) => `<p>${p}</p>`).join("");
      el.innerHTML = i < STREAM.length ? html.replace(/<\/p>$/, `<span class="caret"></span></p>`) : html;
      const sc = el.closest(".scroll"); if (sc) sc.scrollTop = sc.scrollHeight;
      if (i < STREAM.length) setTimeout(tick, 35); else if (done) done();
    })();
  }
  function composer(text, o = {}) {
    return `<div class="composer"><button class="cbtn plus" aria-label="Point at an asset">${I("plus")}</button>
      <div class="field ${text ? "filled" : ""}">${text || "Message the agent"}</div>
      ${o.running ? `<button class="cbtn stop" aria-label="Stop the agent">${I("square")}</button>` : ""}<button class="cbtn send" aria-label="Send">${I("arrow-up")}</button></div>`;
  }
  function chatNav(o = {}) {
    return nav({ line: false, left: back("", o.backHref || "05-chat-list.html"), title: o.title || "Patch Harbor domain controller", sub: o.sub || `<span style="color:var(--accent)">Running on Studio Mac</span>`,
      right: `<button class="nbtn" aria-label="More: rename, pin, archive">${I("ellipsis")}</button>` });
  }
  function faceHud(state = "scan", text) {
    return `<div class="hud ${state === "ok" ? "ok" : ""}">${I(state === "ok" ? "circle-check" : "scan-face")}<span>${text || (state === "ok" ? "" : "Face ID")}</span></div>`;
  }

  // QR pattern for the host panel (decorative, deterministic, encodes nothing)
  function qr(size = 150) {
    const n = 25, c = size / n; let s = 7, out = "";
    const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    const finder = (x, y) => `<rect x="${x * c}" y="${y * c}" width="${7 * c}" height="${7 * c}" fill="#000"/><rect x="${(x + 1) * c}" y="${(y + 1) * c}" width="${5 * c}" height="${5 * c}" fill="#fff"/><rect x="${(x + 2) * c}" y="${(y + 2) * c}" width="${3 * c}" height="${3 * c}" fill="#000"/>`;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const inF = (x < 8 && y < 8) || (x > 16 && y < 8) || (x < 8 && y > 16);
      if (!inF && rnd() > .52) out += `<rect x="${x * c}" y="${y * c}" width="${c}" height="${c}" fill="#000"/>`;
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Pairing code picture">${out}${finder(0, 0)}${finder(18, 0)}${finder(0, 18)}</svg>`;
  }

  // ---------- Page frame ----------
  const PAGES = [
    ["index.html", "Index"],
    ["01-placement.html", "1 Where Chats lives"],
    ["02-face-id.html", "2 Face ID gate"],
    ["03-pairing.html", "3 Pairing"],
    ["04-hosts.html", "4 Host list"],
    ["05-chat-list.html", "5 Chat list"],
    ["06-chat.html", "6 Chat view"],
    ["07-approval.html", "7 Approval"],
    ["08-rewind.html", "8 Rewind"],
    ["09-new-chat.html", "9 New chat"],
    ["10-notifications.html", "10 Notifications"],
    ["11-host-states.html", "11 Host states"],
    ["12-settings.html", "12 Settings"],
    ["13-ipad.html", "13 iPad chat"],
  ];

  try {
    const t = localStorage.getItem("ios-proto-theme");
    if (t) { document.documentElement.classList.remove("dark", "light"); document.documentElement.classList.add(t); }
  } catch (e) {}

  let fitEl, stageEl;
  function refit() {
    if (!fitEl) return;
    fitEl.style.zoom = 1;
    const w = fitEl.offsetWidth, h = fitEl.offsetHeight;
    const aw = stageEl.clientWidth - 24, ah = stageEl.clientHeight - 12;
    fitEl.style.zoom = Math.min(1, aw / w, ah / h);
  }
  window.addEventListener("resize", refit);

  // page({ title, hint, when, states: [{id, label}], render(stateId) -> html for the .fit row, after(stateId, set) })
  function page(o) {
    const here = location.pathname.split("/").pop() || "index.html";
    const i = PAGES.findIndex((p) => p[0] === here);
    const prev = PAGES[i - 1], next = PAGES[i + 1];
    document.body.innerHTML = `<div class="cap"><b>${o.title}</b><span>${o.hint || ""}</span></div><main class="stage"><div class="fit"></div></main><nav class="proto-bar" aria-label="Prototype controls"></nav>`;
    stageEl = document.querySelector(".stage"); fitEl = document.querySelector(".fit");
    const bar = document.querySelector(".proto-bar");
    const states = o.states || [];
    let cur = new URLSearchParams(location.search).get("state");
    if (!states.find((s) => s.id === cur)) cur = states[0] && states[0].id;
    function drawBar() {
      const dark = document.documentElement.classList.contains("dark");
      bar.innerHTML = `${prev ? `<a href="${prev[0]}" title="${prev[1]}">${I("chevron-left")}Back</a>` : ""}<a href="index.html">All screens</a>${next ? `<a href="${next[0]}" title="${next[1]}">Next${I("chevron-right")}</a>` : ""}
        <span class="sep"></span><button data-theme>${I(dark ? "sun" : "moon")}${dark ? "Light" : "Dark"}</button>
        ${states.length > 1 ? `<span class="sep"></span><span class="lbl">${o.when || "State"}</span>${states.map((s) => `<button aria-pressed="${s.id === cur}" data-s="${s.id}">${s.label}</button>`).join("")}` : ""}`;
      bar.querySelector("[data-theme]").onclick = () => {
        document.documentElement.classList.toggle("dark", !dark); document.documentElement.classList.toggle("light", dark);
        try { localStorage.setItem("ios-proto-theme", dark ? "light" : "dark"); } catch (e) {}
        drawBar(); refit();
      };
      bar.querySelectorAll("[data-s]").forEach((b) => b.onclick = () => set(b.dataset.s));
    }
    function set(id) {
      cur = id;
      fitEl.innerHTML = o.render(id);
      history.replaceState(null, "", `?state=${id}`);
      drawBar(); refit();
      if (o.after) o.after(id, set);
    }
    fitEl.addEventListener("click", (e) => {
      const go = e.target.closest("[data-go]");
      if (go) { e.preventDefault(); set(go.dataset.go); return; }
      const t = e.target.closest("[data-toast]");
      if (t) { e.preventDefault(); toast(t.closest(".screen"), t.dataset.toast); }
      const a = e.target.closest('a[href="#"]');
      if (a) e.preventDefault();
    });
    if (states.length) set(cur); else { fitEl.innerHTML = o.render(); drawBar(); refit(); if (o.after) o.after(); }
    return { set };
  }

  function toast(screen, text, icon = "circle-check") {
    if (!screen) return;
    const t = document.createElement("div");
    t.className = "toast"; t.style.whiteSpace = "normal"; t.style.width = "max-content"; t.style.maxWidth = "340px";
    t.innerHTML = I(icon) + `<span>${text}</span>`;
    screen.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  window.Ph = { I, LOGO, HOSTS, CHATS, CHAT_LINK, statusMark, chatRow, chatGroups, needCards, statusBar, phone, nav, back, chips, tool, sessionCard, partOne, partTwo, stream, composer, chatNav, faceHud, qr, page, toast, refit, PAGES, termLines, rdpPic, STREAM };
})();
