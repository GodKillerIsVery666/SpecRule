import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

/**
 * Collects all descendant PIDs (including `rootPid`) from a list of `(pid, ppid)` pairs.
 */
function collectTreePids(
  rootPid: number,
  entries: Array<{ pid: number; ppid: number }>
): Set<number> {
  const childrenByParent = new Map<number, number[]>();
  for (const e of entries) {
    const list = childrenByParent.get(e.ppid);
    if (list) list.push(e.pid);
    else childrenByParent.set(e.ppid, [e.pid]);
  }
  const visited = new Set<number>([rootPid]);
  const queue = [rootPid];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const child of childrenByParent.get(cur) ?? []) {
      if (!visited.has(child)) {
        visited.add(child);
        queue.push(child);
      }
    }
  }
  return visited;
}

/**
 * Linux `/proc`-based zero-subprocess CPU time sampler for a PID tree (returns total ticks).
 */
function sampleLinuxProcTreeCpu(rootPid: number): number | null {
  try {
    const dirs = fs.readdirSync('/proc');
    const entries: Array<{ pid: number; ppid: number; cpuTicks: number }> = [];
    for (const name of dirs) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      try {
        const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        const rparen = stat.lastIndexOf(')');
        if (rparen === -1) continue;
        const fields = stat.slice(rparen + 2).trim().split(/\s+/);
        // After ") ": field[0]=state, field[1]=ppid, field[11]=utime, field[12]=stime
        const ppid = Number(fields[1]);
        const utime = Number(fields[11]);
        const stime = Number(fields[12]);
        if (Number.isFinite(ppid) && Number.isFinite(utime) && Number.isFinite(stime)) {
          entries.push({ pid, ppid, cpuTicks: utime + stime });
        }
      } catch {
        // Process may exit mid-scan
      }
    }
    if (!entries.some((e) => e.pid === rootPid)) return null;
    const tree = collectTreePids(rootPid, entries);
    let sum = 0;
    for (const e of entries) {
      if (tree.has(e.pid)) sum += e.cpuTicks;
    }
    return sum;
  } catch {
    return null;
  }
}

/**
 * Parses `ps` cputime strings like `MM:SS`, `MM:SS.cc`, or `D-HH:MM:SS` into milliseconds.
 */
export function parsePsCpuTimeToMs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  let days = 0;
  let rest = s;
  const dashIdx = rest.indexOf('-');
  if (dashIdx !== -1) {
    days = Number(rest.slice(0, dashIdx)) || 0;
    rest = rest.slice(dashIdx + 1);
  }
  const parts = rest.split(':');
  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  if (parts.length === 3) {
    hours = Number(parts[0]) || 0;
    minutes = Number(parts[1]) || 0;
    seconds = Number(parts[2]) || 0;
  } else if (parts.length === 2) {
    minutes = Number(parts[0]) || 0;
    seconds = Number(parts[1]) || 0;
  } else {
    seconds = Number(parts[0]) || 0;
  }
  return Math.round((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000);
}

async function samplePosixPsTreeCpu(rootPid: number): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync('ps', ['-eo', 'pid=,ppid=,time='], {
      encoding: 'utf8',
      timeout: 3000
    });
    const entries: Array<{ pid: number; ppid: number; cpuMs: number }> = [];
    for (const line of stdout.split(/\r?\n/)) {
      const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)$/);
      if (!m) continue;
      entries.push({
        pid: Number(m[1]),
        ppid: Number(m[2]),
        cpuMs: parsePsCpuTimeToMs(m[3]!)
      });
    }
    if (!entries.some((e) => e.pid === rootPid)) return null;
    const tree = collectTreePids(rootPid, entries);
    let sum = 0;
    for (const e of entries) {
      if (tree.has(e.pid)) sum += e.cpuMs;
    }
    return sum;
  } catch {
    return null;
  }
}

/**
 * Windows single-invocation PowerShell CIM probe sampling full PID-tree CPU (100ns ticks)
 * twice separated by `probeWindowMs`. Returns `true` if CPU time grew, `false` if zero growth
 * (or process dead), or `null` if probe failed.
 */
