// Executed once in the active tab's isolated world. No network or persistent page listeners.
(() => {
  'use strict';
  const origin = 'https://ncode.syosetu.com';
  const path = /^\/(n\d{4}[a-z]{1,2})(?:\/(\d{1,8}))?\/?$/i;
  const body = '.p-novel__text:not(.p-novel__text--preface):not(.p-novel__text--afterword)';
  const ignore = [
    'script','style','template','noscript','iframe','object','svg','canvas','audio','video',
    'nav','menu','aside','footer','form','button','[hidden]','[aria-hidden="true"]',
    '[role="navigation"]','[role="advertisement"]','[role="menu"]','[data-ad]',
    '.ad','.ads','.advertisement','.c-ad','.c-pager','.comment','.comments','.menu',
    '.p-impression','#impression','#novel_hyouka'
  ].join(',');
  const fail = error => ({ok:false, error});

  function parseAddress(value) {
    try {
      const url = new URL(value, location.href);
      const match = path.exec(url.pathname);
      if (!match || url.origin !== origin || url.username || url.password) return null;
      const ncode = match[1].toLowerCase();
      const number = match[2] ? Number(match[2]) : null;
      if (number === 0) return null;
      return {ncode, number, url:origin + '/' + ncode + '/' + (number ? number + '/' : '')};
    } catch { return null; }
  }

  const current = parseAddress(location.href);
  if (!current) return fail('Hãy mở một chương hoặc mục lục tại ncode.syosetu.com.');
  const {ncode, number} = current;

  function linkedPage(anchor) {
    const raw = anchor.getAttribute('href');
    if (!raw || !raw.trim() || raw.trim().startsWith('#')) return null;
    const page = parseAddress(raw);
    return page?.ncode === ncode ? page : null;
  }

  function excluded(el) {
    if (el.matches(ignore)) return true;
    const css = getComputedStyle(el);
    return css.display === 'none' || css.visibility === 'hidden';
  }

  function firstVisible(...selectors) {
    for (const selector of selectors) {
      for (const el of document.querySelectorAll(selector)) {
        if (!el.closest(ignore) && !excluded(el) && (!document.defaultView || el.getClientRects().length)) return el;
      }
    }
    return null;
  }

  // Text only. Preserve full-width spaces, punctuation and line breaks, not layout markup.
  function inline(el, ruby) {
    let text = '';
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        text += child.data;
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.localName;
        if (tag === 'rp' || excluded(child)) continue;
        if (tag === 'br') text += '\n';
        else if (tag === 'rt') {
          const reading = ruby && inline(child, false).trim();
          if (reading) text += '（' + reading + '）';
        } else text += inline(child, ruby);
      }
    }
    return text;
  }

  function section(el) {
    if (!el) return ['', ''];
    const paragraphs = [...el.querySelectorAll(':scope > p')];
    const rows = paragraphs.filter(p => !excluded(p));
    function render(ruby) {
      if (!paragraphs.length) return inline(el, ruby);
      return rows.map(p => {
        const line = inline(p, ruby);
        // A single <br> holds an empty paragraph open; the join already emits its line.
        return /^[ \t]*\n[ \t]*$/.test(line) ? '' : line;
      }).join('\n');
    }
    const plain = render(false);
    return [plain, el.querySelector('ruby rt') ? render(true) : plain];
  }

  function novelName(chapterTitle) {
    const links = document.querySelectorAll(
      '.c-announce a[href], .p-novel__info a[href], .contents1 a[href], .novel_title a[href], #novel_header a[href]'
    );
    for (const link of links) {
      if (linkedPage(link)?.number !== null) continue;
      const name = inline(link, false).trim();
      if (name && name !== '目次') return name;
    }
    const suffix = ' - ' + chapterTitle;
    const name = document.title.trim();
    return name.endsWith(suffix) ? name.slice(0, -suffix.length).trim() || ncode : ncode;
  }

  function navigation(direction) {
    const before = direction < 0;
    const classes = before ? '.c-pager__item--before' : '.c-pager__item--next';
    const rel = before ? 'prev' : 'next';
    const anchors = document.querySelectorAll(
      'a' + classes + '[href], a[rel~="' + rel + '"][href], .novel_bn a[href], .c-pager a[href]'
    );
    for (const a of anchors) {
      const target = linkedPage(a);
      if (!target?.number || Math.sign(target.number - number) !== direction) continue;
      if (!a.matches(classes) && !a.relList.contains(rel) &&
          !(before ? /前へ|前の|前話|prev/i : /次へ|次の|次話|next/i).test(a.textContent)) continue;
      return target.url;
    }
    return null;
  }

  function indexRows() {
    const chapters = new Map();
    const links = document.querySelectorAll('.p-eplist__sublist a.p-eplist__subtitle[href], .novel_sublist2 dd a[href]');
    for (const a of links) {
      const page = linkedPage(a);
      if (!page?.number || chapters.has(page.number) || a.closest(ignore) || excluded(a)) continue;
      const title = inline(a, false).trim();
      if (title) chapters.set(page.number, {number:page.number, title, url:page.url});
    }
    return Array.from(chapters.values()).sort((a,b) => a.number - b.number);
  }

  function read() {
    if (parseAddress(location.href)?.url !== current.url) return fail('Trang đã thay đổi. Hãy đọc lại trang.');
    const heading = number
      ? firstVisible('.p-novel__title', '.novel_subtitle', '#novel_subtitle')
      : firstVisible('.p-novel__title', '.novel_title', '.novel_subtitle');
    const title = heading && inline(heading, false).trim();
    if (!title) return fail('Không tìm thấy tiêu đề. Kiểm tra trang rồi bấm Đọc lại.');
    if (!number) {
      const chapters = indexRows();
      if (chapters.length) return {ok:true, kind:'index', ncode, novelTitle:title, chapters};
      if (document.querySelector('.p-eplist, .index_box')) return fail('Không có liên kết chương hợp lệ trên trang này.');
    }
    const main = firstVisible('.js-novel-text' + body, '#novel_honbun', '.p-novel__body ' + body);
    if (!main) return fail('Không tìm thấy nội dung chương. Kiểm tra quyền truy cập hoặc thử Đọc lại.');
    const position = firstVisible('.p-novel__number', '#novel_no');
    const count = position?.textContent.trim().match(/^(\d{1,8})\s*\/\s*(\d{1,8})$/);
    if (count && (Number(count[1]) !== (number || 1) || Number(count[2]) < Number(count[1]))) {
      return fail('Số chương không khớp với địa chỉ trang. Hãy tải lại trang rồi thử lại.');
    }
    const [plain, bodyRuby] = section(main);
    if (!plain.trim()) return fail('Nội dung chương trống hoặc chưa tải xong.');
    const [preface, prefaceRuby] = section(firstVisible('.p-novel__text--preface', '#novel_p'));
    const [afterword, afterwordRuby] = section(firstVisible('.p-novel__text--afterword', '#novel_a'));
    if (plain.length + preface.length + afterword.length > 8 * 1024 * 1024) {
      return fail('Nội dung chương vượt quá 8.388.608 ký tự.');
    }
    return {
      ok:true, kind:'chapter', tocCount:count ? Number(count[2]) : number ? null : 1,
      chapter:{
        ncode, number:number || 1, url:current.url, title, novelTitle:number ? novelName(title) : title,
        previousUrl:number ? navigation(-1) : null, nextUrl:number ? navigation(1) : null,
        body:plain, bodyRuby, preface, prefaceRuby, afterword, afterwordRuby,
        capturedAt:new Date().toISOString()
      }
    };
  }

  function snapshot() {
    try { return read(); }
    catch { return fail('Không thể nhận diện nội dung. Kiểm tra trang và thử lại.'); }
  }

  // If the page is still being built, retry only inside this document for a bounded interval.
  const result = snapshot();
  if (result.ok && document.readyState !== 'loading') return result;
  return new Promise(resolve => {
    let debounce;
    function finish(value) {
      observer.disconnect();
      clearTimeout(debounce);
      clearTimeout(limit);
      document.removeEventListener('DOMContentLoaded', retry);
      resolve(value);
    }
    function retry() {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        const updated = snapshot();
        if (updated.ok && document.readyState !== 'loading') finish(updated);
      }, 90);
    }
    const observer = new MutationObserver(retry);
    const limit = setTimeout(() => finish(snapshot()), 1200);
    observer.observe(document, {subtree:true, childList:true, characterData:true, attributes:true,
      attributeFilter:['class','style','hidden','href']});
    document.addEventListener('DOMContentLoaded', retry);
  });
})();
