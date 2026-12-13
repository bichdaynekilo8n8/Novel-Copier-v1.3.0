const textarea = document.getElementById('chapter');
chrome.runtime.onMessage.addListener((message,sender,respond) => {
  if (sender.id !== chrome.runtime.id || sender.tab ||
      (sender.url && sender.url !== chrome.runtime.getURL('worker.js')) ||
      message?.target !== 'novel-clipboard' || typeof message.text !== 'string' ||
      !message.text || message.text.length > 8_388_608) return false;
  try {
    textarea.value = message.text;
    textarea.select();
    respond({ok:document.execCommand('copy')});
  } catch {respond({ok:false});}
  finally {textarea.value = '';}
  return false;
});