async function probeWindowsProcessTreeCpuActive(
  rootPid: number,
  probeWindowMs: number
): Promise<boolean | null> {
  const safeWindow = Math.max(100, Math.min(2000, Math.round(probeWindowMs)));
  const script = `
$root = ${Math.trunc(rootPid)}
function Get-TreeCpu($r) {
  $all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,UserModeTime,KernelModeTime -ErrorAction SilentlyContinue
  if (-not $all) { return -1 }
  $byParent = @{}
  $byId = @{}
  foreach ($p in $all) {
    $pidVal = [int]$p.ProcessId
    $ppidVal = [int]$p.ParentProcessId
    $byId[$pidVal] = $p
    if (-not $byParent.ContainsKey($ppidVal)) { $byParent[$ppidVal] = New-Object System.Collections.ArrayList }
    [void]$byParent[$ppidVal].Add($pidVal)
  }
  if (-not $byId.ContainsKey($root)) { return -2 }
  $visited = New-Object 'System.Collections.Generic.HashSet[int]'
  $q = New-Object 'System.Collections.Generic.Queue[int]'
  [void]$visited.Add($root)
  $q.Enqueue($root)
  [double]$sum = 0
  while ($q.Count -gt 0) {
    $cur = $q.Dequeue()
    if ($byId.ContainsKey($cur)) {
      $proc = $byId[$cur]
      $sum += [double]$proc.UserModeTime + [double]$proc.KernelModeTime
    }
    if ($byParent.ContainsKey($cur)) {
      foreach ($c in $byParent[$cur]) {
        if ($visited.Add($c)) { $q.Enqueue($c) }
      }
    }
  }
  return $sum
}
$a = Get-TreeCpu $root
if ($a -lt 0) { Write-Output "STATUS=$a"; exit 0 }
Start-Sleep -Milliseconds ${safeWindow}
$b = Get-TreeCpu $root
if ($b -lt 0) { Write-Output "STATUS=$b"; exit 0 }
Write-Output ("DELTA=" + ($b - $a))
`.trim();

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      {
        encoding: 'utf8',
        windowsHide: true,
        timeout: Math.max(4000, safeWindow + 3000)
      }
    );
    const out = stdout.trim();
    const deltaMatch = out.match(/DELTA=([0-9eE.+-]+)/);
    if (deltaMatch) {
      const delta = Number(deltaMatch[1]);
      return Number.isFinite(delta) ? delta > 0 : null;
    }
    if (out.includes('STATUS=-2')) return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * Probes whether the process tree rooted at `rootPid` is actively consuming CPU
 * despite being silent on stdout/stderr (e.g., `tsc`, `cargo build`, buffered `pytest`).
 * Returns:
 * - `true`  if the process tree is alive and its cumulative CPU time increased
 * - `false` if the process tree is idle (0 CPU growth) or already exited
 * - `null`  if probing is unsupported or errored in the current environment
 */
export async function isProcessTreeCpuActive(
  rootPid: number | undefined,
  probeWindowMs = 400
): Promise<boolean | null> {
  if (!rootPid || rootPid <= 0) return false;

  if (process.platform === 'win32') {
    return probeWindowsProcessTreeCpuActive(rootPid, probeWindowMs);
  }

  if (process.platform === 'linux') {
    const t1 = sampleLinuxProcTreeCpu(rootPid);
    if (t1 === null) return false;
    await sleep(probeWindowMs);
    const t2 = sampleLinuxProcTreeCpu(rootPid);
    if (t2 === null) return false;
    return t2 > t1;
  }

  const t1 = await samplePosixPsTreeCpu(rootPid);
  if (t1 === null) return null;
  await sleep(probeWindowMs);
  const t2 = await samplePosixPsTreeCpu(rootPid);
  if (t2 === null) return false;
  return t2 > t1;
}

/**
 * Gracefully terminates an entire process tree, waiting `graceMs` before force killing
 * so no orphan child/grandchild processes hold Windows file locks or leak sockets.
 */
export async function terminateProcessTree(
  pid: number | undefined,
  graceMs = 2000
): Promise<void> {
  if (!pid || pid <= 0) return;

  if (process.platform === 'win32') {
    // 1. Soft tree termination
    try {
      spawnSync('taskkill', ['/PID', String(pid), '/T'], {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 3000
      });
    } catch {
      // Ignore
    }

    const deadline = Date.now() + Math.min(graceMs, 2000);
    while (Date.now() < deadline && isPidAlive(pid)) {
      await sleep(100);
    }

    // 2. Force tree kill (/T /F)
    if (isPidAlive(pid)) {
      try {
        spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
          timeout: 5000
        });
      } catch {
        // Ignore
      }
    }
    return;
  }

  // POSIX: kill entire detached process group (-pid)
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
  }

  const deadline = Date.now() + Math.min(graceMs, 2000);
  while (Date.now() < deadline && isPidAlive(pid)) {
    await sleep(100);
  }

  if (isPidAlive(pid)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already exited
      }
    }
  }
}
