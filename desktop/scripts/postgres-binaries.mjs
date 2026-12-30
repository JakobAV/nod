import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { linkDuplicateFiles, run } from './release-tools.mjs';

export const postgresVersion = '17.12.0';

const builds = {
  'darwin-arm64': {
    artifact: 'embedded-postgres-binaries-darwin-arm64v8',
    sha256: '31fcf0b329fa909e050c1bc615bdb0fd6180add1043c2612f5acd5a086449c0b',
    architecture: 'arm64',
  },
  'darwin-x64': {
    artifact: 'embedded-postgres-binaries-darwin-amd64',
    sha256: 'aa639f96ffc1358a6191364835d93a8739289cee01d95ff1eab54ffe365625a8',
    architecture: 'x86_64',
  },
  'win32-x64': {
    artifact: 'embedded-postgres-binaries-windows-amd64',
    sha256: 'bebadbe868ed53adb1c12033a381e41005915205ea9fedaa2349f5467fa7016b',
  },
  'linux-x64': {
    artifact: 'embedded-postgres-binaries-linux-amd64',
    sha256: '7a8951dc117490f2d4161600836c8b1055306aff86e0a472aad55457651e5cbd',
  },
  'linux-arm64': {
    artifact: 'embedded-postgres-binaries-linux-arm64v8',
    sha256: 'b1b880df7027b711852b6fb64d8ceb4d149e1d02bc5fc7665b6af881c64d0fdc',
  },
};

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function archiveEntry(jar, pattern) {
  const end = jar.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error('The PostgreSQL package is not a zip archive.');
  let offset = jar.readUInt32LE(end + 16);
  for (let index = 0; index < jar.readUInt16LE(end + 10); index++) {
    const nameLength = jar.readUInt16LE(offset + 28);
    const name = jar.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (pattern.test(name)) {
      const method = jar.readUInt16LE(offset + 10);
      const size = jar.readUInt32LE(offset + 20);
      const local = jar.readUInt32LE(offset + 42);
      const start = local + 30 + jar.readUInt16LE(local + 26) + jar.readUInt16LE(local + 28);
      const data = jar.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data);
      throw new Error('The PostgreSQL package uses an unsupported compression method.');
    }
    offset += 46 + nameLength + jar.readUInt16LE(offset + 30) + jar.readUInt16LE(offset + 32);
  }
  throw new Error('The PostgreSQL package has no binaries.');
}

async function download(build, cacheDir) {
  const file = `${build.artifact}-${postgresVersion}.jar`;
  const cached = join(cacheDir, file);
  const saved = await readFile(cached).catch(() => undefined);
  if (saved && sha256(saved) === build.sha256) return saved;
  const url = `https://repo1.maven.org/maven2/io/zonky/test/postgres/${build.artifact}/${postgresVersion}/${file}`;
  let bytes;
  for (let attempt = 1; !bytes; attempt++) {
    try {
      const response = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(600_000),
      });
      if (!response.ok) throw new Error(`PostgreSQL download failed with HTTP ${response.status}.`);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  if (sha256(bytes) !== build.sha256)
    throw new Error('The PostgreSQL download does not match its checksum.');
  await mkdir(cacheDir, { recursive: true });
  await writeFile(`${cached}.download`, bytes);
  await rename(`${cached}.download`, cached);
  return bytes;
}

async function files(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true, recursive: true }))
    if (entry.isFile()) found.push(join(entry.parentPath, entry.name));
  return found;
}

async function thinMac(root, architecture) {
  const binaries = [...(await files(join(root, 'bin'))), ...(await files(join(root, 'lib')))];
  for (const path of binaries) {
    const archs = await run('/usr/bin/lipo', ['-archs', path]).catch(() => '');
    if (!archs.trim().includes(' ')) continue;
    await run('/usr/bin/lipo', [path, '-thin', architecture, '-output', `${path}.thin`]);
    await rename(`${path}.thin`, path);
  }
  await linkDuplicateFiles(
    binaries
      .filter((path) => dirname(path) === join(root, 'lib'))
      .sort((left, right) => left.length - right.length || left.localeCompare(right)),
  );
}

