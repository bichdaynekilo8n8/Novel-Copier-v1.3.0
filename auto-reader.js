// Each opt-in lives only in session storage and applies to exactly one tab and Ncode.
// No timers, navigation or networking: browser events only notify us of pages the reader opens.
export function createAutoReader({
  parse, activePage, capture, saveChapter, selectChapter, clipboardText,
  copyInBackground, badge, isManualCopyInProgress
}) {
  const key = id => 'reader:' + id;
  const off = () => ({mode:'off', ncode:null, clipboard:false, count:0, lastNumber:null, error:'', note:''});
  const jobs = new Map();
  const manual = id => Boolean(isManualCopyInProgress?.(id));
  const invalid = 'Hãy mở lại tiện ích ở đúng tab và truyện cần lưu.';
  const moved = 'Đã rời truyện hoặc mất quyền truy cập. Mở lại đúng truyện để tiếp tục.';
  const messageOf = e => e?.message || 'Không thể tự lưu chương.';

  function validId(id) {
    if (!Number.isInteger(id) || id < 0) throw new Error('Mã tab không hợp lệ.');
  }

  async function status(id) {
    validId(id);
    const item = (await chrome.storage.session.get(key(id)))[key(id)];
    return {ok:true, ...(item || off())};
  }

  // Serialise writes per tab. Cancellation takes effect before awaiting the prior capture.
  function queue(id, operation, cancel = false) {
    const prior = jobs.get(id);
    if (cancel && prior) prior.token.cancelled = true;
    const token = cancel || !prior ? {cancelled:false} : prior.token;
    const job = {token};
    job.done = (prior?.done ?? Promise.resolve()).catch(() => {}).then(() => operation(token))
      .finally(() => { if (jobs.get(id) === job) jobs.delete(id); });
    jobs.set(id, job);
    return job.done;
  }

  async function record(id, state, quiet = false) {
    await chrome.storage.session.set({[key(id)]:state});
    if (!quiet && !manual(id)) {
      const [text, color] = state.error ? ['!', '#ab3547'] : state.mode === 'paused'
        ? ['II', '#71636a'] : [state.count ? String(Math.min(state.count, 9999)) : 'ON', '#16714d'];
      await badge(id, text, color, 'Novel Copier · ' + (state.error || state.note || 'Đang tự lưu'));
    }
    return state;
  }

  async function pause(id, state, error = '', quiet = false) {
    return record(id, {...state, mode:'paused', error, note:'Đã tạm dừng.'}, quiet);
  }

  async function read(id, state, token, {loading = false, url, quiet = false, force = false} = {}) {
    if (state.mode !== 'on' || token.cancelled) return state;
    let persisted = state;
    try {
      if (url !== undefined && parse(url)?.ncode !== state.ncode) return pause(id, state, moved, quiet);
      const tab = await chrome.tabs.get(id);
      if (loading || tab.status === 'loading' || tab.pendingUrl && tab.pendingUrl !== tab.url) return state;
      if (parse(tab.url)?.ncode !== state.ncode) return pause(id, state, moved, quiet);
      if (!tab.active || token.cancelled) return state;
      const page = await activePage(id);
      if (page.ncode !== state.ncode) return pause(id, state, moved, quiet);
      if (!force && page.number && page.number === state.lastNumber && !state.error) return state;

      // The selected tab, URL and consent must still match at each side effect.
      async function current() {
        if (token.cancelled) return false;
        const a = await activePage(id).catch(() => null);
        return !token.cancelled && a?.url.href === page.url.href;
      }
      const result = await capture(id);
      if (!(await current())) return state;
      if (!result.ok) throw new Error(result.error);
      if (result.kind === 'index') {
        return record(id, {...state, error:'', note:'Đang chờ bạn mở chương trong tab này.'}, quiet);
      }
      const source = result.chapter;
      if (source?.ncode !== state.ncode || source.number !== (page.number ?? 1)) throw new Error(invalid);
      const {settings} = await chrome.storage.local.get('settings');
      const chapter = selectChapter(source, settings || {});
      quiet ||= manual(id);
      if (!(await current())) return state;
      const saved = await saveChapter(chapter, result.tocCount);
      const number = chapter.number;
      persisted = {...state, lastNumber:number, error:'', count:state.count + (saved.created ? 1 : 0),
        note:saved.created ? 'Đã lưu chương ' + number + '.' : 'Đã có chương ' + number + ', không ghi đè.'};
      if (saved.created && state.clipboard && !quiet && await current() && !manual(id)) {
        const text = clipboardText(chapter);
        try {
          if (!text.trim() || text.length > 8_388_608) throw new Error('Nội dung không phù hợp để sao chép.');
          await copyInBackground(text);
          persisted.note = 'Đã lưu và sao chép chương ' + number + '.';
        } catch (e) {
          persisted.error = persisted.note + ' ' + messageOf(e);
        }
      }
      return record(id, persisted, quiet || token.cancelled);
    } catch (e) {
      if (token.cancelled) return persisted;
      const tab = await chrome.tabs.get(id).catch(() => null);
      if (!tab || !tab.active || tab.status === 'loading') return persisted;
      return pause(id, persisted, messageOf(e), quiet);
    }
  }

  async function configure({tabId:id, ncode, action, clipboard}) {
    validId(id);
    if (!['start','resume','pause','stop','clipboard'].includes(action)) throw new Error(invalid);
    return queue(id, async token => {
      const old = await status(id);
      if (action === 'stop') {
        await chrome.storage.session.remove(key(id));
        if (!manual(id)) await badge(id, '', '#5634ac', 'Novel Copier');
        return {ok:true, ...off()};
      }
      if (action === 'pause') return old.mode === 'off' ? old : pause(id, old);
      const page = await activePage(id);
      if (page.ncode !== ncode) throw new Error(invalid);
      if (action !== 'start' && (old.ncode !== ncode || old.mode === 'off')) throw new Error(invalid);
      if (action === 'clipboard') {
        if (typeof clipboard !== 'boolean') throw new Error(invalid);
        return record(id, {...old, clipboard});
      }
      const base = old.ncode === ncode ? old : off();
      const state = await record(id, {ok:true, ...base, ncode, mode:'on', note:'Đang chờ chương…',
        clipboard:action === 'resume' && clipboard === undefined ? base.clipboard : clipboard === true, error:''});
      return read(id, state, token, {force:true, quiet:manual(id)});
    }, true);
  }

  function event(id, options, cancel = false) {
    const quiet = manual(id);
    return queue(id, async token => {
      const state = await status(id);
      if (state.mode === 'on') await read(id, state, token, {...options, quiet});
    }, cancel).catch(() => badge(id, '!', '#ab3547', 'Novel Copier · Không đọc hoặc ghi được trạng thái tự lưu.'));
  }

  return {
    status, configure,
    updated(id, change) {
      if (change.status || change.url !== undefined) {
        return event(id, {url:change.url, loading:change.status === 'loading'},
          change.status === 'loading' || change.url !== undefined);
      }
    },
    activated({tabId}) { return event(tabId, {}); },
    removed(id) {
      return queue(id, () => chrome.storage.session.remove(key(id)), true).catch(() => {});
    }
  };
}

