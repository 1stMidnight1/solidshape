/**
 * Asks Windows for full speed. It takes programs without a window for something of little hurry and runs them on the slow
 * cores of a processor that has two kinds, where the engine needs nearly twice as long. Other systems do not.
 */
import { spawn } from 'node:child_process';

// PROCESS_POWER_THROTTLING_EXECUTION_SPEED is taken into our own hands and turned off; 0x200 is the right to change that and nothing else.
const ASK = `$k = Add-Type -PassThru -Name Speed -Namespace SolidShape -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p); [DllImport("kernel32.dll")] public static extern bool SetProcessInformation(IntPtr h, int c, uint[] i, int n);'; foreach ($p in PIDS) { [void]$k::SetProcessInformation($k::OpenProcess(0x200, $false, $p), 4, [uint32[]](1, 1, 0), 12) }`;

let waiting = null;
/** Full speed for a process, and with the first one for this process too. Programs that it starts have to be asked for themselves. */
export function atFullSpeed(pid) {
  if (process.platform !== 'win32' || !pid) return;
  if (waiting) return void waiting.push(pid);
  waiting = atFullSpeed.asked ? [pid] : [...new Set([process.pid, pid])];
  atFullSpeed.asked = true;
  // Engines start in pairs.
  setTimeout(() => {
    const ask = ASK.replace('PIDS', waiting.join(','));
    waiting = null;
    spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', ask], { windowsHide: true, stdio: 'ignore' })
      .on('error', () => {})
      .unref();
  }, 100).unref();
}
