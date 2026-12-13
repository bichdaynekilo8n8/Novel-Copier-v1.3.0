import {exportText,safeFilename} from './formats.js';
import {markdownZip} from './zip.js';

const $ = id => document.getElementById(id);
const MAX_FILE = 40 * 1024 * 1024;
const PAGE = 50;
const queryParams = new URLSearchParams(location.search);
const startAt = Number(queryParams.get('from')), endAt = Number(queryParams.get('to'));
const rangeCode = queryParams.get('ncode');
const rangeFor = ncode => ncode === rangeCode && Number.isSafeInteger(startAt) &&
  Number.isSafeInteger(endAt) && startAt >= 1 && endAt >= startAt;
let books = [], chapters = [], selected = rangeCode, show = PAGE, requestId = 0, busy = false, editing = null, dirty = false;
const el = (tag,text,css) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (css) e.className = css;
  return e;
};
const normalize = value => String(value ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d');
const match = (needle, hay) => needle.split(/\s+/).filter(Boolean).every(p => normalize(hay).includes(p));

async function rpc(type, fields = {}) {
  const result = await chrome.runtime.sendMessage({type,...fields});
  if (!result?.ok) throw new Error(result?.error || 'Không kết nối được với bộ lưu trữ.');
  return result.data;
}
function notice(text,level='') {
  $('status').textContent = text;
  $('status').dataset.level = level;
}
async function work(fn) {
  if (busy) return;
  busy=true;document.body.setAttribute('aria-busy','true');
  try { await fn(); }
  catch (e) { notice(e.message || 'Thao tác không hoàn tất.', 'error'); }
  finally { busy=false;document.body.removeAttribute('aria-busy'); }
}
function button(text,handler,className='') {
  const b=el('button',text,className);b.type='button';b.addEventListener('click',handler);return b;
}
function renderBooks() {
  const query=normalize($('book-search').value.trim());
  const found=books.filter(b=>match(query,b.title+' '+b.ncode));
  const list = $('book-list');list.replaceChildren();
  $('book-count').textContent=String(books.length);
  if (!found.length) list.append(el('li',books.length?'Không tìm thấy bộ truyện.':'Chưa có bộ truyện nào.','inline-note'));
  for (const book of found) {
    const b=button('',()=>selectBook(book.ncode));
    b.setAttribute('aria-pressed',String(selected===book.ncode));
    b.append(el('span',book.title),el('small',book.ncode+' · '+book.count+' chương'));
    const li=el('li');li.append(b);list.append(li);
  }
}
function renderChapters() {
  const query=normalize($('chapter-search').value.trim());
  const items=chapters.filter(c=>match(query,'chương '+c.number+' '+c.title));
  const list=$('chapters');list.replaceChildren();
  for (const c of items.slice(0,show)) {
    const row=el('li');
    const label=el('div',undefined,'chapter-label');
    label.append(el('strong',c.title),el('span','Chương '+c.number,'chapter-meta'));
    const actions=el('div',undefined,'actions');
    actions.append(button('Xem / sửa',()=>openChapter(c)),button('Xuất',()=>work(async()=>{
      const record=await rpc('getChapter',{ncode:c.ncode,number:c.number});
      if (!record) throw new Error('Chương này không còn trong thư viện.');
      downloadExport($('format').value,books.find(b=>b.ncode===c.ncode)?.title ?? c.ncode,[record],c.ncode+'-'+c.number);
      notice('Đã tạo tệp chương '+c.number+'.','ok');
    })),button('Xóa',()=>work(async()=>{
      if (!window.confirm('Xóa chương '+c.number+' khỏi thư viện trên máy?')) return;
      await rpc('deleteChapter',{ncode:c.ncode,number:c.number});
      await refresh();notice('Đã xóa chương.','ok');
    }),'danger'));
    row.append(label,actions);list.append(row);
  }
  if (!items.length) list.append(el('li',chapters.length?'Không tìm thấy chương.':'Chưa lưu chương nào.'));
  $('more').hidden=items.length<=show;
}
async function selectBook(ncode) {
  const expected=++requestId;
  selected=ncode;$('chapter-search').value='';show=PAGE;chapters=[];
  renderBooks();
  $('selected').hidden=!ncode;$('empty').hidden=Boolean(ncode);
  if (!ncode) return;
  const b=books.find(item=>item.ncode===ncode);
  $('selected-title').textContent=b?.title ?? ncode;$('code').textContent=ncode;
  const known=Number.isSafeInteger(b?.knownTotal)&&b.knownTotal>0;
  $('progress').textContent=known?('Đã lưu '+b.count+'/'+Math.max(b.count,b.knownTotal)+' chương'):('Đã lưu '+(b?.count??0)+' chương · Chưa biết tổng số');
  $('progress-bar').hidden=!known;
  if (known) {$('progress-bar').max=Math.max(b.knownTotal,b.count);$('progress-bar').value=b.count;}
  $('chapters').replaceChildren(el('li','Đang tải danh sách…'));
  $('export-book').disabled=$('export-zip').disabled=true;
  $('export-zip').textContent = rangeFor(ncode) ? 'ZIP tập '+startAt+'–'+endAt+' (.md)' : 'ZIP từng chương .md';
  try {
    const results=await rpc('listChapters',{ncode});
    if (expected!==requestId) return;
    chapters=results;renderChapters();$('export-book').disabled=$('export-zip').disabled=!chapters.length;
  } catch(e) {if(expected===requestId){ $('chapters').replaceChildren();notice(e.message,'error');}}
}
async function refresh() {
  books = await rpc('listBooks');
  await selectBook(books.some(b=>b.ncode===selected)?selected:books[0]?.ncode ?? null);
}

function download(parts,mime,name) {
  const url=URL.createObjectURL(new Blob(parts,{type:mime}));
  const anchor=el('a');anchor.href=url;anchor.download=name;document.body.append(anchor);
  try {anchor.click();}
  finally {anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
}
function downloadExport(format,title,items,filename) {
  const out=exportText(format,title,items);
  download([out.content],out.mime,safeFilename(filename)+'.'+out.extension);
}
async function exportBook() {
  const ncode=selected;
  if(!ncode) return;
  const b=books.find(item=>item.ncode===ncode);
  const all=await rpc('listChapters',{ncode});
  if(!all.length) throw new Error('Chưa có chương để xuất.');
  notice('Đang tạo tệp '+all.length+' chương…');
  const records=[];let length=0;
  for(let i=0;i<all.length;i+=5) {
    const chunk=await Promise.all(all.slice(i,i+5).map(c=>rpc('getChapter',{ncode,number:c.number})));
    for (const c of chunk) {
      if (!c) throw new Error('Thư viện đã thay đổi. Hãy thử xuất lại.');
      length+=new TextEncoder().encode([c.body,c.preface,c.afterword].join('')).length;
      if(length>MAX_FILE) throw new Error('Truyện quá lớn để xuất một tệp. Bạn có thể xuất từng chương.');
      records.push(c);
    }
  }
  downloadExport($('format').value,b?.title??ncode,records,b?.title??ncode);
  notice('Đã tạo tệp '+records.length+' chương.','ok');
}

async function exportZip() {
  const ncode = selected;
  const book = books.find(item => item.ncode === ncode);
  if (!book) throw new Error('Hãy chọn một bộ truyện trước khi xuất ZIP.');
  const trigger = $('export-zip');
  trigger.disabled = true;
  try {
    // Fetch all saved chapter metadata, regardless of the search filter or current page.
    const full = await rpc('listChapters', {ncode});
    const isRange = rangeFor(ncode);
    const all = isRange ? full.filter(({number}) => number >= startAt && number <= endAt) : full;
    if (isRange && all.length !== endAt - startAt + 1) throw new Error('Phạm vi đã chọn có tập bị xóa hoặc thiếu.');
    notice('Đang đóng gói ' + all.length + ' chương…');
    const archive = await markdownZip(
      book.title, all, number => rpc('getChapter', {ncode, number}),
      (done, total) => {
        if (done % 10 === 0) notice('Đang đóng gói ' + done + '/' + total + ' chương…');
      }
    );
    download([archive], archive.type, safeFilename(book.title) + ' - ' + ncode + (isRange ? ' - '+startAt+'-'+endAt : '') + '.zip');
    notice('Đã tạo ZIP gồm ' + all.length + ' tệp Markdown, mỗi chương một tệp.', 'ok');
  } finally {
    trigger.disabled = !chapters.length;
  }
}

const editor=$('editor');
function openEditor(kind, payload) {
  editing={kind,...payload};dirty=false;
  $('editor-status').textContent='';
  $('chapter-fields').hidden=kind!=='chapter';$('book-fields').hidden=kind!=='book';
  $('edit-title').disabled=kind!=='chapter';$('edit-body').disabled=kind!=='chapter';
  $('edit-book').disabled=kind!=='book';$('edit-book').required=kind==='book';
  $('editor-title').textContent=kind==='book'?'Đổi tên bộ truyện':'Xem và sửa chương '+editing.number;
  if(kind==='book') $('edit-book').value=payload.title;
  else for(const key of ['title','preface','body','afterword']) $('edit-'+key).value=payload[key]??'';
  editor.showModal();$(kind==='book'?'edit-book':'edit-title').focus();
}
function openChapter(c) {
  return work(async()=>{
    const full=await rpc('getChapter',{ncode:c.ncode,number:c.number});
    if (!full) throw new Error('Chương này không còn trong thư viện.');
    openEditor('chapter',full);
  });
}
function dismiss(event) {
  if (dirty && !window.confirm('Đóng mà không lưu thay đổi?')) {event?.preventDefault();return;}
  dirty=false;editor.close();
}

$('edit-form').addEventListener('input',()=>{dirty=true;});
editor.addEventListener('cancel',event=>{event.preventDefault();dismiss();});
$('cancel-edit').addEventListener('click',()=>dismiss());
$('edit-form').addEventListener('submit',async event=>{
  event.preventDefault();if(!editing||$('apply-edit').disabled)return;
  $('apply-edit').disabled=true;
  try {
    if(editing.kind==='book') {
      const title=$('edit-book').value.trim();
      if(!title)throw new Error('Nhập tên bộ truyện.');
      await rpc('updateBook',{ncode:editing.ncode,title});
    } else {
      const patch=Object.fromEntries(['title','body','preface','afterword'].map(key=>[key,$('edit-'+key).value]));
      patch.title=patch.title.trim();
      if(!patch.title||!patch.body.trim())throw new Error('Cần có tên và nội dung chương.');
      await rpc('updateChapter',{ncode:editing.ncode,number:editing.number,patch});
    }
    dirty=false;editor.close();await refresh();notice('Đã lưu thay đổi.','ok');
  } catch(e){$('editor-status').textContent=e.message;$('editor-status').dataset.level='error';}
  finally{$('apply-edit').disabled=false;}
});

$('book-search').addEventListener('input',renderBooks);
$('chapter-search').addEventListener('input',()=>{show=PAGE;renderChapters();});
$('more').addEventListener('click',()=>{const previous=show;show+=PAGE;renderChapters();$('chapters').children[previous]?.querySelector('button')?.focus();});
$('export-book').addEventListener('click',()=>work(exportBook));
$('export-zip').addEventListener('click',()=>work(exportZip));
$('rename-book').addEventListener('click',()=>{
  const b=books.find(item=>item.ncode===selected);if(b)openEditor('book',b);
});
$('delete-book').addEventListener('click',()=>work(async()=>{
  const b=books.find(item=>item.ncode===selected);if(!b)return;
  if(!window.confirm('Xóa “'+b.title+'” và '+b.count+' chương trên thiết bị này?'))return;
  await rpc('deleteBook',{ncode:b.ncode});await refresh();notice('Đã xóa bộ truyện.','ok');
}));
$('backup').addEventListener('click',()=>work(async()=>{
  const data=await rpc('backup');
  download([JSON.stringify(data)],'application/json;charset=utf-8','novel-copier-'+new Date().toISOString().slice(0,10)+'.json');
  notice('Đã tạo bản sao lưu JSON.','ok');
}));
$('restore').addEventListener('click',()=>$('restore-file').click());
$('restore-file').addEventListener('change',event=>{
  const file=event.target.files?.[0];event.target.value='';
  if(!file)return;
  work(async()=>{
    if(file.size>MAX_FILE)throw new Error('Tệp JSON vượt giới hạn 40 MiB.');
    let data;
    try {data=JSON.parse(await file.text());}catch{throw new Error('Tệp JSON không hợp lệ.');}
    const result=await rpc('restore',{data});
    await refresh();
    const imported=result?.imported ?? result?.added ?? result?.inserted;
    const skipped=result?.skipped ?? result?.duplicates;
    notice(Number.isInteger(imported)?('Đã khôi phục '+imported+' chương'+(Number.isInteger(skipped)?', bỏ qua '+skipped+' chương trùng.':'.')):'Đã khôi phục JSON; không ghi đè chương đã lưu.','ok');
  });
});

function applyTheme(value) {
  const theme=['dark','light','system'].includes(value)?value:'system';
  document.documentElement.dataset.theme=theme;$('theme').value=theme;
}
$('theme').addEventListener('change',()=>work(async()=>{
  const {settings}=await chrome.storage.local.get('settings');
  await chrome.storage.local.set({settings:{...settings,theme:$('theme').value}});
  applyTheme($('theme').value);
}));
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.settings)applyTheme(changes.settings.newValue?.theme);});
await work(async()=>{const {settings}=await chrome.storage.local.get('settings');applyTheme(settings?.theme);await refresh();});
