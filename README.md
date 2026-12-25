# <img src="readme/conduit-icon.png" alt="" width="36"> Conduit

**Manage SSH, RDP, VNC and web sessions in one window. Work on your own or ask Claude Code or Codex to help.**

[Download desktop](https://github.com/advenimus/conduit-desktop/releases/latest) · [iPhone and iPad](https://apps.apple.com/app/id6760924705) · [What's new in 1.0](docs/releases/v1.0.0.md) · [User guide](https://www.conduitdesktop.com/docs) · [Apache 2.0](LICENSE)

![Conduit shows a disk usage check on web-01. The chat asks for permission to clear old logs beside the live SSH terminal.](readme/desktop-chat.png)

*In this demo, the disk on web-01 is 96% full. The agent found 18 GB of old logs. You can review the proposed command, deny it or take over the terminal.*

## Installation

| Platform | Download | Requirements |
| --- | --- | --- |
| macOS | [Disk image (.dmg)](https://www.conduitdesktop.com/download) | Apple Silicon, macOS 13.5 or later |
| Windows | [Installer (.exe)](https://www.conduitdesktop.com/download) | Windows 10 or 11, x64 |
| Linux | [AppImage or .deb](https://www.conduitdesktop.com/download) | x64. A working keyring is needed to save chats between launches and pair a phone. |
| iPhone and iPad | [App Store](https://apps.apple.com/app/id6760924705) | Conduit 1.3 or later for remote chats |

**Windows users** may see an unknown publisher warning. The 1.0.0 Windows installer is unsigned. Download it from the [official release](https://github.com/advenimus/conduit-desktop/releases/latest).

**Upgrading?** Back up each personal vault in **Settings > Vaults > Backup**. Check **Settings > General > Updates** to choose whether to get [beta updates](docs/BETA_CHANNEL.md).

## Try your first connection

1. Create or open a vault. You can use local mode without a Conduit account.
2. Choose **File > New entry** and add a server or web page. Open the saved entry to connect.
3. Verify an unfamiliar SSH fingerprint or RDP certificate with the server owner before you trust it.

Use tabs and split panes to work across servers. A connection manager, terminal, browser and credential vault are all available without an AI subscription.

| Session | What you can do |
| --- | --- |
| [SSH](https://www.conduitdesktop.com/docs/connections/ssh) | Sign in with a password or key, resize the terminal and reconnect. |
| [Remote Desktop](https://www.conduitdesktop.com/docs/connections/rdp) | Share the clipboard, redirect folders and reuse an [RD Gateway](docs/RDP_GATEWAY.md). The server needs TLS or Negotiate. |
| [VNC](https://www.conduitdesktop.com/docs/connections/vnc) | Control a remote screen with your keyboard and mouse. |
| [Web](https://www.conduitdesktop.com/docs/connections/web) | Open an admin portal in its own tabs and fill a saved login. |

You can also open a local terminal, save a command as an entry or [import connections](https://www.conduitdesktop.com/docs/import) from Devolutions Remote Desktop Manager or a Conduit export.

## Ask an agent to help

Install and sign in to [Claude Code or Codex](https://www.conduitdesktop.com/docs/ai) on your computer. Desktop chats work on every plan. The agent uses your own provider account and usage allowance.

1. Select **New chat**, choose an agent and pick the vaults the chat can use.
2. Select **Ask** and try *“Check disk usage on web-01. Explain what’s taking up space and stop before making changes.”* Use the name of a server in your vault.
3. Review the request in the chat or under **Needs you**. Choose **Allow once** or **Deny**. For some requests, **This asset** allows that class of action on the same asset for the rest of the chat.
4. Watch the session next to the chat. Select **Take over** to work in it yourself, then **Hand back** to let the agent continue.

| Approval mode | What happens |
| --- | --- |
| **Ask** | Review each tool call unless you already allowed it for this asset. |
| **Ask for changes** | The agent can inspect sessions, open saved connections and record knowledge or memories. Running a terminal command asks first unless already allowed. |
| **Full auto** | The agent can run commands and make changes on its own. Locked until you allow it in **Settings > Chats and agents**. Use this only where you accept that risk. |

Even in **Full auto**, Conduit asks before an agent runs a risky command such as `rm`, reveals a secret, deletes a saved credential or changes a schedule. Check **Tools > Agent activity** to see what was requested and how it was handled.

- **[Saved chats](https://www.conduitdesktop.com/docs/ai/chats)** let you search, pin or rewind a conversation. Rewinding changes the conversation. Actions already taken on a server stay in effect.
- **[Memory](https://www.conduitdesktop.com/docs/ai/memory)** keeps reusable notes in a vault. Review them in **Settings > Memory** or undo a change in the chat. Personal preferences can load from your unlocked memory home even if it’s outside the selected vaults. Choose **Don’t use memory** to skip them.
- **[Scheduled chats](https://www.conduitdesktop.com/docs/ai/schedules)** can run recurring checks on Pro and Team. Leave Conduit running with the selected vaults open. If the computer sleeps through several checks, Conduit catches up once.

When secure storage is available, Conduit encrypts its saved chats on this computer. Terminal chats use the agent’s own interface and history. Claude Code and Codex send prompts and tool results to their providers and can keep separate histories. Deleting a chat in Conduit clears only Conduit's copy.

## Continue on iPhone or iPad

On Pro and Team, [pair a device](https://www.conduitdesktop.com/docs/mobile#pair) to start a chat, check a reply or answer an approval while away from your desk.

1. Sign in to the same Conduit account on both devices.
2. On the computer, open **Settings > Phone > Pair your phone**. Scan the pairing QR code in the mobile app.
3. Confirm the six digits match on both screens. If they differ, cancel pairing.

Keep the computer awake, online and running Conduit. The agent runs there. The paired device can notify you when the agent needs an answer and show a preview of the session. To control a session directly, use **Take over** on the computer. Remove a pairing in **Settings > Phone**.

<p align="center">
  <img src="readme/iphone-approval.png" width="24%" alt="iPhone shows the proposed log cleanup with Allow Once, This Asset and Deny options">
  <img src="readme/ipad-chat.png" width="70%" alt="iPad shows the chat list next to the completed check. Disk usage is down to 64% in the demo.">
</p>

## Keep vaults separate

Open and search several vaults at once. Lock one from its menu, or use **File > Lock all vaults**. Closing the window to the tray locks untrusted vaults. Enable **Lock vaults when idle** in **Settings > Vaults > All vaults** to lock them after inactivity or when the screen locks.

- **[Credentials](https://www.conduitdesktop.com/docs/vault)** include passwords, SSH keys and one-time codes. Conduit encrypts secret fields. Hostnames, usernames and ordinary notes are readable in a local vault file. Use secret chips for sensitive values in [knowledge articles](https://www.conduitdesktop.com/docs/knowledge-base) and notes.
- **[Trusted vaults](https://www.conduitdesktop.com/docs/vault/trusted)** stay open for agents when the window closes to the tray or automatic locking takes effect. Trust only the vaults you need for unattended work. You can still lock them manually.
- **[Personal vault sync](https://www.conduitdesktop.com/docs/vault/sync)** uses a shared file such as one in iCloud Drive, OneDrive or Dropbox. On Free, a personal vault can be open on one device at a time. Pro and Team add simultaneous access and optional encrypted cloud backups.
- **[Team vaults](https://www.conduitdesktop.com/docs/tiers#team-vaults)** still open and sync. Creating shared vaults, changing vault membership or roles and rotating keys are paused during the service upgrade.

## MCP quick start

Conduit includes a [Model Context Protocol server](https://www.conduitdesktop.com/docs/mcp/setup). Chats inside Conduit are already connected. To let a program in a separate terminal use Conduit's tools, follow these steps.

1. Open **Settings > Chats and agents**. Review the external agent **Approval mode** and turn on **Allow external agents**. It's off by default. When enabled, any program running as your computer user can request tools.
2. Under **MCP setup**, choose **Show setup commands**. Copy the command for your agent, select **Done**, then **Save** in Settings.
3. Run the copied command in your project folder using PowerShell on Windows or a terminal on macOS or Linux. Claude Code writes to the project's `.mcp.json`. Review local paths before sharing that file. Codex registers the server for your user account. The bundled helper runs without a separate Node.js installation.
4. With Conduit running and your vault open, ask the agent to list your saved connections. Check **Needs you** for pending requests.

External agents and terminal chats share one approval mode. Conduit places no daily cap on [MCP tool calls](https://www.conduitdesktop.com/docs/mcp/tools). [Approval rules and rate limits](https://www.conduitdesktop.com/docs/mcp/safety) still apply.

## Documentation and support

- [Getting started](https://www.conduitdesktop.com/docs/getting-started) · [Feature reference](docs/FEATURES.md) · [Plans](https://www.conduitdesktop.com/pricing)
- [Report a bug or request a feature](https://github.com/advenimus/conduit-desktop/issues), or use **Help > Submit feedback**. Report security issues privately using the [security policy](SECURITY.md).
- [Build and contribute](CONTRIBUTING.md). This [Apache 2.0](LICENSE) repository includes the Electron app, FreeRDP helper, MCP server, Appwrite function and pairing relay. Billing and the website live in a separate repository.

Conduit, the Conduit logo and associated branding are trademarks of the Conduit project maintainers.
