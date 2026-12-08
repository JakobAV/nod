import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const OpusScript = require('opusscript') as {
  new (
    sampleRate: number,
    channels: number,
    application?: number,
  ): {
    encode(buffer: Buffer, frameSize: number): Buffer;
    delete(): void;
  };
  Application: { VOIP: number; AUDIO: number; RESTRICTED_LOWDELAY: number };
};

const oggCrcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let crc = i << 24;
  for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  oggCrcTable[i] = crc >>> 0;
}

function oggCrc(page: Uint8Array) {
  let crc = 0;
  for (const byte of page) crc = ((crc << 8) ^ oggCrcTable[((crc >>> 24) ^ byte) & 0xff]!) >>> 0;
  return crc;
}

function oggPage(
  headerType: number,
  granulePosition: bigint,
  serial: number,
  sequence: number,
  packets: Uint8Array[],
) {
  const segments: number[] = [];
  let payloadLength = 0;
  for (const packet of packets) {
    payloadLength += packet.length;
    let remaining = packet.length;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
    }
    segments.push(remaining);
  }
  const page = new Uint8Array(27 + segments.length + payloadLength);
  const view = new DataView(page.buffer);
  page[0] = 0x4f;
  page[1] = 0x67;
  page[2] = 0x67;
  page[3] = 0x53;
  page[4] = 0;
  page[5] = headerType;
  view.setBigUint64(6, granulePosition, true);
  view.setUint32(14, serial, true);
  view.setUint32(18, sequence, true);
  view.setUint32(22, 0, true);
  page[26] = segments.length;
  page.set(segments, 27);
  let offset = 27 + segments.length;
  for (const packet of packets) {
    page.set(packet, offset);
    offset += packet.length;
  }
  view.setUint32(22, oggCrc(page), true);
  return page;
}

function opusHead(sampleRate: number, channels: number, preSkip: number) {
  const header = new Uint8Array(19);
  const view = new DataView(header.buffer);
  header.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);
  header[8] = 1;
  header[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, sampleRate, true);
  view.setInt16(16, 0, true);
  header[18] = 0;
  return header;
}

function opusTags() {
  const vendor = new TextEncoder().encode('nod');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  const view = new DataView(tags.buffer);
  tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0);
  view.setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  view.setUint32(12 + vendor.length, 0, true);
  return tags;
}

export function encodeOggOpus(samples: Float32Array, sampleRate: number) {
  if (![8000, 12000, 16000, 24000, 48000].includes(sampleRate))
    throw new Error(`Unsupported Opus sample rate: ${sampleRate}`);
  if (!samples.length) throw new RangeError('Cannot encode empty audio.');
  const frameSize = (sampleRate * 20) / 1000;
  const granuleStep = 960n;
  const preSkip = 312;
  const serial = 0x4e4f4401;
  const encoder = new OpusScript(sampleRate, 1, OpusScript.Application.VOIP);
  const pages: Uint8Array[] = [];
  try {
    pages.push(oggPage(0x02, 0n, serial, 0, [opusHead(sampleRate, 1, preSkip)]));
    pages.push(oggPage(0x00, 0n, serial, 1, [opusTags()]));
    const pcm = Buffer.allocUnsafe(frameSize * 2);
    let pagePackets: Uint8Array[] = [];
    let pageSegments = 0;
    let sequence = 2;
    let granule = 0n;
    const lookaheadSamples = Math.ceil((preSkip * sampleRate) / 48000);
    const totalFrames = Math.max(1, Math.ceil((samples.length + lookaheadSamples) / frameSize));
    const endGranule = BigInt(preSkip) + BigInt(Math.round((samples.length * 48000) / sampleRate));
    for (let frame = 0; frame < totalFrames; frame++) {
      const start = frame * frameSize;
      for (let i = 0; i < frameSize; i++) {
        const value = start + i < samples.length ? samples[start + i]! : 0;
        const clamped = Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));
        pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
      }
      const encoded = Uint8Array.from(encoder.encode(pcm, frameSize));
      const packetSegments = Math.floor(encoded.length / 255) + 1;
      if (pagePackets.length && pageSegments + packetSegments > 255) {
        pages.push(oggPage(0x00, granule, serial, sequence++, pagePackets));
        pagePackets = [];
        pageSegments = 0;
      }
      pagePackets.push(encoded);
      pageSegments += packetSegments;
      granule += granuleStep;
      const isLast = frame === totalFrames - 1;
      if (isLast) {
        pages.push(oggPage(0x04, endGranule, serial, sequence++, pagePackets));
        pagePackets = [];
        pageSegments = 0;
      } else if (pagePackets.length >= 25) {
        pages.push(oggPage(0x00, granule, serial, sequence++, pagePackets));
        pagePackets = [];
        pageSegments = 0;
      }
    }
  } finally {
    encoder.delete();
  }
  let totalLength = 0;
  for (const page of pages) totalLength += page.length;
  const output = new Uint8Array(totalLength);
  let offset = 0;
  for (const page of pages) {
    output.set(page, offset);
    offset += page.length;
  }
  return output;
}
