const key = tabId => 'range:' + tabId;
const count = value => Number.isSafeInteger(value) && value > 0;
const off = {mode:'off', ncode:null, first:null, last:null, total:null, added:0, skipped:0, error:''};
const cancelled = Symbol('cancelled');

export function createRangeReader({
  storage, parse, activePage, capture, selectChapter, saveChapter, setBadge, navigate,
  waitForTarget, beforeStart, delay
}) {
  // One active range session at a time. No persistent permissions or background fetch.
  let job;
  const validTab = id => {
    if (!Number.isInteger(id) || id < 0) throw new Error('Không có tab đang mở.');
  };
  const write = async (state, tabId) => {
    await storage.set({[key(tabId)]:state});
    const saved = state.added + state.skipped;
    const badges = {running:[saved ? String(Math.min(saved,9999)) : '…','#3656a6'],
      done:['✓','#16714d'], stopped:['II','#71636a'], error:['!','#ab3547']};
    const [mark,color] = badges[state.mode];
    await setBadge(tabId,mark,color,'Novel Copier · '+(state.error || saved+' tập trong khoảng đã chọn'));
  };

  async function status(tabId) {
    validTab(tabId);
    const saved = (await storage.get(key(tabId)))[key(tabId)] || off;
    // After a browser worker restart, require a fresh click rather than silently resuming.
    if (saved.mode === 'running' && job?.tabId !== tabId) {
      return {ok:true,...saved,mode:'stopped',error:'Phiên đã gián đoạn. Mở tập kế tiếp rồi bấm lưu lại.'};
    }
    return {ok:true,...saved};
  }
  const still = async (j, at) => {
    if (j.cancel) throw cancelled;
    const page = await activePage(j.tabId);
    if (j.cancel) throw cancelled;
    if (page.url.href !== at) throw new Error('Bạn đã đổi trang. Đã dừng để không lưu nhầm tập.');
    return page;
  };

  async function process(j, state, page, preferences) {
    let expected = page.number ?? 1;
    let url = page.url.href;
    try {
      while (true) {
        await still(j,url);
        const snapshot = await capture(j.tabId);
        if (!snapshot.ok) throw new Error(snapshot.error || 'Trang lỗi hoặc không nhận diện được tập.');
        const chapter = snapshot.chapter;
        if (snapshot.kind !== 'chapter' || chapter?.ncode !== state.ncode || chapter.number !== expected) {
          throw new Error('Trang không khớp truyện hoặc số tập đang lưu.');
        }
        if (count(snapshot.tocCount)) state.total = snapshot.tocCount;
        if (state.total !== null && state.total < expected) throw new Error('Số tập không khớp mục lục.');
        const next = chapter.nextUrl ? parse(chapter.nextUrl) : null;
        await still(j,url);
        const saved = await saveChapter(selectChapter(chapter,preferences),snapshot.tocCount);
        state = {...state,last:expected,added:state.added+Number(Boolean(saved.created)),
          skipped:state.skipped+Number(!saved.created)};
        if (j.cancel) throw cancelled;
        if (!chapter.nextUrl) {
          if (state.total === expected || (page.number === null && expected === 1)) break;
          throw new Error('Không tìm thấy liên kết tập sau và chưa xác nhận được đây là tập cuối.');
        }
        if (!next || next.ncode !== state.ncode || next.number !== expected+1 ||
            next.url.search || next.url.hash || (state.total !== null && next.number > state.total)) {
          throw new Error('Liên kết tập sau không hợp lệ hoặc bị nhảy số. Đã giữ các tập đã lưu.');
        }
        if (state.added+state.skipped >= 25000) throw new Error('Đã chạm giới hạn 25.000 tập cho một phiên.');
        await write(state,j.tabId);
        await delay(2200);
        await still(j,url);
        await navigate(j.tabId,next.url.href);
        await waitForTarget(j.tabId,url,next.url.href,() => j.cancel);
        ++expected;
        url = next.url.href;
      }
      await write({...state,mode:'done'},j.tabId);
    } catch (error) {
      const msg = error?.name === 'QuotaExceededError' ? 'Bộ nhớ không đủ. Các tập đã lưu vẫn được giữ.' :
        error?.message || 'Không thể lưu tiếp.';
      if (!j.closed) await write({...state,mode:j.cancel || error === cancelled ? 'stopped' : 'error',
        error:j.cancel ? '' : msg},j.tabId);
    }
  }

  async function start({tabId,fromUrl,preferences}) {
    validTab(tabId);
    if (job) throw new Error('Đang có phiên lưu. Hãy dừng phiên đó trước.');
    const j = {tabId,cancel:false,closed:false,done:null};
    job = j;
    try {
      const from = parse(fromUrl);
      const page = await activePage(tabId);
      if (!from || from.ncode !== page.ncode || from.number !== page.number) {
        throw new Error('Trang đã thay đổi. Mở lại tiện ích ở tập cần bắt đầu.');
      }
      await beforeStart(tabId);
      if (j.cancel) throw new Error('Phiên lưu đã dừng.');
      const state = {...off,mode:'running',ncode:page.ncode,first:page.number ?? 1};
      await write(state,tabId);
      j.done = process(j,state,page,preferences || {}).catch(() => {}).finally(() => {
        if (job === j) job = null;
      });
      return {ok:true,...state};
    } catch (error) {
      if (job === j) job = null;
      throw error;
    }
  }

  async function stop(tabId) {
    validTab(tabId);
    if (job?.tabId === tabId) {
      const j = job;
      j.cancel = true;
      await j.done;
    }
    return status(tabId);
  }
  async function removed(tabId) {
    if (job?.tabId === tabId) {
      const j = job;
      j.closed = j.cancel = true;
      await j.done;
    }
    await storage.remove(key(tabId));
  }
  return {start,stop,status,removed,busy:tabId => job?.tabId === tabId};
}
