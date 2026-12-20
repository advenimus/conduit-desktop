// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  VERIFICATION_OPERATION_IID,
  availabilityAnswer,
  helloWindowsBuild,
  powerShellCommand,
  verificationAnswer,
  windowHandleArg,
  winrtParameterizedIid,
} from '../windows-hello-rules.js';
import { HELLO_ENV, WINDOWS_HELLO_SCRIPT } from '../windows-hello-script.js';

const DID_NOT_WORK = "error:Windows Hello didn't work. Unlock with your master password.";

const IREFERENCE = '{61c17706-2d65-11e0-9ae8-d48564015472}';
const IASYNC_OPERATION = '{9fc2b0bb-e446-44e2-aa61-9cab8f636af2}';
const IITERABLE = '{faa585ea-6214-4217-afda-7f46de5869b3}';
const ISTRINGABLE = '{96369f54-8eb6-48f0-abce-c1b211e627c3}';

describe('the interface id Windows Hello answers through', () => {
  // Expected ids are the C++/WinRT projection's own test vectors.
  it('matches the Windows Runtime ids of known generic interfaces', () => {
    expect(winrtParameterizedIid(`pinterface(${IREFERENCE};i4)`)).toBe('548cefbd-bc8a-5fa0-8df2-957440fc8bf4');
    expect(winrtParameterizedIid(`pinterface(${IREFERENCE};enum(Windows.Foundation.PropertyType;i4))`)).toBe('ecebde54-fac0-5aeb-9ba9-9e1fe17e31d5');
    expect(winrtParameterizedIid(`pinterface(${IASYNC_OPERATION};pinterface(${IITERABLE};${ISTRINGABLE}))`)).toBe('2bd35ee6-72d9-5c5d-9827-05ebb81487ab');
  });

  it('is the id of the operation that carries the verification result', () => {
    expect(VERIFICATION_OPERATION_IID).toBe('fd596ffd-2318-558f-9dbe-d21df43764a5');
  });
});

describe('what the Windows Hello answer means', () => {
  it('only Verified confirms the person', () => {
    expect(verificationAnswer('conduit-hello:Verified\r\n')).toBe('success');
    expect(verificationAnswer('conduit-hello:VerifiedX\n')).toBe(DID_NOT_WORK);
    expect(verificationAnswer('Verified\n')).toBe(DID_NOT_WORK);
    expect(verificationAnswer('')).toBe(DID_NOT_WORK);
    expect(verificationAnswer('conduit-hello:Verified \n')).toBe(DID_NOT_WORK);
  });

  it('a person who closes the prompt cancelled it', () => {
    expect(verificationAnswer('conduit-hello:Canceled\n')).toBe('cancelled');
  });

  it('other lines Windows prints around the answer do not change it', () => {
    expect(verificationAnswer('#< CLIXML\nnoise\nconduit-hello:Verified\n')).toBe('success');
  });

  it('two answers are not trusted', () => {
    expect(verificationAnswer('conduit-hello:Canceled\nconduit-hello:Verified\n')).toBe(DID_NOT_WORK);
  });

  it('says plainly why Windows Hello could not confirm the person', () => {
    expect(verificationAnswer('conduit-hello:DeviceNotPresent')).toBe("error:Windows Hello isn't set up on this computer.");
    expect(verificationAnswer('conduit-hello:NotConfiguredForUser')).toBe('error:Set up Windows Hello in Windows Settings first.');
    expect(verificationAnswer('conduit-hello:DisabledByPolicy')).toBe('error:Windows Hello is turned off on this computer by your organization.');
    expect(verificationAnswer('conduit-hello:DeviceBusy')).toBe('error:Windows Hello is busy. Try again.');
    expect(verificationAnswer('conduit-hello:RetriesExhausted')).toBe('error:Too many tries. Unlock with your master password.');
    expect(verificationAnswer('conduit-hello:failed:COMException')).toBe(DID_NOT_WORK);
    expect(verificationAnswer('conduit-hello:constructor')).toBe(DID_NOT_WORK);
  });

  it('Windows Hello is offered only when Windows says it is available', () => {
    expect(availabilityAnswer('conduit-hello:Available\n')).toBe(true);
    expect(availabilityAnswer('conduit-hello:NotConfiguredForUser\n')).toBe(false);
    expect(availabilityAnswer('conduit-hello:failed:TypeLoadException\n')).toBe(false);
    expect(availabilityAnswer('Available\n')).toBe(false);
    expect(availabilityAnswer('conduit-hello:Available\nconduit-hello:Available\n')).toBe(false);
  });
});

describe('where Windows Hello can show over the Conduit window', () => {
  it('needs Windows 11 (build 22000) or later', () => {
    expect(helloWindowsBuild('10.0.22000')).toBe(true);
    expect(helloWindowsBuild('10.0.26100')).toBe(true);
    expect(helloWindowsBuild('10.0.21999')).toBe(false);
    expect(helloWindowsBuild('10.0.19045')).toBe(false);
    expect(helloWindowsBuild('11.0.0')).toBe(false);
    expect(helloWindowsBuild('')).toBe(false);
    expect(helloWindowsBuild('10.0.x')).toBe(false);
    expect(helloWindowsBuild('110.0.22631')).toBe(false);
    expect(helloWindowsBuild('10.0.22631.1')).toBe(false);
  });

  it('passes the window handle as a whole number', () => {
    const wide = Buffer.alloc(8);
    wide.writeBigUInt64LE(0x1_0002_0abcn);
    expect(windowHandleArg(wide)).toBe('4295101116');
    const narrow = Buffer.alloc(4);
    narrow.writeUInt32LE(0x20abc);
    expect(windowHandleArg(narrow)).toBe('133820');
  });

  it('has no window to show over without a real handle', () => {
    expect(windowHandleArg(null)).toBeNull();
    expect(windowHandleArg(Buffer.alloc(8))).toBeNull();
    expect(windowHandleArg(Buffer.alloc(4))).toBeNull();
    expect(windowHandleArg(Buffer.alloc(2, 1))).toBeNull();
  });
});

describe('the Windows Hello helper script', () => {
  it('asks through the window-owned interop interface Windows documents for desktop apps', () => {
    expect(WINDOWS_HELLO_SCRIPT).toContain('Guid("39E050C3-4E74-441A-8DC0-B81104DF949C")');
    expect(WINDOWS_HELLO_SCRIPT).toContain('RequestVerificationForWindowAsync');
    expect(WINDOWS_HELLO_SCRIPT).not.toContain('RequestVerificationAsync(');
  });

  it('reads every input from its environment', () => {
    for (const name of Object.values(HELLO_ENV)) expect(WINDOWS_HELLO_SCRIPT).toContain(`$env:${name}`);
  });
});

describe('how the Windows Hello helper runs', () => {
  it('runs the system PowerShell with no profile and the script encoded as Windows expects', () => {
    const { file, args } = powerShellCommand('C:\\Windows', "Write-Output 'conduit-hello:Available'");
    expect(file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(args.slice(0, -1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
    expect(Buffer.from(args[args.length - 1], 'base64').toString('utf16le')).toBe("Write-Output 'conduit-hello:Available'");
  });

  it('uses the Windows folder only when it is a whole drive path', () => {
    expect(powerShellCommand('D:\\Win', 's').file).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand('D:\\Win\\', 's').file).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand('D:\\Win\\\\', 's').file).toBe('D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand('\\\\?\\D:\\Win', 's').file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand(undefined, 's').file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand('Windows', 's').file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(powerShellCommand('\\\\server\\share', 's').file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  });
});
