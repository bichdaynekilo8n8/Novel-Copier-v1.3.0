import * as db from './db.js';
import {selectChapter,clipboardText} from './capture-text.js';
import {createAutoReader} from './auto-reader.js';
import {createRangeReader} from './range-reader.js';

const host = 'https://ncode.syosetu.com';
const denied = 'Chỉ hỗ trợ trang truyện trên ncode.syosetu.com.';
const changed = 'Trang đã thay đổi. Mở lại tiện ích để nhận diện lại.';
const pathname = /^\/(n\d{4}[a-z]{1,2})(?:\/(\d{1,8}))?\/?$/i;
const operations = new Set(['capture', 'navigate', 'nextCopy', 'autoStatus', 'autoConfigure', 'rangeStart', 'rangeStop', 'rangeStatus', 'save', 'stats', 'listBooks', 'listChapters', 'getChapter',
  'updateBook', 'updateChapter', 'deleteChapter', 'deleteBook', 'backup', 'restore']);

function parse(value) {
  try {
    const url = new URL(value);
    if (url.origin !== host || url.username || url.password) return null;
    const match = pathname.exec(url.pathname);
    if (!match) return null;
    const num = match[2] === undefined ? null : Number(match[2]);
    if (num !== null && (!Number.isSafeInteger(num) || num < 1)) return null;
    return {url, ncode: match[1].toLowerCase(), number: num};
  } catch { return null; }
}

async function activePage(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Không tìm thấy tab đang hoạt động.');
  let tab;
  try { tab = await chrome.tabs.get(tabId); }
  catch { throw new Error('Tab đã đóng hoặc không còn truy cập được.'); }
  if (!tab.active) throw new Error(changed);
  const page = parse(tab.url);
  if (!page || tab.pendingUrl && tab.pendingUrl !== tab.url) throw new Error(page ? changed : denied);
  return page;
}

function canonicalNext(from, value) {
  const dest = parse(value);
  if (!dest || dest.ncode !== from.ncode || dest.number === null || dest.number === from.number ||
      dest.url.search || dest.url.hash) return '';
  return dest.url.href;
}

async function capture(tabId) {
  const before = await activePage(tabId);
  let results;
  try {
    results = await chrome.scripting.executeScript({target: {tabId, frameIds: [0]}, files: ['content.js']});
  } catch { throw new Error('Không đọc được trang. Tải lại trang rồi thử lại.'); }
  const after = await activePage(tabId);
  const snapshot = results?.[0]?.result;
  if (before.url.href !== after.url.href) throw new Error(changed);
  if (!snapshot?.ok) return {ok:false, error:snapshot?.error || 'Không tìm thấy nội dung chương.'};
  if (snapshot.kind === 'chapter') {
    const page = parse(snapshot.chapter?.url);
    const single = after.number === null && snapshot.chapter.number === 1 && (page?.number === null || page?.number === 1);
    if (!page || page.ncode !== after.ncode || (page.number !== after.number && !single)) throw new Error(changed);
  } else if (snapshot.kind !== 'index' || snapshot.ncode !== after.ncode || after.number !== null) {
    throw new Error(changed);
  }
  return snapshot;
}

async function navigate({tabId, fromUrl, url}) {
  const from = await activePage(tabId);
  const source = parse(fromUrl);
  if (!source || from.ncode !== source.ncode || from.number !== source.number || from.url.search !== source.url.search) throw new Error(changed);
  // Re-read the current DOM; never guess chapter URLs or trust a destination not linked on the page.
  const captured = await capture(tabId);
  if (!captured.ok) throw new Error(captured.error);
  const target = canonicalNext(from, url);
  const evidence = captured.kind === 'index' ? captured.chapters.map(row => row.url) :
    [captured.chapter.previousUrl, captured.chapter.nextUrl];
  const links = evidence.map(link => canonicalNext(from, link));
  if (!target || !links.includes(target)) throw new Error('Chương này không có liên kết điều hướng phù hợp.');
  await chrome.tabs.update(tabId, {url:target});
  return {ok:true};
}

