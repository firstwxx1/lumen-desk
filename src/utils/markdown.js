/**
 * 轻量安全的 Markdown 解析与目录提取工具
 * 支持标题 (#/##/###)、引用 (> )、代码块 (```)、表格、列表、粗斜体、行内代码与链接
 */

function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatInline(text = '') {
  let out = escapeHtml(text);
  // Inline code
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  // Links [text](url)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1 ↗</a>'
  );
  return out;
}

export function estimateReadMinutes(markdown = '') {
  const clean = markdown.replace(/```[\s\S]*?```/g, '').trim();
  return Math.max(1, Math.ceil(clean.length / 360));
}

export function parseMarkdown(markdown = '') {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const htmlParts = [];
  const toc = [];

  let inCode = false;
  let codeLines = [];
  let listType = null; // 'ul' | 'ol'
  let listItems = [];
  let tableRows = [];

  const flushList = () => {
    if (listType && listItems.length) {
      htmlParts.push(`<${listType}>${listItems.map((li) => `<li>${li}</li>`).join('')}</${listType}>`);
    }
    listType = null;
    listItems = [];
  };

  const flushTable = () => {
    if (tableRows.length >= 2) {
      const headerCells = tableRows[0]
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean);
      const bodyRows = tableRows.slice(2).map((row) =>
        row
          .split('|')
          .map((c) => c.trim())
          .filter(Boolean)
      );
      htmlParts.push(
        `<div class="lumen-table-wrap"><table><thead><tr>${headerCells.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead><tbody>${bodyRows
          .map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      );
    }
    tableRows = [];
  };

  lines.forEach((line, idx) => {
    if (line.trim().startsWith('```')) {
      flushList();
      flushTable();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        htmlParts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        inCode = false;
      }
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    const trimmed = line.trim();

    // Table row detection
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      flushList();
      tableRows.push(trimmed);
      return;
    } else if (tableRows.length) {
      flushTable();
    }

    if (!trimmed) {
      flushList();
      return;
    }

    if (/^---+$/.test(trimmed)) {
      flushList();
      htmlParts.push('<hr />');
      return;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      flushList();
      const level = headingMatch[1].length;
      const rawText = headingMatch[2].trim();
      const id = `sec-${idx}-${toc.length}`;
      toc.push({ id, level, text: rawText.replace(/[*`]/g, '') });
      htmlParts.push(`<h${level} id="${id}">${formatInline(rawText)}</h${level}>`);
      return;
    }

    if (trimmed.startsWith('> ')) {
      flushList();
      htmlParts.push(`<blockquote>${formatInline(trimmed.slice(2))}</blockquote>`);
      return;
    }

    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      if (listType && listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(formatInline(ulMatch[1]));
      return;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType && listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(formatInline(olMatch[1]));
      return;
    }

    flushList();
    htmlParts.push(`<p>${formatInline(trimmed)}</p>`);
  });

  if (inCode && codeLines.length) {
    htmlParts.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  }
  flushList();
  flushTable();

  return { html: htmlParts.join('\n'), toc };
}
