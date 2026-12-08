# 060 from the docs: Windows Hello and TPM prompts

Written 2026-12-07 while building 074, on this Mac with no Windows machine (owner decision D13: build and unit test here, check on the owner's Windows VM with a beta at the end). Everything below comes from primary sources read on that date. Nothing here was run on Windows. What only a Windows machine can prove is in the owner checklist at the end.

## Answers to the spike's questions

1. **Can one Windows Hello prompt open several trusted vaults?** Yes, the same way Touch ID does (findings 061). Windows Hello here is a yes/no check of the person (`UserConsentVerifier`), not a key per vault. After one "Verified", Conduit opens each vault's own stored password (`{dataDir}/biometric/<lineage key>.bio.enc`, sealed by Electron `safeStorage`, which is DPAPI on Windows). So one prompt opens every listed vault that has an entry; the rest ask for their password. Unit tested on this Mac with the OS side faked; not yet seen on Windows.
2. **What do TPM prompts look like, and when do they appear?** With this design Conduit makes no TPM call and shows no TPM prompt of its own. The only prompt is the Windows Security "Windows Hello" dialog (face, fingerprint or PIN). Windows Hello itself uses the TPM to check the PIN or biometric and to rate-limit guesses; when its limit is reached Windows answers `RetriesExhausted`, which Conduit shows as "Too many tries. Unlock with your master password." What the dialog looks like on the owner's VM, and whether a VM without a virtual TPM offers Windows Hello at all, is unproven (checklist items 1 and 9).
3. **What does it take to replace the stub?** No native module and no new dependency. Electron 44 has no Windows Hello call, so the Windows build runs the WinRT `UserConsentVerifier` through Windows PowerShell 5.1, which ships with Windows, the way the macOS build runs its Swift `LAContext` helper. Both helpers sit behind one port (`BiometricGate` in `electron/services/vault/biometric-gate.ts`), and everything else (sealing, files, one prompt for several vaults, start unlock rules) is shared.

## What the sources say

- **Electron ships no Windows Hello API.** The typings of the Electron in this repo (44.4.5, `node_modules/electron/electron.d.ts`) have `systemPreferences.canPromptTouchID()` and `promptTouchID()`, both `@platform darwin`, and nothing for Windows Hello or `UserConsentVerifier`. Verified by reading the typings. They do have `BrowserWindow.getNativeWindowHandle()`, which is the `HWND` on Windows.
- **`safeStorage` on Windows is DPAPI.** Electron's safeStorage page: keys "are generated via" DPAPI; data is protected from other users on the same machine, not from other apps running as the same user; the async API "provides the same security model". So, as on macOS (findings 061), Windows Hello is a gate in app logic, a convenience, not protection against programs running as the user. Verified from the docs page; matches `electron/services/secure-store/secure-store.ts`.
- **Desktop apps must name their window.** Microsoft Learn, `UserConsentVerifier` class and `RequestVerificationAsync`: that method "is for Universal Windows Platform (UWP) apps"; a desktop app instead calls `IUserConsentVerifierInterop::RequestVerificationForWindowAsync(HWND appWindow, HSTRING message, REFIID riid, void** asyncOperation)` with its window handle. "Display WinRT UI objects that depend on CoreWindow" says the same. The interop interface needs **Windows build 22000** (Windows 11) or later. Verified from the docs.
- **`CheckAvailabilityAsync`** answers `Available`, `DeviceNotPresent`, `NotConfiguredForUser`, `DisabledByPolicy` or `DeviceBusy`; a verification answers `Verified`, `DeviceNotPresent`, `NotConfiguredForUser`, `DisabledByPolicy`, `DeviceBusy`, `RetriesExhausted` or `Canceled`. Verified from the enum pages.
- **Interface ids.** `IUserConsentVerifierInterop` is `39E050C3-4E74-441A-8DC0-B81104DF949C`, an `IInspectable` interface (read from the Windows metadata bindings in microsoft/windows-rs, `Windows/Win32/System/WinRT/mod.rs`). The `riid` it needs is the id of `IAsyncOperation<UserConsentVerificationResult>`, a generic instance whose id is computed by the WinRT rule (Microsoft Learn, "The Windows Runtime type system", parameterized types: SHA-1 version 5 UUID of the type signature). Conduit computes it in `windows-hello-rules.ts`; the code is checked against three ids from C++/WinRT's own tests (`test/test/generic_types.h`), and gives `fd596ffd-2318-558f-9dbe-d21df43764a5`. The Old New Thing post of 2024-09-25 shows the same call from a Win32 app with `IID_PPV_ARGS` of the async operation.
- **`KeyCredentialManager`** (Microsoft Learn, "Windows Hello") makes a TPM-backed key per app and signs with it after a Windows Hello prompt. It would bind the secret to Windows Hello cryptographically, which is stronger than the macOS design. Not chosen: the owner asked for Windows Hello to work like Touch ID, and that would be a second design with a key and its own failure modes per vault. Worth revisiting for both platforms together.

## How the Windows build asks

- `electron/services/vault/windows-hello.ts` (the OS side, the only part not covered by unit tests) runs `%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand <script>` with `windowsHide`, a 60 s timeout as on macOS, and its inputs in environment variables (mode, window handle, message, interface id), never in the script text.
- The script (`windows-hello-script.ts`) loads the WinRT types (`ContentType = WindowsRuntime`), defines the interop interface with `Add-Type`, gets the activation factory with `WindowsRuntimeMarshal.GetActivationFactory`, calls `RequestVerificationForWindowAsync` with the Conduit window, waits with `AsTask`, and prints one line: `conduit-hello:<result>` or `conduit-hello:failed:<exception type>:<HRESULT>`.
- `windows-hello-rules.ts` (a security part) decides what that means: only exactly one line reading `Verified` is a yes; `Canceled` is a cancel; everything else, including no line, two lines or a failed run, is a no with a plain message. Windows before build 22000 offers no Quick Unlock and never runs the helper. With no Conduit window to own the prompt, nothing is asked ("Open the Conduit window to use Windows Hello.").
- Ruled out: a native module (the brief asks to stop first, and nothing needs one); `RequestVerificationAsync` with no window (documented as UWP only); `-Command -` on stdin (multi-line blocks need extra blank lines there); `-File` (blocked where execution policy is set by Group Policy; `-EncodedCommand` is not subject to execution policy); Credential Locker (`PasswordVault`) instead of `safeStorage` (the app already keeps every local secret in `safeStorage`, D13 says keys go through the OS store).

## Unproven until a Windows machine runs it

- That Windows PowerShell 5.1 loads the WinRT types by that syntax, and that `Add-Type` accepts the `InterfaceIsIInspectable` interface with an `HString` argument (assumed from .NET Framework 4.5+ WinRT interop, not run).
- That the prompt shows in front of Conduit when owned by its window, and whether a PowerShell child (another process) owning a prompt for Conduit's window is accepted.
- How long a check takes: each Settings, Security visit and each unlock dialog start PowerShell once (probably about a second).
- Endpoint protection: `-EncodedCommand` is sometimes flagged by security tools even when harmless. AMSI sees the decoded script. Under Constrained Language Mode (AppLocker or WDAC) `Add-Type` and WinRT types are blocked: Windows Hello would then show as not available and passwords still work.
- That a VM without a TPM offers Windows Hello PIN at all.

## Owner checklist (Windows 11 VM, beta build)

Before: on the VM, set up a Windows Hello PIN (Settings, Accounts, Sign-in options, PIN). Note the Windows build (Win+R, `winver`).

1. Open Conduit, unlock a personal vault with its password. Expect the "Enable Quick Unlock" offer to say "Windows Hello". Click Enable. Expect no prompt yet.
2. Settings, Security. Expect the Quick Unlock switch on, with "Unlock this vault with Windows Hello" and no mention of Touch ID, Apple Watch or keychain.
3. Lock the vault, then unlock it from the vault list. Expect a Windows Security prompt "Unlock your Conduit vault" in front of the Conduit window, by itself. Enter the PIN. Expect the vault to open.
4. Lock again, unlock, and press Cancel on the Windows prompt. Expect the vault to stay locked and the password box to still work.
5. Make two vaults trusted with Quick Unlock on, and a third trusted vault with Quick Unlock off. Quit from the tray menu and start Conduit. Expect "Unlock your trusted vaults" listing the three: two say "Windows Hello", one says "Password", and a button "Unlock with Windows Hello".
6. Click "Unlock with Windows Hello". Expect exactly one Windows prompt; after the PIN, both Windows Hello vaults show "Open" and the third still asks for its password. Type it; expect the prompt to close.
7. Where did each Windows prompt appear: in front of Conduit, or behind it with the taskbar flashing? Tell me which.
8. Enter a wrong PIN until Windows stops asking. Expect "Too many tries. Unlock with your master password."
9. Remove the PIN (Sign-in options), restart Conduit, open Settings, Security. Expect "Windows Hello is not available on this computer." At start unlock the vaults set up earlier still show "Windows Hello"; click "Unlock with Windows Hello" and expect each of them to show a password box with the reason under it. Type the passwords; expect them to open.
10. On a Windows 10 VM, if you have one: expect the same as item 9 with Windows Hello set up.
11. Open Windows Security, Protection history. Expect no block or alert naming Conduit or PowerShell.
12. Note how long Settings, Security takes to show the Quick Unlock switch (about a second is expected).
13. If anything above failed, send the lines with `[windows-hello]` from Conduit's log; the `conduit-hello:failed:<type>:<code>` part tells me what Windows refused.
