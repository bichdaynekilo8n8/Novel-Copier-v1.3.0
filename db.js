// Keep text out of list/search queries. All mutations commit across the three stores together.
const STORES = ['books', 'chapters', 'texts'];
const MAX_TEXT = 8 * 1024 * 1024;
const MAX_ARCHIVE = 40 * 1024 * 1024;
const MAX_NUMBER = 99_999_999;
const ORIGIN = 'https://ncode.syosetu.com';
const now = () => new Date().toISOString();
let connection;

function openDB() {
  if (connection) return connection;
  const pending = new Promise((resolve, reject) => {
    const req = indexedDB.open('novel-copier', 1);
    let blocked = false;
    req.onupgradeneeded = () => {
      req.result.createObjectStore('books', { keyPath: 'ncode' });
      for (const name of ['chapters', 'texts']) {
        req.result.createObjectStore(name, { keyPath: ['ncode', 'number'] });
      }
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => {
      blocked = true;
      reject(new Error('Đóng các cửa sổ Novel Copier khác rồi thử lại.'));
    };
    req.onsuccess = () => {
      const db = req.result;
      if (blocked) return db.close();
      db.onclose = db.onversionchange = () => {
        db.close();
        if (connection === pending) connection = null;
      };
      resolve(db);
    };
  });
  connection = pending;
  pending.catch(() => { if (connection === pending) connection = null; });
  return pending;
}

function read(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(names, mode, operation) {
  const db = await openDB();
  const tx = db.transaction(names, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Giao dịch đã bị hủy.'));
  });
  try {
    const result = await operation(Object.fromEntries(names.map(k => [k, tx.objectStore(k)])));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* Already aborted by IndexedDB. */ }
    await done.catch(() => {});
    if (error.name === 'QuotaExceededError' || tx.error?.name === 'QuotaExceededError') {
      throw new Error('Không đủ dung lượng lưu trữ. Hãy giải phóng bộ nhớ rồi thử lại.');
    }
    throw error;
  }
}

const write = operation => run(STORES, 'readwrite', operation);
const rowsFor = n => IDBKeyRange.bound([n, 1], [n, MAX_NUMBER]);
const codeOf = n => {
  if (typeof n !== 'string' || !/^n\d{4}[a-z]{1,2}$/i.test(n)) throw new Error('Ncode không hợp lệ.');
  return n.toLowerCase();
};

function numberOf(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_NUMBER) {
    throw new Error('Số chương không hợp lệ.');
  }
  return value;
}

function titleOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) {
    throw new Error('Tiêu đề cần có từ 1 đến 2.048 ký tự.');
  }
  return value.trim();
}

function stamp(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'number' || (typeof value === 'string' && value.length <= 40)) {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) return date.toISOString();
  }
  throw new Error('Ngày lưu không hợp lệ.');
}

function urlOf(value, ncode, number, direction = 0) {
  if (direction && (value == null || value === '')) return null;
  const invalid = new Error('Địa chỉ chương không hợp lệ hoặc không cùng truyện.');
  if (typeof value !== 'string' || value.length > 4096) throw invalid;
  let url;
  try { url = new URL(value); } catch { throw invalid; }
  const match = /^\/(n\d{4}[a-z]{1,2})(?:\/(\d{1,8}))?\/?$/i.exec(url.pathname);
  if (url.origin !== ORIGIN || url.username || url.password || match?.[1].toLowerCase() !== ncode) {
    throw invalid;
  }
  if (!match[2]) {
    if (direction || number !== 1) throw invalid;
    return ORIGIN + '/' + ncode + '/';
  }
  const target = numberOf(Number(match[2]));
  if (Math.sign(target - number) !== direction) throw invalid;
  return ORIGIN + '/' + ncode + '/' + target + '/';
}

function textOf({ body, preface = '', afterword = '' }) {
  if ([body, preface, afterword].some(x => typeof x !== 'string') || !body.trim()) {
    throw new Error('Nội dung chương trống hoặc không hợp lệ.');
  }
  if (body.length + preface.length + afterword.length > MAX_TEXT) {
    throw new Error('Nội dung chương vượt quá 8.388.608 ký tự.');
  }
  return { body, preface, afterword };
}

function split(chapter) {
  if (!chapter || typeof chapter !== 'object') throw new Error('Dữ liệu chương không hợp lệ.');
  const ncode = codeOf(chapter.ncode);
  const number = numberOf(chapter.number);
  const capturedAt = stamp(chapter.capturedAt, now());
  const text = { ncode, number, ...textOf(chapter) };
  const meta = {
    ncode, number, title: titleOf(chapter.title), capturedAt,
    updatedAt: stamp(chapter.updatedAt, capturedAt),
    url: urlOf(chapter.url, ncode, number),
    previousUrl: urlOf(chapter.previousUrl, ncode, number, -1),
    nextUrl: urlOf(chapter.nextUrl, ncode, number, 1),
    chars: text.body.length
  };
  return { meta, text };
}

