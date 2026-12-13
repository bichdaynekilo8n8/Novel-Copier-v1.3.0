import {selectChapter,clipboardText} from './capture-text.js';

const $ = id => document.getElementById(id);
let tabId, snapshot, auto, range;
let busy = false;
const controls = ['includePreface', 'includeAfterword', 'furigana', 'theme'];

function status(message, level = '') {
  $('status').textContent = message;
  $('status').dataset.level = level;
}

async function send(message) {
  let response;
  try { response = await chrome.runtime.sendMessage(message); }
  catch { throw new Error('Không kết nối được tiện ích. Đóng rồi mở lại để thử lại.'); }
  if (!response?.ok) throw new Error(response?.error || 'Không thực hiện được thao tác này.');
  return response;
}

function lock(value) {
  busy = value;
  $('main').setAttribute('aria-busy', String(value));
  for (const el of document.querySelectorAll('button, select, input')) el.disabled = value;
  if (!busy) {
    autoControls();
    $('previous').disabled = !snapshot?.chapter?.previousUrl;
    $('next').disabled = !snapshot?.chapter?.nextUrl;
    $('nextCopy').disabled = !snapshot?.chapter?.nextUrl;
    rangeControls();
  }
}

async function run(task) {
  if (busy) return;
  lock(true);
  try { await task(); }
  catch (error) { status(error.message || 'Không hoàn tất được thao tác.', 'error'); }
  finally { lock(false); }
}

function applySettings(settings = {}) {
  const theme = ['dark','light','system'].includes(settings.theme) ? settings.theme : 'system';
  $('theme').value = theme;
  document.documentElement.dataset.theme = theme;
  $('includePreface').checked = settings.includePreface === true;
  $('includeAfterword').checked = settings.includeAfterword === true;
  $('furigana').value = settings.furigana === 'keep' ? 'keep' : 'remove';
}

function selection() {
  return {
    furigana:$('furigana').value,
    includePreface:$('includePreface').checked,
    includeAfterword:$('includeAfterword').checked
  };
}
function selectedChapter() {
  return selectChapter(snapshot.chapter,selection());
}

function preview() {
  if (!snapshot?.chapter) return;
  const text = clipboardText(selectedChapter());
  $('preview').textContent = text;
  $('length').textContent = text.split('\n').length.toLocaleString('vi-VN') + ' dòng';
}

for (const key of controls) {
  $(key).addEventListener('change', () => run(async () => {
    const settings = {
      theme:$('theme').value,
      includePreface:$('includePreface').checked,
      includeAfterword:$('includeAfterword').checked,
      furigana:$('furigana').value
    };
    applySettings(settings);
    if (key !== 'theme') preview();
    try { await chrome.storage.local.set({settings}); }
    catch { throw new Error('Không lưu được tùy chọn. Thay đổi chỉ áp dụng cho lần này.'); }
    if (snapshot) status('Đã lưu tùy chọn.', 'ok');
  }));
}

function stats({count, exists, knownTotal}) {
  const total = snapshot.tocCount || knownTotal;
  const hasTotal = total && total >= count;
  $('saved').textContent = 'Đã lưu ' + count + (hasTotal ? ' / ' + total : '') + ' chương';
  $('exists').hidden = !exists;
  $('progress').hidden = !hasTotal;
  if (hasTotal) {
    $('progress').max = total;
    $('progress').value = count;
  }
}

function navigate(url) {
  return run(async () => {
    status('Đang mở chương…');
    await send({type:'navigate', tabId, fromUrl:snapshot.chapter?.url || snapshot.url, url});
    window.close();
  });
}

function heading(id, text) {
  $(id).textContent = text;
  $(id).title = text;
}

function renderIndex() {
  const list = document.createDocumentFragment();
  for (const item of snapshot.chapters) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    const position = document.createElement('b');
    position.textContent = item.number;
    const title = document.createElement('span');
    title.lang = 'ja';
    title.textContent = item.title;
    button.append(position, title);
    button.disabled = busy;
    button.addEventListener('click', () => navigate(item.url));
    row.append(button);
    list.append(row);
  }
  $('indexHeading').textContent = 'Mục lục · ' + snapshot.chapters.length + ' chương trên trang này';
  $('chapters').replaceChildren(list);
}

function bookCode() {
  return snapshot?.chapter?.ncode || snapshot?.ncode;
}

function autoControls() {
  if (!auto) return;
  const mismatch = auto.ncode && auto.ncode !== bookCode();
  $('autoToggle').disabled = busy || (!bookCode() && auto.mode !== 'on');
  $('autoClipboard').disabled = busy || !bookCode() || Boolean(mismatch);
}

