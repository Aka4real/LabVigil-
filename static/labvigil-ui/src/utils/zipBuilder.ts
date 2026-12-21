/**
 * Zero-dependency client/server PKZIP (stored method 0) builder with IEEE CRC-32.
 * Pure TypeScript — zero external libraries, zero network egress, safe in browser & Node.
 */

export interface ZipEntryInput {
  readonly name: string;
  readonly content: string | Uint8Array;
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let j = 0; j < 8; j += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function writeU16(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Builds an uncompressed standard PKZIP archive containing the provided entries.
 * Generates valid Local File Headers (`PK\x03\x04`), Central Directory (`PK\x01\x02`),
 * and End of Central Directory (`PK\x05\x06`).
 */
export function buildZipBytes(entries: readonly ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name.replace(/^\/+/, ''));
    const dataBytes =
      typeof entry.content === 'string' ? encoder.encode(entry.content) : entry.content;
    const sum = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    writeU32(lfh, 0, 0x04034b50); // PK\x03\x04
    writeU16(lfh, 4, 20); // version needed
    writeU16(lfh, 6, 0x0800); // UTF-8 flag
    writeU16(lfh, 8, 0); // stored (no compression)
    writeU16(lfh, 10, 0); // mod time
    writeU16(lfh, 12, 0x5995); // mod date
    writeU32(lfh, 14, sum);
    writeU32(lfh, 18, size);
    writeU32(lfh, 22, size);
    writeU16(lfh, 26, nameBytes.length);
    writeU16(lfh, 28, 0);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, dataBytes);

    // Central Directory Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    writeU32(cdh, 0, 0x02014b50); // PK\x01\x02
    writeU16(cdh, 4, 20); // version made by
    writeU16(cdh, 6, 20); // version needed
    writeU16(cdh, 8, 0x0800); // UTF-8 flag
    writeU16(cdh, 10, 0); // stored
    writeU16(cdh, 12, 0);
    writeU16(cdh, 14, 0x5995);
    writeU32(cdh, 16, sum);
    writeU32(cdh, 20, size);
    writeU32(cdh, 24, size);
    writeU16(cdh, 28, nameBytes.length);
    writeU16(cdh, 30, 0);
    writeU16(cdh, 32, 0);
    writeU16(cdh, 34, 0);
    writeU16(cdh, 36, 0);
    writeU32(cdh, 38, 0);
    writeU32(cdh, 42, localOffset);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    localOffset += lfh.length + dataBytes.length;
  }

  const centralBytes = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  writeU32(eocd, 0, 0x06054b50); // PK\x05\x06
  writeU16(eocd, 4, 0);
  writeU16(eocd, 6, 0);
  writeU16(eocd, 8, entries.length);
  writeU16(eocd, 10, entries.length);
  writeU32(eocd, 12, centralBytes.length);
  writeU32(eocd, 16, localOffset);
  writeU16(eocd, 20, 0);

  return concatBytes([...localParts, centralBytes, eocd]);
}

export function buildZipBlob(entries: readonly ZipEntryInput[]): Blob {
  const bytes = buildZipBytes(entries);
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy], { type: 'application/zip' });
}
