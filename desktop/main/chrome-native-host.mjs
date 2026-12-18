import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { pathToFileURL } from 'node:url';

const MAX_FRAME_BYTES = 1024 * 1024;

export function encodeNativeMessage(message) {
  const payload = Buffer.from(JSON.stringify(message), 'utf8');
  if (payload.length > MAX_FRAME_BYTES) {
    throw new Error('Native message exceeds maximum size.');
  }
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  return Buffer.concat([header, payload]);
}

export function createNativeFrameReader(onMessage, onError) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 4) {
      const length = buffer.readUInt32LE(0);
      if (length === 0 || length > MAX_FRAME_BYTES) {
        onError(new Error('Invalid native message frame length.'));
        buffer = Buffer.alloc(0);
        return;
      }
      if (buffer.length < 4 + length) return;
      const body = buffer.subarray(4, 4 + length).toString('utf8');
      buffer = buffer.subarray(4 + length);
      try {
        onMessage(JSON.parse(body));
      } catch (error) {
        onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  };
}

function runHost() {
  const stateDir = process.env.NOD_CHROME_STATE_DIR || '';
  const socketPath =
    process.env.NOD_CHROME_SOCKET || (stateDir ? join(stateDir, 'chrome-bridge.sock') : '');
  const tokenFile =
    process.env.NOD_CHROME_TOKEN_FILE || (stateDir ? join(stateDir, 'chrome-bridge.token') : '');
  if (!socketPath || !tokenFile) process.exit(1);

  let token = '';
  try {
    token = readFileSync(tokenFile, 'utf8').trim();
  } catch {
    process.exit(1);
  }

  const socket = createConnection(socketPath);
  const decoder = new StringDecoder('utf8');
  let socketBuffer = '';

  const sendToChrome = (message) => {
    try {
      process.stdout.write(encodeNativeMessage(message));
    } catch {
      process.exit(1);
    }
  };

  socket.on('connect', () => {
    socket.write(`${JSON.stringify({ type: 'auth', token })}\n`);
  });

  socket.on('data', (chunk) => {
    socketBuffer += decoder.write(chunk);
    let newline = socketBuffer.indexOf('\n');
    while (newline !== -1) {
      const line = socketBuffer.slice(0, newline).trim();
      socketBuffer = socketBuffer.slice(newline + 1);
      if (line) {
        try {
          sendToChrome(JSON.parse(line));
        } catch {
          socket.destroy();
          return;
        }
      }
      newline = socketBuffer.indexOf('\n');
    }
  });

  socket.on('close', () => process.exit(0));
  socket.on('error', () => process.exit(1));

  const onStdinChunk = createNativeFrameReader(
    (message) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
    },
    () => {
      socket.destroy();
      process.exit(1);
    },
  );

  process.stdin.on('data', onStdinChunk);
  process.stdin.on('end', () => {
    socket.end();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runHost();
}
