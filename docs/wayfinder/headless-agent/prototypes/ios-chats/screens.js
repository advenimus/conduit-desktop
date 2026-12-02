/* PROTOTYPE ONLY. Bigger screen pieces shared by several ticket 17 pages: the existing vault picker and
   workspace home (drawn from VaultSourceView, WorkspaceTabBar and HomeDashboardView), and the Chats host list. */
(function () {
  const { I, LOGO, HOSTS, nav } = window.Ph;

  const hostIcon = (h) => h.os === "macOS" ? "laptop" : "monitor";
  const hostDot = (h) => h.state === "online" ? "var(--green)" : h.state === "unlock" ? "var(--orange)" : "var(--gray)";

  // The Chats home when the phone is paired with several hosts.
  function hostsList(o = {}) {
    const rows = HOSTS.map((h) => {
      const href = h.state === "online" ? "05-chat-list.html" : `11-host-states.html?state=${h.state}`;
      const sub = h.state === "online" ? h.sub : h.state === "unlock" ? `<span style="color:var(--orange)">Needs unlock</span> since 8:12 am` : `Offline. Last seen yesterday at 11:40 pm`;
      return `<a class="cell" href="${href}" style="--inset:60px">
        <span style="position:relative;display:inline-flex"><span class="tile" style="background:var(--fill2);color:var(--label);width:34px;height:34px;border-radius:9px;font-size:19px">${I(hostIcon(h))}</span>
          <span class="dot" style="position:absolute;right:-2px;bottom:-2px;width:11px;height:11px;background:${hostDot(h)};box-shadow:0 0 0 2px var(--cell)"></span></span>
        <span class="main"><div class="tt" style="font-weight:600">${h.name}</div><div class="st">${sub}</div></span>
        ${h.state === "online" ? `<span class="badge">2</span>` : ""}<span class="chev">${I("chevron-right")}</span></a>`;
    }).join("");
    const needs = window.Ph.CHATS.filter((c) => c.state === "needs").map((c) => `<a class="cell" href="05-chat-list.html?state=needs" style="--inset:52px">
        <span class="lead-ico" style="font-size:18px;color:${c.always ? "var(--red)" : "var(--orange)"}">${I("hand")}</span>
        <span class="main"><div class="tt">${c.need}</div><div class="st">Studio Mac, ${c.t}</div></span><span class="chev">${I("chevron-right")}</span></a>`).join("");
    return `<div class="scroll">
      ${o.title === false ? "" : `<div class="largetitle">Chats</div>`}
      <div class="sec"><div class="sec-h">${I("hand")}Needs you</div><div class="group">${needs}</div></div>
      <div class="sec"><div class="sec-h">Hosts</div><div class="group">${rows}</div>
        <div class="sec-f">Chats run on the host. This phone shows them live and answers for you. Nothing is kept on the phone.</div></div>
      <div class="sec"><div class="group"><a class="cell accent" href="03-pairing.html?state=scan">${I("qr-code")}Pair another host</a></div></div>
    </div>`;
  }

  function vaultSection() {
    return `<div class="sec"><div class="sec-h">Device Vaults</div><div class="group">
        <a class="cell" href="#" data-toast="Opens the Personal vault on this phone. Not part of this prototype." style="--inset:56px"><span class="lead-ico" style="color:var(--accent)">${I("lock")}</span><span class="main"><div class="tt">Personal</div><div class="st" style="font-size:13px">Yesterday</div></span><span class="chev">${I("chevron-right")}</span></a>
        <a class="cell accent" href="#" style="--inset:56px"><span class="lead-ico">${I("folder")}</span>Open Other Vault</a>
        <a class="cell accent" href="#" style="--inset:56px"><span class="lead-ico">${I("plus")}</span>Create New Vault</a></div></div>
      <div class="sec"><div class="sec-h">Team Vaults</div><div class="group">
        <a class="cell" href="#" data-toast="Opens the Northwind IT team vault. Not part of this prototype." style="--inset:56px"><span class="lead-ico" style="color:var(--purple)">${I("users")}</span><span class="main"><div class="tt">Northwind IT</div><div class="st" style="font-size:13px">Editor</div></span><span class="chev">${I("chevron-right")}</span></a></div></div>`;
  }

  // The existing vault picker. chatsRow: add the Chats entry at the top (option B).
  function vaultPicker(o = {}) {
    const chatsRow = o.chatsRow ? `<div class="sec"><div class="group">
        <a class="cell" href="${o.chatsHref || "02-face-id.html"}" style="--inset:58px;padding:12px 16px">
          <span class="tile" style="background:var(--accent);width:32px;height:32px;font-size:18px">${I("messages")}</span>
          <span class="main"><div class="tt" style="font-weight:600">Chats</div><div class="st">3 hosts. Works with no vault open.</div></span>
          <span class="badge">2</span><span class="chev">${I("chevron-right")}</span></a></div></div>` : "";
    return `${nav({ left: `<button class="nbtn" aria-label="Settings">${I("settings")}</button>`, title: o.navTitle || "", right: `<button class="nbtn" aria-label="Refresh">${I("rotate-ccw")}</button>` })}
      <div class="scroll">${o.navTitle ? "" : `<div class="largetitle">Vault</div>`}${chatsRow}${vaultSection()}</div>`;
  }

  // The workspace after a vault opens: tab strip, home dashboard. o.chatsButton adds option B's Chats button.
  function workspace(o = {}) {
    const chatsBtn = o.chatsButton ? `<a class="wico" href="02-face-id.html?state=locked" aria-label="Chats, 2 need you" style="color:var(--accent)">${I("messages")}<span class="badge sm">2</span></a>` : "";
    return `<div class="wtabs"><button class="wico" aria-label="Toggle Sidebar">${I("panel-left")}</button>${chatsBtn}
        <span class="wtab" data-on>${I("house")}Home</span><span class="wtab">${`<span style="color:var(--ssh);display:inline-flex">${I("square-terminal")}</span>`}nas-01</span><span class="spacer"></span><button class="wico" aria-label="Quick Connect">${I("plus")}</button></div>
      <div class="scroll"><div class="dash">
        <div><div style="font:700 22px/28px var(--font)">Welcome back</div><div class="footnote" style="font-size:15px">Personal: 4 entries, 1 credential, 1 folder</div></div>
        <button class="btn fill" style="width:auto;align-self:flex-start;height:44px">${I("bolt")}Quick Connect</button>
        <div class="dcard"><h4>${I("star")}Favorites</h4>
          <div class="erow"><span style="color:var(--ssh)">${I("square-terminal")}</span>nas-01<span class="spacer"></span><span class="live-dot"></span></div>
          <div class="erow"><span style="color:var(--ssh)">${I("square-terminal")}</span>pihole</div>
          <div class="erow"><span style="color:var(--web)">${I("globe")}</span>Router admin</div></div>
        <div class="dcard"><h4>${I("key-round")}Credentials</h4>
          <div class="erow"><span style="color:var(--cred)">${I("key-round")}</span>NAS admin</div></div>
      </div></div>`;
  }

  function runRow(when, what, late) {
    return `<a class="cell" href="06-chat.html" style="--inset:44px;padding:8px 14px"><span class="lead-ico" style="font-size:16px;width:20px;color:var(--green)">${I("check")}</span>
      <span class="main"><div class="tt" style="font-size:15px">${when}</div><div class="st" style="font-size:13px;line-height:17px">${what}${late ? `, ran late: the host was asleep` : ""}</div></span><span class="chev">${I("chevron-right")}</span></a>`;
  }
  function scheduled(o = {}) {
    const paused2 = !o.resumed;
    return `<div class="sec"><div class="group">
        <div class="cell" style="align-items:flex-start;--inset:16px"><span class="tile" style="background:var(--indigo)">${I("calendar")}</span>
          <span class="main"><div class="row"><b style="flex:1">Weekly backup check</b><span class="status running" style="font-weight:500">On</span></div>
            <div class="st">Every Wednesday at 7:00 am. Next run Dec 9.</div>
            <div class="st" style="font-size:13px;display:flex;gap:6px;align-items:center;margin-top:2px">${LOGO.claude(12)}Claude, Full auto, <span class="vchip team">Northwind IT</span></div>
            <div class="row" style="margin-top:10px"><button class="btn tint sm" data-go="runnow">${I("play")}Run now</button><button class="btn gray sm" data-toast="Paused. No runs until you resume it. (Mockup: the row does not change.)">${I("pause")}Pause</button></div></span></div>
        ${runRow("Today at 7:00 am", "All 4 backups OK")}${runRow("Nov 25 at 7:00 am", "All 4 backups OK")}${runRow("Nov 18 at 7:41 am", "All 4 backups OK", true)}
      </div></div>
      <div class="sec"><div class="group">
        <div class="cell" style="align-items:flex-start"><span class="tile" style="background:var(--indigo)">${I("calendar")}</span>
          <span class="main"><div class="row"><b style="flex:1">Monthly patch report</b>${paused2 ? `<span class="status paused">${I("circle-pause")}Paused</span>` : `<span class="status running" style="font-weight:500">On</span>`}</div>
            <div class="st">${paused2 ? "1st of each month at 8:00 am. Paused by you on Nov 28." : "1st of each month at 8:00 am. Next run Jan 1."}</div>
            <div class="st" style="font-size:13px;display:flex;gap:6px;align-items:center;margin-top:2px">${LOGO.codex(12)}Codex, Ask for changes, <span class="vchip team">Northwind IT</span></div>
            <div class="row" style="margin-top:10px">${paused2 ? `<button class="btn tint sm" data-go="resumed">${I("play")}Resume</button>` : `<button class="btn gray sm" data-go="sched">${I("pause")}Pause</button>`}<button class="btn gray sm" data-go="runnow2">${I("play")}Run now</button></div></span></div>
        <div class="cell" style="padding:8px 14px;--inset:44px"><span class="lead-ico" style="font-size:16px;width:20px;color:var(--label2)">${I("circle-pause")}</span><span class="main"><div class="tt" style="font-size:15px">Dec 1 at 8:00 am</div><div class="st" style="font-size:13px;line-height:17px">Skipped, the schedule was paused</div></span></div>
        ${runRow("Nov 1 at 8:00 am", "Report saved to Patch steps")}
      </div><div class="sec-f">See, pause, resume or run a scheduled chat here. Create or change one on the host. A run that needs you shows in Needs you.</div></div>`;
  }

  // A host's chat list. view: "all" | "needs" | "sched". o.oneHost: Chats opened straight to the only host.
  function chatList(view, o = {}) {
    const left = o.oneHost ? `<a class="nbtn bold" href="01-placement.html?state=nov">Done</a>` : window.Ph.back("Chats", "04-hosts.html");
    const body = view === "needs"
      ? `<div style="padding:0 16px 16px;display:flex;flex-direction:column;gap:10px" data-needs>${window.Ph.needCards(o.now)}<div class="footnote" style="padding:4px">Normal questions can be answered here with one tap. Always-ask ones open the chat and need Face ID.</div></div>`
      : view === "sched" ? scheduled(o)
      : window.Ph.chatGroups(o.now) + `<div class="sec"><div class="group"><a class="cell" href="#" data-toast="Archived chats, 14. Not mocked."><span class="lead-ico" style="font-size:18px;color:var(--label2)">${I("archive")}</span><span class="main">Archived</span><span class="val">14</span><span class="chev">${I("chevron-right")}</span></a></div></div>`;
    return `${nav({ left, title: "Studio Mac", sub: `<span style="color:var(--green)">Online</span>`, right: `<a class="nbtn" href="09-new-chat.html" aria-label="New chat">${I("square-pen")}</a>` })}
      <div style="padding:4px 16px 12px"><div class="seg"><button aria-pressed="${view === "all"}" data-go="all">All chats</button><button aria-pressed="${view === "needs"}" data-go="needs">Needs you <span class="badge sm">2</span></button><button aria-pressed="${view === "sched" || view === "resumed"}" data-go="sched">Scheduled</button></div></div>
      <div class="scroll">${body}</div>`;
  }

  window.Screens = { hostsList, vaultPicker, workspace, hostIcon, hostDot, chatList, scheduled };
})();
