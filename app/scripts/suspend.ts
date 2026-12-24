// Suspend and resume a process with all its children: the asset jobs of the dev server stop while a render runs
// (both need the GPU). Windows: NtSuspendProcess / NtResumeProcess over the tree of a Toolhelp snapshot. Other
// systems: SIGSTOP / SIGCONT over the tree of `ps`.
import type * as Ffi from 'bun:ffi';
import { execFileSync } from 'node:child_process';

/** The process ids of `root` and of all its descendants, parents first. */
export function processTree(root: number): number[] {
  const kids = new Map<number, number[]>();
  for (const [pid, ppid] of process.platform === 'win32' ? winProcesses() : psProcesses()) {
    if (pid === ppid) continue;
    let list = kids.get(ppid);
    if (!list) kids.set(ppid, list = []);
    list.push(pid);
  }
  const out: number[] = [];
  const seen = new Set<number>();
  const walk = [root];
  while (walk.length) {
    const pid = walk.shift()!;
    if (seen.has(pid)) continue; // a reused id can make a loop
    seen.add(pid);
    out.push(pid);
    walk.push(...(kids.get(pid) ?? []));
  }
  return out;
}

/** Stops `root` and its descendants. Returns the number of processes it stopped. */
export function suspendTree(root: number): number {
  return eachInTree(root, true);
}

/** Lets `root` and its descendants run again. Returns the number of processes it resumed. */
export function resumeTree(root: number): number {
  return eachInTree(root, false);
}

function eachInTree(root: number, stop: boolean): number {
  // Resume children first, suspend parents first: no parent waits on a child that it cannot see run.
  const pids = processTree(root);
  if (!stop) pids.reverse();
  let n = 0;
  for (const pid of pids) if (process.platform === 'win32' ? winSuspend(pid, stop) : posixSignal(pid, stop)) n++;
  return n;
}

function posixSignal(pid: number, stop: boolean): boolean {
  try {
    process.kill(pid, stop ? 'SIGSTOP' : 'SIGCONT');
    return true;
  } catch {
    return false; // ended in between
  }
}

function psProcesses(): [number, number][] {
  return execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' })
    .split('\n').map((l) => l.trim().split(/\s+/).map(Number) as [number, number]).filter(([p, pp]) => p > 0 && pp >= 0);
}

// ---- Windows (bun:ffi) ----

type Win = {
  snapshot(): bigint;
  first(h: bigint, e: Uint8Array): boolean;
  next(h: bigint, e: Uint8Array): boolean;
  close(h: bigint): void;
  open(pid: number): bigint;
  suspend(h: bigint): number;
  resume(h: bigint): number;
};
let win: Win | undefined;

/** The Win32 calls. bun:ffi is imported at run time: the dev server bundles this file into the Vite config. */
function winApi(): Win {
  if (win) return win;
  const { dlopen, FFIType } = require('bun' + ':ffi') as typeof Ffi;
  const k = dlopen('kernel32.dll', {
    CreateToolhelp32Snapshot: { args: [FFIType.u32, FFIType.u32], returns: FFIType.u64 },
    Process32FirstW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    Process32NextW: { args: [FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.u64 },
    CloseHandle: { args: [FFIType.u64], returns: FFIType.i32 },
  }).symbols;
  const nt = dlopen('ntdll.dll', {
    NtSuspendProcess: { args: [FFIType.u64], returns: FFIType.i32 },
    NtResumeProcess: { args: [FFIType.u64], returns: FFIType.i32 },
  }).symbols;
  const TH32CS_SNAPPROCESS = 2, PROCESS_SUSPEND_RESUME = 0x0800;
  win = {
    snapshot: () => BigInt(k.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)),
    first: (h, e) => k.Process32FirstW(h, e) !== 0,
    next: (h, e) => k.Process32NextW(h, e) !== 0,
    close: (h) => void k.CloseHandle(h),
    open: (pid) => BigInt(k.OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid)),
    suspend: (h) => nt.NtSuspendProcess(h),
    resume: (h) => nt.NtResumeProcess(h),
  };
  return win;
}

// PROCESSENTRY32W on 64-bit Windows: dwSize at 0, th32ProcessID at 8, th32ParentProcessID at 32, 568 bytes.
const ENTRY_SIZE = 568, PID_AT = 8, PPID_AT = 32;
const INVALID_HANDLE = 0xffffffffffffffffn;

function winProcesses(): [number, number][] {
  const w = winApi();
  const h = w.snapshot();
  if (h === INVALID_HANDLE || h === 0n) throw new Error('CreateToolhelp32Snapshot failed');
  const e = new Uint8Array(ENTRY_SIZE);
  const v = new DataView(e.buffer);
  v.setUint32(0, ENTRY_SIZE, true);
  const out: [number, number][] = [];
  try {
    for (let ok = w.first(h, e); ok; ok = w.next(h, e)) out.push([v.getUint32(PID_AT, true), v.getUint32(PPID_AT, true)]);
  } finally {
    w.close(h);
  }
  return out;
}

function winSuspend(pid: number, stop: boolean): boolean {
  const w = winApi();
  const h = w.open(pid);
  if (h === 0n) return false; // ended in between, or no access
  try {
    return (stop ? w.suspend(h) : w.resume(h)) >= 0;
  } finally {
    w.close(h);
  }
}
