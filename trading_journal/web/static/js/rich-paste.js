// Convert rich-text (HTML) clipboard content to Markdown when pasting into an EasyMDE editor.
// Requires Turndown and turndown-plugin-gfm to be loaded first.
function enableRichPaste(easyMDE) {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',
    emDelimiter: '*',
  });
  if (window.turndownPluginGfm) td.use(window.turndownPluginGfm.gfm);

  easyMDE.codemirror.on('paste', function (cm, e) {
    const cd = e.clipboardData;
    if (!cd) return;
    const html = cd.getData('text/html');
    if (!html) return;  // plain text: default behavior
    const doc = new DOMParser().parseFromString(html, 'text/html');
    // Drop non-content nodes (clipboard HTML often carries style/script/meta)
    doc.querySelectorAll('style,script,meta,link,svg,button').forEach(n => n.remove());
    const md = td.turndown(doc.body.innerHTML).trim();
    if (!md) return;  // nothing usable: fall back to default paste
    e.preventDefault();
    cm.replaceSelection(md);
  });
}