function totalFor(book, total, number) {
  const known = Math.max(book?.knownTotal || 0, total ? numberOf(total) : 0);
  return known >= Math.max(number, book?.lastNumber || 0) ? known : null;
}

export async function saveChapter(chapter, tocCount = chapter?.knownTotal) {
  const { meta, text } = split(chapter);
  const { ncode, number } = meta;
  const title = titleOf(chapter.novelTitle);
  return write(async ({ books, chapters, texts }) => {
    const [book, key] = await Promise.all([
      read(books.get(ncode)), read(chapters.getKey([ncode, number]))
    ]);
    const knownTotal = totalFor(book, tocCount, number);
    if (key) {
      if (book.knownTotal !== knownTotal) books.put({ ...book, knownTotal });
      return { created: false, count: book.count, knownTotal };
    }
    const count = (book?.count || 0) + 1;
    const lastNumber = Math.max(number, book?.lastNumber || 0);
    chapters.add(meta);
    texts.add(text);
    books.put({ ncode, title: book?.title ?? title, count, knownTotal, lastNumber, updatedAt: now() });
    return { created: true, count, knownTotal };
  });
}

export async function stats(ncode, number) {
  const n = codeOf(ncode);
  return run(['books', 'chapters'], 'readonly', async ({ books, chapters }) => {
    const [book, key] = await Promise.all([
      read(books.get(n)), number == null ? null : read(chapters.getKey([n, numberOf(number)]))
    ]);
    return { count: book?.count ?? 0, exists: Boolean(key), knownTotal: book?.knownTotal ?? null };
  });
}

export function listBooks() {
  return run(['books'], 'readonly', ({ books }) => read(books.getAll()));
}

export function listChapters(ncode) {
  return run(['chapters'], 'readonly', ({ chapters }) => read(chapters.getAll(rowsFor(codeOf(ncode)))));
}

export async function getChapter(ncode, number) {
  const key = [codeOf(ncode), numberOf(number)];
  return run(STORES, 'readonly', async ({ books, chapters, texts }) => {
    const [book, meta, text] = await Promise.all([
      read(books.get(key[0])), read(chapters.get(key)), read(texts.get(key))
    ]);
    return meta ? { ...meta, ...text, novelTitle: book.title } : null;
  });
}

function snapshot(ncode) {
  const range = ncode ? rowsFor(ncode) : undefined;
  return run(STORES, 'readonly', async ({ books, chapters, texts }) => {
    const [titles, rows, content] = await Promise.all([
      read(books.getAll(ncode)), read(chapters.getAll(range)), read(texts.getAll(range))
    ]);
    const names = new Map(titles.map(b => [b.ncode, b.title]));
    // Both getAll requests use the same compound primary key, range and snapshot.
    for (const [i, row] of rows.entries()) {
      if (row.ncode !== content[i]?.ncode || row.number !== content[i]?.number || !names.has(row.ncode)) {
        throw new Error('Thiếu dữ liệu chương. Hãy kiểm tra thư viện.');
      }
      Object.assign(row, content[i], { novelTitle: names.get(row.ncode) });
    }
    return { books: titles, chapters: rows };
  });
}

export async function getBookChapters(ncode) {
  return (await snapshot(codeOf(ncode))).chapters;
}

export async function updateBook(ncode, title) {
  const n = codeOf(ncode);
  return write(async ({ books }) => {
    const book = await read(books.get(n));
    if (!book) throw new Error('Truyện không còn trong thư viện.');
    book.title = titleOf(title);
    book.updatedAt = now();
    books.put(book);
    return book;
  });
}

export async function updateChapter(ncode, number, patch) {
  const key = [codeOf(ncode), numberOf(number)];
  if (!patch || !Object.keys(patch).length ||
      Object.keys(patch).some(k => !['title', 'body', 'preface', 'afterword'].includes(k))) {
    throw new Error('Chỉ có thể sửa tiêu đề và nội dung chương.');
  }
  return write(async ({ books, chapters, texts }) => {
    const [book, meta, text] = await Promise.all([
      read(books.get(key[0])), read(chapters.get(key)), read(texts.get(key))
    ]);
    if (!book || !meta || !text) throw new Error('Chương không còn trong thư viện.');
    if (Object.hasOwn(patch, 'title')) meta.title = titleOf(patch.title);
    Object.assign(text, textOf({ ...text, ...patch }));
    meta.chars = text.body.length;
    book.updatedAt = meta.updatedAt = now();
    chapters.put(meta);
    texts.put(text);
    books.put(book);
    return { ...meta, ...text, novelTitle: book.title };
  });
}

