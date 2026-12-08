import type { createAgentBrowserComputer } from '../agent-browser/index.ts';

export function containerBrowserOptions(
  dataRoot: string,
  architecture: NodeJS.Architecture = process.arch,
  memoryLimitBytes = process.constrainedMemory(),
): Parameters<typeof createAgentBrowserComputer>[0] {
  if (architecture !== 'arm64' && architecture !== 'x64')
    throw new Error('The workspace browser architecture is unsupported.');
  const lowMemory = memoryLimitBytes > 0 && memoryLimitBytes < 2 * 1024 ** 3;
  return {
    dataRoot,
    executable: `/app/node_modules/agent-browser/bin/agent-browser-linux-${architecture}`,
    browserExecutable: '/app/src/providers/container-browser/chromium.sh',
    platform: 'linux',
    headless: false,
    sandbox: false,
    ...(lowMemory && { maxLiveSessions: 2, evictIdleMs: 15_000 }),
    viewport: { width: 1440, height: 900 },
  };
}
