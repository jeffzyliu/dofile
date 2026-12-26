// A minimal .zip writer: no compression, no ZIP64.

const TABLE = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

// local time, as the format has no time zone, and nothing before 1980
function dosTime(ms: number): [number, number] {
  const d = new Date(ms);
  const year = Math.max(d.getFullYear(), 1980);
  return [
    (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  ];
}

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * A folder's name ends in "/". Returns the file in parts, for `new Blob(parts)`, so nothing is copied into one buffer.
 */
export function zipParts(
  entries: { name: string; data: Uint8Array<ArrayBuffer>; mtime?: number }[],
): (ArrayBuffer | Uint8Array<ArrayBuffer>)[] {
  if (entries.length > 0xffff) throw new Error("too many files for a .zip (65,535 at most)");

  const parts: (ArrayBuffer | Uint8Array<ArrayBuffer>)[] = [];
  const central: (ArrayBuffer | Uint8Array<ArrayBuffer>)[] = [];
  const encoder = new TextEncoder();
  let offset = 0;

  for (const { name, data, mtime } of entries) {
    const dir = name.endsWith("/");
    const bytes = dir ? new Uint8Array(0) : data;
    const nameBytes = encoder.encode(name);
    const [time, date] = dosTime(mtime ?? Date.now());
    const crc = crc32(bytes);

    if (bytes.length > 0xfffffffe || offset > 0xfffffffe) throw new Error("too big for a .zip (4 GB at most)");

    // the fields that the local header and the central record have in common
    const shared = new DataView(new ArrayBuffer(26));
    [
      [0, 20],
      [2, 0x0800], // UTF-8 names
      [4, 0], // not compressed
      [6, time],
      [8, date],
    ].forEach(([at, v]) => {
      shared.setUint16(at, v, true);
    });
    shared.setUint32(10, crc, true);
    shared.setUint32(14, bytes.length, true);
    shared.setUint32(18, bytes.length, true);
    shared.setUint16(22, nameBytes.length, true);

    const local = new DataView(new ArrayBuffer(4));
    local.setUint32(0, 0x04034b50, true);
    parts.push(local.buffer, shared.buffer, nameBytes, bytes);

    const head = new DataView(new ArrayBuffer(6));
    const tail = new DataView(new ArrayBuffer(14));
    head.setUint32(0, 0x02014b50, true);
    head.setUint16(4, 20, true);
    tail.setUint32(6, dir ? 0x10 : 0, true); // a folder
    tail.setUint32(10, offset, true);
    central.push(head.buffer, shared.buffer, tail.buffer, nameBytes);
    offset += 30 + nameBytes.length + bytes.length;
  }

  const centralSize = central.reduce((n, p) => n + p.byteLength, 0);
  if (offset + centralSize > 0xfffffffe) throw new Error("too big for a .zip (4 GB at most)");

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return [...parts, ...central, end.buffer];
}