export async function copyPostgres({
  target,
  platform = process.platform,
  arch = process.arch,
  cacheDir = join(homedir(), '.cache', 'nod', 'postgres'),
}) {
  const build = builds[`${platform}-${arch}`];
  if (!build) throw new Error(`Nod has no PostgreSQL build for ${platform}-${arch}.`);
  const archive = archiveEntry(await download(build, cacheDir), /^postgres-.+\.txz$/);
  const work = await mkdtemp(join(tmpdir(), 'nod-postgres-'));
  const output = join(target, 'postgres');
  try {
    await writeFile(join(work, 'postgres.txz'), archive);
    await rm(output, { recursive: true, force: true });
    await mkdir(output, { recursive: true });
    const tar =
      process.platform === 'win32'
        ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
        : process.platform === 'darwin'
          ? '/usr/bin/tar'
          : 'tar';
    await run(tar, ['-xJf', join(work, 'postgres.txz'), '-C', output], { timeout: 600_000 });
    if (build.architecture) await thinMac(output, build.architecture);
    await cp(
      join(dirname(fileURLToPath(import.meta.url)), '..', 'licenses', 'postgresql.md'),
      join(output, 'LICENSE.md'),
    );
    await writeFile(join(output, 'VERSION'), `${postgresVersion} ${build.sha256}\n`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  return output;
}

export async function copyWindowsRuntime(target) {
  const visualRuntime = (
    await run(
      join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio/Installer/vswhere.exe'),
      [
        '-latest',
        '-products',
        '*',
        '-find',
        'VC\\Redist\\MSVC\\*\\x64\\Microsoft.VC*.CRT\\vcruntime140.dll',
      ],
      { output: 'stdout' },
    )
  )
    .split(/\r?\n/)
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }))
    .at(-1);
  if (!visualRuntime)
    throw new Error('The Windows build needs the Visual C++ runtime files from Visual Studio.');
  const directory = dirname(visualRuntime);
  await cp(directory, join(target, 'postgres/bin'), { recursive: true });
  return directory;
}

function windowsImports(bytes) {
  const offset = bytes.readUInt32LE(0x3c);
  if (bytes.toString('latin1', 0, 2) !== 'MZ' || bytes.readUInt32LE(offset) !== 0x4550)
    throw new Error('The file is not a Windows program.');
  const sections = bytes.readUInt16LE(offset + 6);
  const optional = offset + 24;
  const wide = { 0x10b: false, 0x20b: true }[bytes.readUInt16LE(optional)];
  if (wide === undefined) throw new Error('The Windows program has an unknown format.');
  const directories = optional + (wide ? 112 : 96);
  if (bytes.readUInt32LE(directories - 4) < 2) return [];
  const table = optional + bytes.readUInt16LE(offset + 20);
  const position = (rva) => {
    for (let index = 0; index < sections; index++) {
      const section = table + index * 40;
      const start = bytes.readUInt32LE(section + 12);
      const size = Math.max(bytes.readUInt32LE(section + 8), bytes.readUInt32LE(section + 16));
      if (rva >= start && rva < start + size) {
        const at = rva - start + bytes.readUInt32LE(section + 20);
        if (at < bytes.length) return at;
      }
    }
    throw new Error('The Windows program has a damaged import table.');
  };
  const names = [];
  const imports = bytes.readUInt32LE(directories + 8);
  for (let entry = imports && position(imports); imports && names.length < 256; entry += 20) {
    const name = bytes.readUInt32LE(entry + 12);
    if (!name) break;
    const start = position(name);
    const end = bytes.indexOf(0, start);
    if (end < 0 || end - start > 255)
      throw new Error('The Windows program has a damaged import table.');
    names.push(bytes.toString('latin1', start, end).toLowerCase());
  }
  return names;
}

export async function missingWindowsLibraries(tools, windows) {
  const bundled = new Map((await readdir(tools)).map((name) => [name.toLowerCase(), name]));
  const missing = new Set();
  const seen = new Set();
  const queue = ['initdb.exe', 'pg_ctl.exe', 'postgres.exe'];
  while (queue.length) {
    let name = queue.shift();
    if (seen.has(name)) continue;
    seen.add(name);
    if (/^(?:api|ext)-ms-/.test(name)) {
      if (!name.startsWith('api-ms-win-crt-')) continue;
      name = 'ucrtbase.dll';
    }
    const file = bundled.get(name);
    if (file) queue.push(...windowsImports(await readFile(join(tools, file))));
    else if (!windows.has(name)) missing.add(name);
  }
  return [...missing];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const build = builds[`${process.platform}-${process.arch}`];
  const current = await readFile(join(root, 'postgres', 'VERSION'), 'utf8').catch(() => '');
  if (current !== `${postgresVersion} ${build?.sha256}\n`) await copyPostgres({ target: root });
  if (process.argv.includes('--windows-runtime')) await copyWindowsRuntime(root);
}