function renderAuto(state) {
  auto = state;
  const enabled = state.mode === 'on';
  const paused = state.mode === 'paused';
  const mismatch = state.ncode && state.ncode !== bookCode();
  $('autoPanel').hidden = !snapshot && state.mode === 'off';
  $('autoSummary').textContent = state.mode === 'off' ? 'Tự lưu khi đọc' :
    (enabled ? 'Tự lưu · ' : 'Tạm dừng · ') + state.count + ' mới';
  $('autoStop').hidden = state.mode === 'off';
  $('autoToggle').textContent = enabled ? 'Tạm dừng' : paused && !mismatch ? 'Tiếp tục' : 'Bật';
  $('autoClipboard').checked = !mismatch && state.clipboard === true;
  $('autoFeedback').dataset.level = state.error ? 'error' : '';
  $('autoFeedback').textContent = mismatch && bookCode() ?
    'Phiên ' + state.ncode.toUpperCase() + ' đã dừng. Bấm Bật để lưu truyện này.' :
    state.error || state.note || 'Lưu chương hiện tại và các chương bạn mở ở tab này.';
  autoControls();
}

async function refreshAuto() {
  try { renderAuto(await send({type:'autoStatus', tabId})); }
  catch (error) {
    $('autoPanel').hidden = true;
    if (snapshot) status(error.message, 'error');
  }
}

function configureAuto(action) {
  return run(async () => {
    const clipboard = $('autoClipboard').checked;
    try {
      const reply = await send({type:'autoConfigure', tabId, ncode:bookCode(), action, clipboard});
      renderAuto(reply);
      if (snapshot) stats(await send({type:'stats', ncode:bookCode(), number:snapshot.chapter?.number}));
      const summary = action === 'stop' ? 'Đã tắt tự lưu ở tab này.' :
        reply.mode === 'paused' ? 'Tự lưu đang tạm dừng.' :
        reply.clipboard ? 'Tự lưu và chép chương mới vào clipboard.' : 'Tự lưu ở tab này. Không đổi clipboard.';
      status(summary, reply.error ? 'error' : 'ok');
    } catch (error) {
      await refreshAuto();
      throw error;
    }
  });
}

$('autoToggle').addEventListener('click', () => configureAuto(auto.mode === 'on' ? 'pause' :
  auto.mode === 'paused' && auto.ncode === bookCode() ? 'resume' : 'start'));
$('autoStop').addEventListener('click', () => configureAuto('stop'));
$('autoClipboard').addEventListener('change', () => {
  if (auto.mode !== 'off') configureAuto('clipboard');
  else $('autoFeedback').textContent = $('autoClipboard').checked ?
    'Khi bật, mỗi chương mới lưu sẽ thay nội dung clipboard.' :
    'Lưu chương hiện tại và các chương bạn mở ở tab này.';
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'session' && !busy && changes['reader:' + tabId]) {
    run(async () => {
      await refreshAuto();
      if (snapshot) stats(await send({type:'stats', ncode:bookCode(), number:snapshot.chapter?.number}));
    });
  }
});

function rangeControls() {
  const running = range?.mode === 'running';
  $('rangeStart').hidden = !snapshot?.chapter || running;
  $('rangeStop').hidden = !running;
  $('rangeZip').hidden = running || !range?.last;
  $('rangePanel').hidden = !snapshot?.chapter && (!range || range.mode === 'off');
  $('rangeStart').disabled = busy;
  $('rangeStop').disabled = busy;
  $('rangeZip').disabled = busy;
  if (running) {
    for (const id of ['previous','next','nextCopy','autoToggle','autoStop','autoClipboard']) $(id).disabled = true;
  }
}
function renderRange(state) {
  range = state;
  const visited = state.added + state.skipped;
  const target = state.total ? '/' + (state.total - state.first + 1) : '';
  const summary = visited + target + ' tập · ' + state.added + ' mới, ' + state.skipped + ' đã có.';
  $('rangeFeedback').textContent = state.mode === 'off' ? '' :
    (state.mode === 'done' ? 'Đã đến tập cuối. ' : state.mode === 'running' ? 'Đang lưu… ' : 'Đã dừng. ') +
    summary + (state.error ? ' ' + state.error : '');
  rangeControls();
}
let rangeReading = false;
async function refreshRange(reloadAfter = false) {
  if (!Number.isInteger(tabId) || rangeReading) return;
  rangeReading = true;
  let finished = false;
  try {
    const state = await send({type:'rangeStatus',tabId});
    finished = range?.mode === 'running' && state.mode !== 'running';
    renderRange(state);
  } finally { rangeReading = false; }
  if (reloadAfter && finished && !busy) await run(capture);
}
$('rangeStart').addEventListener('click', () => run(async () => {
  if (!snapshot?.chapter) return;
  renderRange(await send({type:'rangeStart', tabId,fromUrl:snapshot.chapter.url,preferences:selection()}));
  await refreshAuto();
}));
$('rangeStop').addEventListener('click', () => run(async () => {
  renderRange(await send({type:'rangeStop',tabId}));
  try { await capture(); } catch { /* Preserve the stopped range even on an error page. */ }
}));
$('rangeZip').addEventListener('click', () => run(async () => {
  if (!range?.last) return;
  const url = new URL(chrome.runtime.getURL('library.html'));
  url.search = new URLSearchParams({ncode:range.ncode, from:range.first, to:range.last});
  await chrome.tabs.create({url:url.href});
  window.close();
}));
const rangePoll = setInterval(() => {
  if (!busy && Number.isInteger(tabId)) refreshRange(true).catch(() => {});
}, 750);
window.addEventListener('pagehide',() => clearInterval(rangePoll),{once:true});