let nextInProgress = null;
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));

async function badge(tabId,text,color,title) {
  try {
    await Promise.all([
      chrome.action.setBadgeText({tabId,text}),
      chrome.action.setBadgeBackgroundColor({tabId,color}),
      chrome.action.setTitle({tabId,title})
    ]);
  } catch { /* Tab may have been closed; never interrupt the requested copy. */ }
}

async function waitForTarget(tabId,source,target,isCancelled=()=>false) {
  const until = Date.now()+16000;
  while (Date.now()<until) {
    if (isCancelled()) throw new Error('Đã dừng.');
    let tab;
    try {tab=await chrome.tabs.get(tabId);} catch {throw new Error('Tab đã đóng trước khi sao chép.');}
    const page = parse(tab.url);
    const pending = tab.pendingUrl ? parse(tab.pendingUrl) : null;
    if (!tab.active || (!page && pending?.url.href !== target) || (tab.pendingUrl && pending?.url.href!==target) ||
        page && ![source,target].includes(page.url.href)) throw new Error(changed);
    if (page?.url.href===target && tab.status==='complete' && (!tab.pendingUrl || pending?.url.href===target)) return;
    await pause(160);
  }
  throw new Error('Tập tiếp theo chưa tải xong. Khi trang mở, bấm Sao chép trong tiện ích.');
}

async function copyInBackground(text) {
  if (typeof navigator.clipboard?.writeText === 'function') {
    try {await navigator.clipboard.writeText(text);return;} catch { /* Use the compatibility path. */ }
  }
  if (!chrome.offscreen) throw new Error('Chrome không hỗ trợ sao chép nền. Hãy bấm Sao chép trong tiện ích.');
  const url=chrome.runtime.getURL('clipboard.html');
  let exists=false;
  if (typeof chrome.runtime.getContexts==='function') {
    const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT'],documentUrls:[url]});
    exists=contexts.length>0;
  } else if (typeof chrome.offscreen.hasDocument==='function') {
    exists=await chrome.offscreen.hasDocument();
  } else if (typeof globalThis.clients?.matchAll==='function') {
    exists=(await globalThis.clients.matchAll()).some(client=>client.url===url);
  }
  if (!exists) await chrome.offscreen.createDocument({
    url:'clipboard.html',reasons:['CLIPBOARD'],justification:'Copy the chapter selected by the user after the popup closes.'
  });
  try {
    const copied=await chrome.runtime.sendMessage({target:'novel-clipboard',text});
    if (!copied?.ok) throw new Error('Không ghi được vào clipboard. Hãy bấm Sao chép trong tiện ích.');
  } finally {
    try {await chrome.offscreen.closeDocument();} catch { /* Document already closed. */ }
  }
}

async function nextCopy({tabId,fromUrl,preferences}) {
  if (nextInProgress !== null) throw new Error('Một tập đang được mở. Đợi thao tác này xong rồi bấm tiếp.');
  nextInProgress=tabId;
  try {
    const from=await activePage(tabId);
    const expected=parse(fromUrl);
    if (!expected || expected.ncode!==from.ncode || expected.number!==from.number) throw new Error(changed);
    await badge(tabId,'…','#6650a4','Novel Copier · Đang mở tập tiếp theo');
    const current=await capture(tabId);
    if (!current.ok) throw new Error(current.error);
    const next=current.kind==='chapter' ? canonicalNext(from,current.chapter.nextUrl) : '';
    if (!next) throw new Error('Không tìm thấy tập tiếp theo.');
    if ((await activePage(tabId)).url.href!==from.url.href) throw new Error(changed);
    await chrome.tabs.update(tabId,{url:next});
    await waitForTarget(tabId,from.url.href,next);
    const result=await capture(tabId);
    if (!result.ok) throw new Error(result.error);
    if (result.kind!=='chapter' || result.chapter.number!==parse(next).number ||
        (await activePage(tabId)).url.href!==next) throw new Error(changed);
    const text=clipboardText(selectChapter(result.chapter,preferences || {}));
    if (!text.trim() || text.length>8_388_608) throw new Error('Không có nội dung phù hợp để sao chép.');
    await copyInBackground(text);
    await badge(tabId,'✓','#16714d','Novel Copier · Đã sao chép tập '+result.chapter.number);
    return {ok:true,number:result.chapter.number};
  } catch(e) {
    if (Number.isInteger(tabId)) await badge(tabId,'!','#ab3547','Novel Copier · '+(e.message || 'Không sao chép được'));
    throw e;
  } finally {nextInProgress=null;}
}

