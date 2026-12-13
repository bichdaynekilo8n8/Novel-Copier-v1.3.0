const TYPES = { txt: 'text/plain', md: 'text/markdown', html: 'text/html' };
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHTML = value => value.replace(/[&<>"']/g, char => ENTITIES[char]);
const line = title => title.replace(/[\r\n\u2028\u2029]+/g, ' ');
const heading = c => 'Chương ' + c.number + ' · ' + line(c.title);
const bodyText = c => [c.preface, c.body, c.afterword].filter(Boolean).join('\n\n');

export function safeFilename(name) {
  const cleaned = String(name ?? '')
    .replace(/[\x00-\x1f\x7f-\x9f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, '_')
    .replace(/^[. ]+/, '').trim();
  // Avoid cutting a Unicode code point or overshooting common 255-byte filesystem limits.
  let result = '', bytes = 0;
  for (const char of cleaned) {
    const code = char.codePointAt(0);
    bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;
    if (bytes > 210 || result.length + char.length > 140) break;
    result += char;
  }
  result = result.replace(/[. ]+$/, '');
  if (/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(?:\.|$)/i.test(result)) result = '_' + result;
  return result || 'Novel-Copier';
}

function markdownTitle(title) {
  return escapeHTML(line(title)).replace(/[\\`*_[\]~|]/g, '\\$&');
}

function markdownChapter(chapter) {
  const body = bodyText(chapter);
  // Literal text blocks keep empty paragraphs and prevent active Markdown/inline HTML.
  // Pick a delimiter longer than any matching fence in the source.
  let length = 3;
  for (const match of body.matchAll(/^ {0,3}(~{3,})/gm)) length = Math.max(length, match[1].length + 1);
  const fence = '~'.repeat(length);
  return '## ' + markdownTitle(heading(chapter)) + '\n\n' + fence + 'text\n' + body + '\n' + fence;
}

function htmlDocument(title, chapters) {
  const titleText = escapeHTML(title);
  const sections = chapters.map(c => '<article><h2>' + escapeHTML(heading(c)) +
    '</h2><div>' + escapeHTML(bodyText(c)) + '</div></article>');
  return [
    '<!doctype html><html lang="vi"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>' + titleText + '</title>',
    '<style>html{color-scheme:light dark}body{max-width:44rem;margin:3rem auto;padding:0 1.3rem;',
    'font:1.1rem/1.9 system-ui,sans-serif;overflow-wrap:anywhere}h1,h2{line-height:1.4}',
    'article{margin-block:2.4rem}article+article{border-top:1px solid #8887;break-before:page}',
    'article div{white-space:pre-wrap;tab-size:4}h2{font-size:1.2em}</style></head>',
    '<body><main><h1>' + titleText + '</h1>', ...sections, '</main></body></html>'
  ].join('\n');
}

export function exportText(format, bookTitle, chapters) {
  const label = String(format).toLowerCase();
  const extension = label === 'markdown' ? 'md' : label;
  if (!Object.hasOwn(TYPES, extension)) throw new Error('Định dạng xuất không được hỗ trợ.');
  if (!Array.isArray(chapters) || !chapters.length) throw new Error('Chưa có chương để xuất.');
  const title = line(bookTitle);
  const ordered = [...chapters].sort((a, b) => a.number - b.number);
  let content;
  if (extension === 'txt') {
    content = [title, ...ordered.map(c => heading(c) + '\n\n' + bodyText(c))].join('\n\n');
  } else if (extension === 'md') {
    content = ['# ' + markdownTitle(title), ...ordered.map(markdownChapter)].join('\n\n');
  } else {
    content = htmlDocument(title, ordered);
  }
  return { content, mime: TYPES[extension] + ';charset=utf-8', extension };
}
