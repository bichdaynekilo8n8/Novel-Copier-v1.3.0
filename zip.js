import { exportText, safeFilename } from './formats.js';

// ZIP32, STORE: size and CRC are known per chapter, so no data descriptor or ZIP64 is needed.
const MAX_BYTES = 128 * 1024 * 1024;
const MAX_ENTRIES = 25_000;
const ENCODER = new TextEncoder();
const TOO_LARGE = 'Tệp ZIP vượt 128 MiB. Hãy xuất từng chương.';
const CHANGED = 'Thư viện đã thay đổi. Hãy tải lại rồi thử xuất ZIP lần nữa.';

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0);
  }
  return value;
});

function checksum(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function fileHeaders(name, body, offset, date) {
  const local = new Uint8Array(30 + name.length);
  const file = new DataView(local.buffer);
  file.setUint32(0, 0x04034b50, true);
  file.setUint16(4, 20, true);
  file.setUint16(6, 0x0800, true); // UTF-8 filename
  file.setUint16(8, 0, true);      // STORE
  file.setUint16(10, (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), true);
  file.setUint16(12, ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(), true);
  file.setUint32(14, checksum(body), true);
  file.setUint32(18, body.length, true);
  file.setUint32(22, body.length, true);
  file.setUint16(26, name.length, true);
  local.set(name, 30);

  const central = new Uint8Array(46 + name.length);
  const entry = new DataView(central.buffer);
  entry.setUint32(0, 0x02014b50, true);
  entry.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  entry.setUint32(42, offset, true);
  central.set(name, 46);
  return { local, central };
}

function endRecord(count, directorySize, offset) {
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return end;
}

// Read one chapter at a time, never the whole book in a single message.
export async function markdownZip(title, rows, readChapter, onProgress) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Chưa có chương để xuất ZIP.');
  if (rows.length > MAX_ENTRIES) throw new Error('Một tệp ZIP chứa tối đa 25.000 chương.');
  const ordered = [...rows].sort((a, b) => a.number - b.number);
  const ncode = ordered[0].ncode;
  let minSize = 22;
  for (const [index, row] of ordered.entries()) {
    if (row.ncode !== ncode || !Number.isSafeInteger(row.number) || row.number < 1 ||
        row.number > 99_999_999 || ordered[index - 1]?.number === row.number) {
      throw new Error('Số chương bị trùng hoặc danh sách chương không hợp lệ.');
    }
    minSize += 76 + (row.chars || 0);
  }
  if (minSize > MAX_BYTES) throw new Error(TOO_LARGE);

  const width = Math.max(3, String(ordered.at(-1).number).length);
  const date = new Date();
  const files = [], directory = [];
  let offset = 0, directorySize = 0;
  for (const row of ordered) {
    const chapter = await readChapter(row.number);
    if (!chapter || chapter.ncode !== ncode || chapter.number !== row.number ||
        chapter.title !== row.title || chapter.updatedAt !== row.updatedAt ||
        (chapter.novelTitle && chapter.novelTitle !== title)) {
      throw new Error(CHANGED);
    }
    if (typeof chapter.body !== 'string' || !chapter.body.trim()) {
      throw new Error('Chương ' + row.number + ' không có nội dung.');
    }
    const index = String(row.number).padStart(width, '0');
    const name = ENCODER.encode(safeFilename(index + ' - ' + chapter.title) + '.md');
    const body = ENCODER.encode(exportText('md', title, [chapter]).content);
    if (offset + directorySize + 76 + 2 * name.length + body.length + 22 > MAX_BYTES) {
      throw new Error(TOO_LARGE);
    }
    const { local, central } = fileHeaders(name, body, offset, date);
    files.push(new Blob([local, body]));
    directory.push(central);
    offset += local.length + body.length;
    directorySize += central.length;
    onProgress?.(files.length, ordered.length);
  }
  return new Blob([...files, ...directory, endRecord(files.length, directorySize, offset)], {
    type: 'application/zip'
  });
}
