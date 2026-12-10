const WINDOWS_HOSTS_PATH = "C:\\Windows\\System32\\drivers\\etc\\hosts";
const UNIX_HOSTS_PATH = "/etc/hosts";

/** Where this computer's hosts file lives, for the hint about naming an RDP server. */
export function hostsFilePath(userAgent: string = navigator.userAgent): string {
  return userAgent.includes("Windows") ? WINDOWS_HOSTS_PATH : UNIX_HOSTS_PATH;
}