async function capture() {
  snapshot = auto = null;
  $('autoPanel').hidden = true;
  status('Đang đọc trang…');
  for (const id of ['episode','story','chapter','index','next','nextCopy','previous','progress','exists']) $(id).hidden = true;
  for (const id of ['preview','chapters','saved']) $(id).replaceChildren();
  const [tab] = await chrome.tabs.query({active:true, currentWindow:true});
  if (!Number.isInteger(tab?.id)) throw new Error('Không có tab đang mở.');
  tabId = tab.id;
  await refreshRange();
  try { snapshot = await send({type:'capture', tabId}); }
  catch (error) { await refreshAuto(); throw error; }
  const {ncode, novelTitle, number, title} = snapshot.chapter || snapshot;
  $('ncode').textContent = ncode;
  heading('novelTitle', novelTitle);
  $('story').hidden = false;
  if (snapshot.kind === 'chapter') {
    for (const id of ['episode','chapter','next','nextCopy','previous']) $(id).hidden = false;
    $('number').textContent = 'Chương ' + number;
    heading('chapterTitle', title);
    preview();
    $('preview').scrollTop = 0;
    status('Sẵn sàng để sao chép hoặc lưu.');
  } else {
    snapshot.url = tab.url;
    $('index').hidden = false;
    renderIndex();
    status('Chọn chương để mở. Tiện ích chỉ đọc trang đang hiển thị.');
  }
  await refreshAuto();
  rangeControls();
  stats(await send({type:'stats', ncode, number}));
}

async function copy() {
  try { await navigator.clipboard.writeText($('preview').textContent); }
  catch { throw new Error('Không sao chép được. Hãy chọn văn bản trong ô xem trước.'); }
  return 'Đã sao chép.';
}

async function save() {
  const result = await send({type:'save', chapter:selectedChapter(), tocCount:snapshot.tocCount});
  stats({...result, exists:true});
  return result.created ? 'Đã lưu chương.' : 'Chương đã có trong thư viện, không ghi đè.';
}

function act(tasks) {
  return run(async () => {
    status(tasks.includes(save) ? 'Đang lưu chương…' : 'Đang sao chép…');
    const results = await Promise.allSettled(tasks.map(task => task()));
    const ok = results.every(r => r.status === 'fulfilled');
    status(results.map(r => r.status === 'fulfilled' ? r.value : r.reason.message).join(' '), ok ? 'ok' : 'error');
  });
}

$('copySave').addEventListener('click', () => act([copy,save]));
$('copy').addEventListener('click', () => act([copy]));
$('save').addEventListener('click', () => act([save]));
$('previous').addEventListener('click', () => navigate(snapshot.chapter.previousUrl));
$('next').addEventListener('click', () => navigate(snapshot.chapter.nextUrl));
$('nextCopy').addEventListener('click', () => run(async () => {
  if (!snapshot?.chapter?.nextUrl) return;
  status('Đang mở tập tiếp theo để sao chép…');
  const result = await send({type:'nextCopy',tabId,fromUrl:snapshot.chapter.url,preferences:selection()});
  try { await capture(); }
  catch { snapshot = null; $('chapter').hidden = true; }
  status('Đã sao chép tập '+result.number+'.','ok');
}));
$('refresh').addEventListener('click', () => run(capture));
$('library').addEventListener('click', () => run(async () => {
  const url = new URL(chrome.runtime.getURL('library.html'));
  if (snapshot) url.searchParams.set('ncode', snapshot.chapter?.ncode || snapshot.ncode);
  try { await chrome.tabs.create({url:url.href}); }
  catch { throw new Error('Không mở được thư viện. Vui lòng thử lại.'); }
  window.close();
}));

await run(async () => {
  let settings;
  try { ({settings} = await chrome.storage.local.get('settings')); }
  catch { settings = null; }
  applySettings(settings || {});
  await capture();
  if (settings === null) status('Không đọc được cấu hình, đang dùng tùy chọn mặc định.', 'error');
});
