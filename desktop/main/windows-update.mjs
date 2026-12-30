import { spawn } from 'node:child_process';
import { open, readdir, readFile, rm } from 'node:fs/promises';
import { join, win32 } from 'node:path';

const versionPattern = /^\d+\.\d+\.\d+$/;
const updateResult = 'result.json';
const installFailures = {
  10: 'Another Nod installer was still running.',
  11: 'Nod did not quit in time.',
  12: 'Another program has files open in the Nod folder. Close it, then try again.',
  13: 'Nod could not write its files. Check free disk space and whether security software blocks the Nod folder.',
  14: 'Nod could not copy its private computer files. Check free disk space.',
};

export async function clearInstalledWindowsUpdates(directory, version) {
  const names = await readdir(directory).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const name of names)
    if (versionPattern.test(name) && name.localeCompare(version, 'en', { numeric: true }) <= 0)
      await rm(join(directory, name), { recursive: true, force: true });
}

export async function failedWindowsInstall(directory, version) {
  const path = join(directory, updateResult);
  let result;
  try {
    result = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return;
  } finally {
    await rm(path, { force: true }).catch(() => {});
  }
  if (
    !versionPattern.test(result?.version) ||
    result.exitCode === 0 ||
    result.version.localeCompare(version, 'en', { numeric: true }) <= 0
  )
    return;
  const reason =
    installFailures[result.exitCode] ??
    (typeof result.error === 'string'
      ? result.error
      : `The installer ended with code ${result.exitCode}.`);
  return {
    version: result.version,
    exitCode: result.exitCode,
    message: `Nod ${result.version} was not installed, so this is still ${version}. ${reason}`,
  };
}

export async function windowsInstallPending(executable) {
  let state;
  try {
    state = await open(join(win32.dirname(executable), '.nod-update'), 'r+');
    return (await state.stat()).size > 0;
  } catch (error) {
    return error.code === 'EBUSY';
  } finally {
    await state?.close();
  }
}

const installScript = `$ErrorActionPreference = 'Stop'
$state = Join-Path $env:NOD_UPDATE_TARGET '.nod-update'
Wait-Process -Id ([int]$env:NOD_UPDATE_PID) -Timeout 300 -ErrorAction SilentlyContinue
$result = @{}
if ($env:NOD_UPDATE_DIRECTORY) {
  $result.version = Split-Path -Leaf $env:NOD_UPDATE_DIRECTORY
  try { $result.exitCode = (Start-Process -FilePath (Join-Path $env:NOD_UPDATE_DIRECTORY 'nod-Setup-x64.exe') -ArgumentList ('/S /D=' + $env:NOD_UPDATE_TARGET) -Wait -PassThru).ExitCode }
  catch { $result.error = $_.Exception.Message }
  try { [IO.File]::WriteAllText((Join-Path (Split-Path $env:NOD_UPDATE_DIRECTORY) '${updateResult}'), (ConvertTo-Json $result -Compress)) } catch {}
}
$told = $finished = $false
$until = (Get-Date).AddMinutes(15)
while ((Test-Path -LiteralPath $state) -and (Get-Date) -lt $until) {
  try {
    $file = [IO.File]::Open($state, 'Open', 'ReadWrite', 'None')
    $length = $file.Length
    if ($length -eq 0) { Remove-Item -LiteralPath (Join-Path $env:NOD_UPDATE_TARGET 'new') -Recurse -Force -ErrorAction SilentlyContinue }
    $file.Close()
    if ($length -eq 0) { Remove-Item -LiteralPath $state -Force -ErrorAction SilentlyContinue }
  } catch {
    if (-not $told -and -not $env:NOD_UPDATE_DIRECTORY) {
      $told = $true
      try { $null = (New-Object -ComObject WScript.Shell).Popup('Nod is installing an update. It opens by itself when the update is done.', 10, 'Nod', 64) } catch {}
    }
    Start-Sleep -Seconds 1
    continue
  }
  if ($length -eq 0 -or $finished) { break }
  $finished = $true
  try { Start-Process -FilePath (Join-Path $env:NOD_UPDATE_TARGET 'Uninstall.exe') -ArgumentList ('/finish _?=' + $env:NOD_UPDATE_TARGET) -Wait } catch {}
}
if ($env:NOD_UPDATE_REOPEN -eq '1') {
  $env:NOD_UPDATE_OPENED = '1'
  Start-Process -FilePath (Join-Path $env:NOD_UPDATE_TARGET 'nod.exe') -WorkingDirectory $env:NOD_UPDATE_TARGET
}
exit $result.exitCode`;

export function windowsInstallCommand({
  directory,
  appPath,
  pid,
  systemRoot = 'C:\\Windows',
  relaunch = true,
}) {
  return {
    command: win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      '& ([ScriptBlock]::Create($env:NOD_UPDATE_SCRIPT))',
    ],
    env: {
      NOD_UPDATE_SCRIPT: installScript,
      NOD_UPDATE_PID: String(pid),
      NOD_UPDATE_DIRECTORY: directory ?? '',
      NOD_UPDATE_TARGET: win32.dirname(appPath),
      NOD_UPDATE_REOPEN: relaunch ? '1' : '0',
      NOD_UPDATE_RELAUNCH: '',
    },
  };
}

export function startWindowsInstall(options) {
  const { command, args, env } = windowsInstallCommand(options);
  return new Promise((resolve, reject) => {
    const launcher = spawn(
      command,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:NOD_UPDATE_POWERSHELL -WindowStyle Hidden -WorkingDirectory $env:SYSTEMROOT -ArgumentList $env:NOD_UPDATE_ARGUMENTS",
      ],
      {
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...process.env,
          ...env,
          NOD_UPDATE_POWERSHELL: command,
          NOD_UPDATE_ARGUMENTS: args.join(' '),
        },
      },
    );
    launcher.once('error', reject);
    launcher.once('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Nod could not start the Windows installer (${code}).`)),
    );
  });
}