export async function deleteChapter(ncode, number) {
  const key = [codeOf(ncode), numberOf(number)];
  return write(async ({ books, chapters, texts }) => {
    const [book, found] = await Promise.all([read(books.get(key[0])), read(chapters.getKey(key))]);
    if (!found) return false;
    chapters.delete(key);
    texts.delete(key);
    book.count--;
    if (book.count) {
      if (key[1] === book.lastNumber) {
        const last = await read(chapters.openKeyCursor(rowsFor(key[0]), 'prev'));
        book.lastNumber = last.key[1];
      }
      books.put({ ...book, updatedAt: now() });
    } else books.delete(key[0]);
    return true;
  });
}

export async function deleteBook(ncode) {
  const n = codeOf(ncode);
  return write(async ({ books, chapters, texts }) => {
    const book = await read(books.get(n));
    if (!book) return false;
    books.delete(n);
    chapters.delete(rowsFor(n));
    texts.delete(rowsFor(n));
    return true;
  });
}

// Measure compact UTF-8 JSON a row at a time instead of creating a second archive in RAM.
function checkSize(data) {
  if (data.books.length > 25000 || data.chapters.length > 25000) {
    throw new Error('Bản sao lưu vượt quá 25.000 chương.');
  }
  const encoder = new TextEncoder();
  const size = item => encoder.encode(JSON.stringify(item)).length;
  let length = size({ ...data, books: [], chapters: [] });
  for (const rows of [data.books, data.chapters]) {
    length += Math.max(0, rows.length - 1);
    for (const row of rows) {
      length += size(row);
      if (length > MAX_ARCHIVE) break;
    }
  }
  if (length > MAX_ARCHIVE) throw new Error('Bản sao lưu JSON vượt giới hạn 40 MiB.');
}

export async function backup() {
  const data = { format: 'Novel Copier', version: 1, exportedAt: now(), ...await snapshot() };
  checkSize(data);
  return data;
}

export async function restore(data) {
  if (data?.format !== 'Novel Copier' || data.version !== 1 ||
      !Array.isArray(data.books) || !Array.isArray(data.chapters)) {
    throw new Error('Tệp không phải bản sao lưu Novel Copier phiên bản 1.');
  }
  checkSize(data);

  // Rebuild counts from validated rows; never trust stored keys, markup or counters.
  const incoming = new Map();
  for (const book of data.books) {
    const ncode = codeOf(book?.ncode);
    if (incoming.has(ncode)) throw new Error('Trùng Ncode trong danh sách truyện.');
    incoming.set(ncode, {
      ncode, title: titleOf(book.title), count: 0, lastNumber: 0,
      knownTotal: book.knownTotal == null ? null : numberOf(book.knownTotal),
      updatedAt: stamp(book.updatedAt, now())
    });
  }
  const seenBooks = new Set();
  const records = data.chapters.map(chapter => {
    const record = split(chapter);
    if (!incoming.has(record.meta.ncode)) throw new Error('Có chương không thuộc truyện nào trong tệp.');
    seenBooks.add(record.meta.ncode);
    return record;
  });
  if (seenBooks.size !== incoming.size) throw new Error('Tệp có truyện thiếu toàn bộ nội dung.');

  return write(async ({ books, chapters, texts }) => {
    const [titles, keys] = await Promise.all([read(books.getAll()), read(chapters.getAllKeys())]);
    const local = new Map(titles.map(b => [b.ncode, b]));
    const exists = new Set(keys.map(([n, i]) => n + ':' + i));
    const changed = new Set();
    let added = 0, booksAdded = 0;
    for (const { meta, text } of records) {
      const { ncode, number } = meta;
      const key = ncode + ':' + number;
      if (exists.has(key)) continue;
      exists.add(key);
      const source = incoming.get(ncode);
      if (!local.has(ncode)) {
        local.set(ncode, { ...source });
        booksAdded++;
      }
      const book = local.get(ncode);
      book.count++;
      book.lastNumber = Math.max(book.lastNumber, number);
      book.knownTotal = totalFor(book, source.knownTotal, number);
      if (meta.updatedAt > book.updatedAt) book.updatedAt = meta.updatedAt;
      chapters.add(meta);
      texts.add(text);
      changed.add(ncode);
      added++;
    }
    for (const n of changed) books.put(local.get(n));
    return { added, skipped: records.length - added, booksAdded };
  });
}
