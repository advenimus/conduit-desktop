/**
 * The Windows PowerShell 5.1 script that asks Windows Hello. It reads its inputs from environment
 * variables (never from its own text) and prints one line: `conduit-hello:` and the name of the
 * UserConsentVerifierAvailability (check) or UserConsentVerificationResult (auth) Windows gave,
 * or `conduit-hello:failed:<exception type>:<HRESULT>`. Desktop apps must name their window, so
 * auth goes through IUserConsentVerifierInterop.RequestVerificationForWindowAsync with the
 * Conduit window as the owner of the prompt.
 */

export const HELLO_ENV = {
  mode: 'CONDUIT_HELLO_MODE',
  window: 'CONDUIT_HELLO_WINDOW',
  message: 'CONDUIT_HELLO_MESSAGE',
  iid: 'CONDUIT_HELLO_IID',
} as const;

const GENERIC_OPERATION = 'IAsyncOperation`1';

export const WINDOWS_HELLO_SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $verifier = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $resultType = [Windows.Security.Credentials.UI.UserConsentVerificationResult, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $availabilityType = [Windows.Security.Credentials.UI.UserConsentVerifierAvailability, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq '${GENERIC_OPERATION}'
  } | Select-Object -First 1
  function Wait-Operation($operation, [Type] $resultOf) {
    $task = $asTask.MakeGenericMethod($resultOf).Invoke($null, @($operation))
    [void] $task.Wait(-1)
    return $task.Result
  }
  if ($env:${HELLO_ENV.mode} -eq 'check') {
    $answer = Wait-Operation ($verifier::CheckAvailabilityAsync()) $availabilityType
  } elseif ($env:${HELLO_ENV.mode} -eq 'auth') {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;

namespace ConduitHello {
  [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
  public interface IUserConsentVerifierInterop {
    [return: MarshalAs(UnmanagedType.IInspectable)]
    object RequestVerificationForWindowAsync(IntPtr appWindow, [MarshalAs(UnmanagedType.HString)] string message, [In] ref Guid riid);
  }

  public static class Verifier {
    public static object RequestForWindow(Type verifier, IntPtr appWindow, string message, Guid riid) {
      var interop = (IUserConsentVerifierInterop) WindowsRuntimeMarshal.GetActivationFactory(verifier);
      return interop.RequestVerificationForWindowAsync(appWindow, message, ref riid);
    }
  }
}
'@
    $window = [IntPtr] [Int64] $env:${HELLO_ENV.window}
    $iid = [Guid] $env:${HELLO_ENV.iid}
    $operation = [ConduitHello.Verifier]::RequestForWindow($verifier, $window, $env:${HELLO_ENV.message}, $iid)
    $answer = Wait-Operation $operation $resultType
  } else {
    $answer = 'failed:UnknownMode'
  }
  [Console]::Out.WriteLine('conduit-hello:' + $answer)
} catch {
  $inner = $_.Exception.GetBaseException()
  [Console]::Out.WriteLine('conduit-hello:failed:' + $inner.GetType().Name + ':' + ('{0:X8}' -f $inner.HResult))
}
`;