const autoReader = createAutoReader({
  parse, activePage, capture, saveChapter:db.saveChapter, selectChapter, clipboardText, copyInBackground, badge,
  isManualCopyInProgress: () => nextInProgress !== null
});
const range = createRangeReader({
  storage:chrome.storage.session, parse, activePage, capture, selectChapter, saveChapter:db.saveChapter,
  setBadge:badge, navigate:(tabId,url) => chrome.tabs.update(tabId,{url}),
  waitForTarget, delay:pause,
  async beforeStart(tabId) {
    if(nextInProgress !== null) throw new Error('Đang sao chép tập khác. Hãy thử lại sau.');
    if((await autoReader.status(tabId)).mode === 'on') await autoReader.configure({tabId,action:'pause'});
  }
});
const beginEvent = handler => (...args) => {
  Promise.resolve().then(() => handler(...args)).catch(() => { /* State can be gone if the tab closed. */ });
};
chrome.tabs.onUpdated?.addListener(beginEvent(autoReader.updated));
chrome.tabs.onActivated?.addListener(beginEvent(autoReader.activated));
chrome.tabs.onRemoved?.addListener(beginEvent(async id => {
  await Promise.all([autoReader.removed(id),range.removed(id)]);
}));

async function run(m) {
  if (range.busy(m.tabId) && ['navigate','nextCopy','autoConfigure'].includes(m.type)) {
    throw new Error('Đang tự lưu đến hết. Bấm Dừng trước khi đổi chế độ.');
  }
  switch (m.type) {
    case 'capture': return capture(m.tabId);
    case 'navigate': return navigate(m);
    case 'nextCopy': return nextCopy(m);
    case 'autoStatus': return autoReader.status(m.tabId);
    case 'autoConfigure': return autoReader.configure(m);
    case 'rangeStart': return range.start(m);
    case 'rangeStop': return range.stop(m.tabId);
    case 'rangeStatus': return range.status(m.tabId);
    case 'stats': return {ok:true, ...await db.stats(m.ncode,m.number)};
    case 'save': return {ok:true, ...await db.saveChapter(m.chapter,m.tocCount)};
    case 'listBooks': return {ok:true, data:await db.listBooks()};
    case 'listChapters': return {ok:true, data:await db.listChapters(m.ncode)};
    case 'getChapter': return {ok:true, data:await db.getChapter(m.ncode,m.number)};
    case 'updateBook': return {ok:true, data:await db.updateBook(m.ncode,m.title)};
    case 'updateChapter': return {ok:true, data:await db.updateChapter(m.ncode,m.number,m.patch)};
    case 'deleteChapter': return {ok:true, data:await db.deleteChapter(m.ncode,m.number)};
    case 'deleteBook': return {ok:true, data:await db.deleteBook(m.ncode)};
    case 'backup': return {ok:true, data:await db.backup()};
    case 'restore': return {ok:true, data:await db.restore(m.data)};
    default: throw new Error('Thao tác không hợp lệ.');
  }
}

const allowedViews = new Set(['popup.html','library.html'].map(path => chrome.runtime.getURL(path)));
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !allowedViews.has(sender.url?.split(/[?#]/, 1)[0]) ||
      !message || !operations.has(message.type)) return false;
  run(message).then(respond, error => respond({ok:false,error: error?.name === 'QuotaExceededError'
    ? 'Bộ nhớ không đủ. Hãy sao lưu và dọn bớt các chương không cần.' :
    error?.message || 'Thao tác không hoàn tất.'}));
  return true;
});
