// Minimal DOM patcher: brings `from` in line with `to` while keeping the
// existing elements, so CSS animations keep running between refreshes.

export function morph(from, to) {
  syncChildren(from, to);
}

function sameNode(a, b) {
  return a.nodeType === b.nodeType && a.nodeName === b.nodeName;
}

function syncAttrs(a, b) {
  for (const { name, value } of Array.from(b.attributes)) {
    if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  }
  for (const { name } of Array.from(a.attributes)) {
    if (!b.hasAttribute(name)) a.removeAttribute(name);
  }
}

function syncNode(a, b) {
  if (a.nodeType === Node.TEXT_NODE || a.nodeType === Node.COMMENT_NODE) {
    if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue;
    return;
  }
  // never fight the user while they are typing
  if (a === document.activeElement && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return;
  syncAttrs(a, b);
  syncChildren(a, b);
}

function syncChildren(a, b) {
  const src = Array.from(b.childNodes);
  let cur = a.firstChild;
  for (const nb of src) {
    if (cur && sameNode(cur, nb)) {
      syncNode(cur, nb);
      cur = cur.nextSibling;
    } else {
      const imported = document.importNode(nb, true);
      if (cur) a.insertBefore(imported, cur); else a.appendChild(imported);
    }
  }
  while (cur) { const next = cur.nextSibling; a.removeChild(cur); cur = next; }
}
