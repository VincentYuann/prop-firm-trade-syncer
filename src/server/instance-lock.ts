import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

export function showInstanceBlockedDialog(message: string): void {
  const title = 'TradeSync Already Running';
  try {
    if (process.platform === 'win32') {
      const escapedMsg = message.replace(/'/g, "''");
      const escapedTitle = title.replace(/'/g, "''");
      spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('${escapedMsg}', '${escapedTitle}', 'OK', 'Warning') | Out-Null`,
        ],
        { stdio: 'ignore', timeout: 10_000 },
      );
      return;
    }

    if (process.platform === 'darwin') {
      const escapedMsg = message.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const escapedTitle = title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      spawnSync(
        'osascript',
        ['-e', `display dialog "${escapedMsg}" with title "${escapedTitle}" buttons {"OK"} default button "OK" with icon caution`],
        { stdio: 'ignore', timeout: 10_000 },
      );
      return;
    }

    const zenity = spawnSync('zenity', ['--warning', `--title=${title}`, `--text=${message}`], {
      stdio: 'ignore',
      timeout: 10_000,
    });
    if (zenity.status === 0) return;

    spawnSync('notify-send', ['--urgency=critical', title, message], {
      stdio: 'ignore',
      timeout: 5_000,
    });
  } catch {
  }
}

export function notifyInstanceBlockedAndExit(message: string): never {
  console.error(`[instance-lock] ${message}`);
  showInstanceBlockedDialog(message);
  process.exit(1);
}

export function acquireInstanceLock(dataDir: string, port: number): () => void {
  fs.mkdirSync(dataDir, { recursive: true });
  const lockFile = path.join(dataDir, '.tradesync.lock');

  if (fs.existsSync(lockFile)) {
    try {
      const raw = fs.readFileSync(lockFile, 'utf8').trim();
      const existingPid = Number(raw);
      if (existingPid !== process.pid && isPidAlive(existingPid)) {
        notifyInstanceBlockedAndExit(
          `TradeSync is already running on this computer (PID ${existingPid}, port ${port}). Close the existing window before starting another copy to prevent duplicate trades.`,
        );
      }
    } catch {
    }
  }

  fs.writeFileSync(lockFile, String(process.pid), 'utf8');

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      if (fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8').trim() === String(process.pid)) {
        fs.unlinkSync(lockFile);
      }
    } catch {
    }
  };

  process.once('exit', release);
  process.once('SIGINT', () => {
    release();
    process.exit(130);
  });
  process.once('SIGTERM', () => {
    release();
    process.exit(143);
  });

  return release;
}
