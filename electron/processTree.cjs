// Stopping a child process together with the processes it started. Shared by the native ToolRunner
// (toolRunner.cjs) and the RV32I compiler (rv32iCompiler.cjs). No Electron dependency, so Node tests can load it.
'use strict';

const { spawn } = require('child_process');

const IS_WIN = process.platform === 'win32';

/** Kills a process and its children (yosys starts yosys-abc, clang starts ld.lld, for example) */
function killTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  if (IS_WIN && child.pid) {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    /* already gone */
  }
}

module.exports = { killTree };
