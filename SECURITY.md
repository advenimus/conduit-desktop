# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Conduit, please report it privately
so we can fix it before it's exploited.

### Preferred channel

Email: **support@conduitdesktop.com**

Please include:
- A description of the issue
- Steps to reproduce (or a proof of concept)
- The version of Conduit you tested against
- Your suggested severity (low / medium / high / critical)

We aim to acknowledge reports within **48 hours** and provide a fix or timeline
within **7 days** for high-severity issues.

### What qualifies

Examples of issues we want to hear about:

- Vault decryption without the master password
- Credential leakage through logs, crash reports, or side channels
- Remote code execution via a malicious connection target
- MCP tool abuse that bypasses the approval flow
- IPC socket accessible to unintended local processes
- Supply-chain issues in our dependencies that affect users

### What doesn't qualify

- Issues in packages we depend on that have no Conduit-specific exploit path
  (report those upstream)
- Self-XSS requiring the user to paste attacker-controlled code into DevTools
- Weaknesses that require an attacker to already have full root on the user's
  machine (at that point, the vault is already theirs)
- Missing security headers on `conduitdesktop.com` (that's a separate site —
  report to the same address but it's out of scope for this repo)

### Responsible disclosure

We ask that you:

- Give us reasonable time to issue a fix before disclosing publicly
- Don't test on accounts or systems you don't own
- Don't exfiltrate user data during testing

Once a fix ships, we'll credit you in the release notes unless you prefer to
remain anonymous.

## Supported versions

Only the latest released version of Conduit receives security updates. We
recommend enabling auto-update to stay current.

## How Conduit protects your data

- **Personal vaults** use a key derived from the master password with
  PBKDF2-HMAC-SHA256. Conduit encrypts passwords, private keys and one-time
  password seeds with AES-256-GCM before writing them to SQLite. Anyone
  who can read the file can see metadata such as hostnames and usernames,
  as well as ordinary notes. Use secret chips for sensitive values.
- **Backups** encrypt the whole vault before saving a local backup or
  uploading an optional cloud backup (Pro and Team). Sharing the working
  vault file through a [sync folder](docs/MULTI_DEVICE_SYNC.md) retains
  the field-level protection described above.
- **Vault access** for entries and sessions is limited to the vaults selected
  for a chat. Personal preferences can also load from your unlocked memory
  home. Select **Don’t use memory** in a new chat to skip saved memories.
  Trusted vaults stay open when the window closes to the tray or automatic
  locking takes effect. Choose **File > Lock all vaults** to lock them too.
- **External agents** are off by default. The MCP helper and desktop app
  authenticate each other over a local socket or Windows named pipe with
  a key stored in a file restricted to your user. Enabling external agents
  lets any program running as your user request tools. Review the approval
  mode before enabling this option.
- **Approvals** apply to Conduit's tools. Native chats have individual modes.
  Terminal chats and external agents share a mode. Even in Full auto, the
  agent needs approval to reveal a secret, delete a stored credential or
  change a schedule. Review requests under **Needs you** and past actions in
  **Tools > Agent activity**.
- **AI providers** receive prompts and tool results through your installation
  of Claude Code or Codex. These can include session output and screenshots.
  Deleting a chat in Conduit leaves the provider program's own history intact.
- **Paired devices** use an [encrypted link](docs/PAIRING.md) to read and
  answer chats on the computer. Confirm the same code on both screens
  before pairing. Remove a lost device in **Settings > Phone**.
