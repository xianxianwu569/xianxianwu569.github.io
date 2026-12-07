/**
 * SVG 安全消毒器：剥离 <script>、<foreignObject>、内联事件 on*、javascript: 链接与外链
 */
const BLOCKED_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'link', 'meta', 'style']);

export function sanitizeSVG(rawSvg) {
  const src = String(rawSvg ?? '').trim();
  if (!src || !src.includes('<svg')) return null;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(src, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    const svg = doc.documentElement;
    if (!svg || svg.tagName.toLowerCase() !== 'svg') return null;

    const walk = (el) => {
      for (const child of Array.from(el.children)) {
        const tag = child.tagName.toLowerCase();
        if (BLOCKED_TAGS.has(tag)) {
          child.remove();
          continue;
        }
        walk(child);
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim();
        if (name.startsWith('on')) {
          el.removeAttribute(attr.name);
        } else if ((name === 'href' || name === 'xlink:href' || name === 'src') && !val.startsWith('#')) {
          el.removeAttribute(attr.name);
        } else if (/javascript\s*:/i.test(val)) {
          el.removeAttribute(attr.name);
        }
      }
    };

    walk(svg);
    if (!svg.getAttribute('viewBox')) {
      const w = svg.getAttribute('width') || '360';
      const h = svg.getAttribute('height') || '220';
      svg.setAttribute('viewBox', `0 0 ${parseFloat(w) || 360} ${parseFloat(h) || 220}`);
    }
    svg.removeAttribute('width');
    svg.removeAttribute('height');
    return new XMLSerializer().serializeToString(svg);
  } catch {
    return null;
  }
}
