export function selectChapter(source, preferences = {}) {
  const {bodyRuby,prefaceRuby,afterwordRuby,...chapter} = source;
  if (preferences.furigana === 'keep') {
    chapter.body = bodyRuby ?? chapter.body;
    chapter.preface = prefaceRuby ?? chapter.preface;
    chapter.afterword = afterwordRuby ?? chapter.afterword;
  }
  if (preferences.includePreface !== true) chapter.preface = '';
  if (preferences.includeAfterword !== true) chapter.afterword = '';
  return chapter;
}
export const clipboardText = ({preface,body,afterword}) => [preface,body,afterword].filter(Boolean).join('\n\n');
