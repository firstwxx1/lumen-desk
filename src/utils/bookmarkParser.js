import { extractDomain, normalizeUrl } from '../components/ToolEmblem';

const PALETTE_COLORS = ['#EF4444', '#8B5CF6', '#6366F1', '#0EA5E9', '#F97316', '#10B981', '#EC4899', '#14B8A6'];

/**
 * 解析标准浏览器导出的 bookmarks.html 文件 (Chrome / Edge / Arc / Firefox / Safari)
 */
export function parseBookmarksHtml(htmlText = '', existingDomains = new Set()) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const anchors = Array.from(doc.querySelectorAll('a[href]'));
  const seen = new Set(existingDomains);
  const results = [];

  anchors.forEach((a, idx) => {
    const href = (a.getAttribute('href') || '').trim();
    if (!/^https?:\/\//i.test(href)) return;

    const domain = extractDomain(href);
    if (!domain || seen.has(domain)) return;
    seen.add(domain);

    // Try finding nearest folder <H3>
    let folderName = '书签导入';
    let parentDl = a.closest('dl');
    if (parentDl && parentDl.previousElementSibling?.tagName === 'H3') {
      const h3Text = parentDl.previousElementSibling.textContent.trim();
      if (h3Text && h3Text !== '书签栏' && h3Text !== 'Bookmarks bar') {
        folderName = h3Text.slice(0, 12);
      }
    }

    const title = (a.textContent || domain).trim().slice(0, 40) || domain;
    const color = PALETTE_COLORS[idx % PALETTE_COLORS.length];

    results.push({
      id: `bm-${Date.now()}-${idx}`,
      serial: `BM.${String(idx + 1).padStart(3, '0')}`,
      name: title,
      url: normalizeUrl(href),
      domain,
      cat: folderName,
      pricing: '已收藏',
      color,
      iconMode: 'favicon',
      iconKey: 'favicon',
      deck: false,
      shortcut: 'Web',
      verdict: `从浏览器书签「${folderName}」导入的常用站点。`,
      story: `网站地址：${href}。可在工作台中点击「编辑」补充个人使用心得与快捷键备忘。`,
    });
  });

  return results;
}

/**
 * 导出完整工作台 JSON 备份文件
 */
export function downloadJsonBackup(payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStr = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `lumen-workbench-backup-${dateStr}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
