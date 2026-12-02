/* PROTOTYPE ONLY. The sample chat "Patch Harbor domain controller", shared by several screens. */
(function () {
  const { I, LOGO } = window.Proto;

  function chatHeader(o = {}) {
    const prov = o.prov || "claude";
    return `<div class="chat-head">
      <div style="display:flex;align-items:center;gap:10px;width:100%">
      <h1>${o.title || "Patch Harbor domain controller"}</h1>
      ${o.status || `<span class="status running">${I("loader-circle", "sm spin")}Running</span>`}
      <span class="spacer"></span><button class="iconbtn" title="More: rename, pin, archive, delete">${I("ellipsis")}</button></div>
      <div style="display:flex;align-items:center;gap:6px;width:100%;flex-wrap:wrap">
      <span class="pill" title="Provider is fixed for this chat. Start a new chat to switch.">${LOGO[prov](13)}${prov === "claude" ? "Claude" : "Codex"}</span>
      <button class="pill" title="Change the model">${I("sparkles", "sm")}<span class="k">Model</span>${prov === "claude" ? "Sonnet" : "Default"}${I("chevron-down", "sm")}</button>
      <button class="pill" title="Approval mode for this chat">${I("shield-check", "sm")}${o.mode || "Ask for changes"}${I("chevron-down", "sm")}</button>
      <button class="pill" title="Vaults this chat can reach. Click to change.">${I("lock-open", "sm")}<span class="k">Can reach</span>${o.reach || `<span class="vchip team">Northwind IT</span><span class="vchip">Personal</span>`}${I("chevron-down", "sm")}</button>
    </div></div>`;
  }

  const termLines = `<span class="g">agent@hd-backup</span>:<span class="b">~</span>$ df -h /srv/backup
Filesystem      Size  Used Avail Use% Mounted on
/dev/sdb1       1.8T  1.4T  412G  77% /srv/backup
<span class="g">agent@hd-backup</span>:<span class="b">~</span>$ ls -t /srv/backup/hd-dc01 | head -3
hd-dc01-2026-12-01.vhdx
hd-dc01-2026-11-30.vhdx
hd-dc01-2026-11-29.vhdx
<span class="g">agent@hd-backup</span>:<span class="b">~</span>$ <span class="caret" style="width:6px;height:11px"></span>`;

  function sessionCard(kind, o = {}) {
    const ssh = kind === "ssh";
    const held = o.held || "agent";
    const name = ssh ? "hd-backup" : "hd-dc01";
    const view = ssh ? `<div class="term">${termLines}</div>`
      : `<div class="rdp"><div class="icons"><i></i><i></i><i></i></div><div class="win"><div class="wt">Updates</div><div class="wb"><div class="row hi"></div><div class="row"></div><div class="row"></div><div class="row" style="width:70%"></div><div class="row hi" style="width:30%"></div></div></div><svg class="cursor" viewBox="0 0 24 24" fill="currentColor" stroke="#000" stroke-width="1.5">${window.ICONS["mouse-pointer-2"]}</svg><div class="taskbar"></div></div>`;
    const who = held === "you" ? `${I("hand", "sm")}You have control`
      : held === "closed" ? `${I("x", "sm")}Closed`
      : `<span class="live-dot"></span>${I("bot", "sm")}Agent is using it`;
    const foot = held === "closed" ? `<span class="note">This session closed when Conduit quit. The agent will open a new one if it needs it.</span>`
      : held === "you" ? `<button class="btn warn" data-handback>${I("bot", "sm")}Hand back</button><a class="btn" href="05-session-tab.html?state=takeover">${I("maximize-2", "sm")}Open in tab</a><span class="note">The agent waits on this session until you hand it back.</span>`
      : `<button class="btn" data-takeover>${I("hand", "sm")}Take over</button><a class="btn" href="05-session-tab.html">${I("maximize-2", "sm")}Open in tab</a><span class="spacer"></span><span class="note" title="Sessions an agent opened close by themselves after the chat sits idle">Closes 30 min after the agent is done</span>`;
    return `<div class="scard" style="--rail:var(--${kind})" data-held="${held}" data-card="${name}">
      <div class="rail"></div><div class="inner">
        <div class="sh"><span style="color:var(--${kind});display:inline-flex">${I(ssh ? "square-terminal" : "monitor")}</span><span class="name">${name}</span><span class="faint">${ssh ? "SSH" : "RDP"} in Northwind IT</span><span class="who">${who}</span></div>
        <div class="view" ${held === "closed" ? 'style="opacity:.35;filter:grayscale(1)"' : ""}>${view}</div>
        <div class="sf">${foot}</div>
      </div></div>`;
  }

  function tool(label, kind, body, open, extra = "") {
    return `<details class="tool" ${open ? "open" : ""}><summary>${I("chevron-right", "sm chev")}${I(kind === "Look" ? "eye" : "wrench", "sm")}<span>${label}</span><span class="kind" title="${kind === "Look" ? "Looking only, no change" : "An action that changes something"}">${kind}</span>${extra}<span class="spacer"></span>${I("check", "sm")}</summary><div class="body">${body}</div></details>`;
  }

  // Part one: the user's ask and the agent's first checks.
  function partOne(o = {}) {
    return `
      <div class="msg-user" data-msg="1">
        <span class="msg-acts"><button class="iconbtn" title="Rewind to here" data-rewind>${I("rotate-ccw")}</button><button class="iconbtn" title="Copy text">${I("file-text")}</button></span>
        Install this month's Windows updates on hd-dc01. Check that hd-backup has room for a fresh backup first.
      </div>
      <div class="msg-agent"><p>I'll check the backup server's free space first, then open the domain controller.</p></div>
      <div class="toolgroup">
        ${tool("Opened a session to hd-backup", "Look", `<span class="lbl">Northwind IT, hd-backup (SSH), as the saved credential "Harbor backup".</span>Connected in 0.8 s`, false)}
        ${tool("Ran <code>df -h /srv/backup</code> on hd-backup", "Act", `<span class="lbl">Allowed: "This asset in this chat", given 10:02.</span>Filesystem      Size  Used Avail Use% Mounted on
/dev/sdb1       1.8T  1.4T  412G  77% /srv/backup`, o.expanded)}
        ${tool("Ran <code>ls -t /srv/backup/hd-dc01 | head -3</code> on hd-backup", "Act", `hd-dc01-2026-12-01.vhdx
hd-dc01-2026-11-30.vhdx
hd-dc01-2026-11-29.vhdx`, false)}
      </div>
      ${sessionCard("ssh", { held: o.sshHeld })}
      <div class="msg-agent"><p>hd-backup has 412 GB free and last night's backup of hd-dc01 is there. That is plenty. Opening hd-dc01 now.</p></div>`;
  }

  // Part two: after the second session opens.
  function partTwo(o = {}) {
    return `
      <div class="toolgroup">
        ${tool("Opened a session to hd-dc01", "Look", `<span class="lbl">Northwind IT, hd-dc01 (RDP), as "Harbor domain admin". The password was typed by Conduit; the agent did not see it.</span>Connected, 1600 x 900`, false)}
        ${tool("Took a screenshot of hd-dc01", "Look", `<span class="lbl">Screenshot kept with the chat for 30 days.</span>[image 1600 x 900]`, false)}
        ${tool("Clicked Check for updates on hd-dc01", "Act", `click at 812, 404`, false)}
      </div>
      ${sessionCard("rdp", { held: o.rdpHeld })}
      <div class="msg-agent" data-stream>${o.streamDone ? STREAM_TEXT : ""}</div>`;
  }

  const STREAM_TEXT = `<p>Three updates are waiting on hd-dc01. One of them needs a restart.</p><p>I'll install all three now. Before restarting, I'll ask you, because a restart of the domain controller logs everyone out for a few minutes.</p>`;

  function stream(el, done) {
    const plain = "Three updates are waiting on hd-dc01. One of them needs a restart.||I'll install all three now. Before restarting, I'll ask you, because a restart of the domain controller logs everyone out for a few minutes.";
    let i = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function tick() {
      i = reduce ? plain.length : Math.min(plain.length, i + 3);
      const txt = plain.slice(0, i).split("||").map((p) => `<p>${p}${""}</p>`).join("");
      el.innerHTML = txt.replace(/<\/p>$/, i < plain.length ? `<span class="caret"></span></p>` : "</p>");
      if (i < plain.length) setTimeout(tick, 35); else if (done) done();
    }
    tick();
  }

  function composer(text = "", placeholder = "Message the agent. Type @ to point at an asset.") {
    return `<div class="composer-wrap"><div class="composer">
      <textarea rows="2" placeholder="${placeholder}" aria-label="Message">${text}</textarea>
      <div class="cbar"><button class="iconbtn" title="Point at an asset">${I("server", "sm")}</button><button class="iconbtn" title="Attach a file">${I("plus", "sm")}</button>
      <span class="faint" style="font-size:11px">Enter to send. The agent keeps working while you type.</span><span class="spacer"></span>
      <button class="iconbtn" title="Stop the agent">${I("square", "sm")}</button><button class="send" title="Send">${I("arrow-up")}</button></div>
    </div></div>`;
  }

  // Wire take over / hand back buttons inside a root.
  function wireCards(root) {
    root.addEventListener("click", (e) => {
      if (e.target.closest("[data-rewind]")) { location.href = "04-rewind.html"; return; }
      const t = e.target.closest("[data-takeover],[data-handback]");
      if (!t) return;
      const card = t.closest(".scard");
      const kind = card.dataset.card === "hd-backup" ? "ssh" : "rdp";
      const held = t.hasAttribute("data-takeover") ? "you" : "agent";
      const tmp = document.createElement("div");
      tmp.innerHTML = sessionCard(kind, { held });
      card.replaceWith(tmp.firstElementChild);
      window.Proto.toast(held === "you" ? `You have control of ${card.dataset.card}. The agent waits on it.` : `Handed ${card.dataset.card} back to the agent.`);
    });
  }

  window.Chat = { chatHeader, sessionCard, partOne, partTwo, stream, composer, wireCards, tool, STREAM_TEXT };
})();
