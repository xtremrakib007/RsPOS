// domTranslate.js — shows the back-office screens in Bahasa Melayu or
// Chinese without wrapping every string in t(): after React renders, any
// text node or placeholder/title whose WHOLE text is a known English label
// (i18n dictionaries) is swapped for its translation. Partial sentences,
// names, numbers and anything typed by users don't match, so they're left
// alone. Only the text node's value changes (never the DOM structure), which
// React tolerates; when React later changes that text, the observer sees
// it and translates the new value.
//
// Opt out: put data-no-translate on an element (e.g. printed receipts).
const ATTRS = ["placeholder", "title", "aria-label"];
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "OPTION_VALUE", "CODE", "PRE"]);

export function startDomTranslation(dict, root = document.body) {
  if (!dict || !root || typeof MutationObserver === "undefined") return () => {};
  const skip = (el) => !el || SKIP_TAGS.has(el.tagName) || el.closest?.("[data-no-translate], #rspos-print-root, .mono");

  const translateText = (node) => {
    const raw = node.nodeValue;
    if (!raw || raw.length > 120) return;
    const key = raw.trim();
    if (!key || !/[A-Za-z]/.test(key)) return;
    const hit = dict[key];
    if (hit && hit !== key && !skip(node.parentElement)) node.nodeValue = raw.replace(key, hit);
  };
  const translateAttrs = (el) => {
    if (skip(el) && el.tagName !== "INPUT" && el.tagName !== "TEXTAREA") return;
    if (el.closest?.("[data-no-translate]")) return;
    ATTRS.forEach((a) => {
      const v = el.getAttribute?.(a);
      if (v && dict[v.trim()]) el.setAttribute(a, dict[v.trim()]);
    });
  };
  const walk = (node) => {
    if (node.nodeType === 3) { translateText(node); return; }
    if (node.nodeType !== 1) return;
    translateAttrs(node);
    if (SKIP_TAGS.has(node.tagName) && node.tagName !== "INPUT") return;
    const tw = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n = tw.nextNode();
    while (n) {
      if (n.nodeType === 3) translateText(n); else translateAttrs(n);
      n = tw.nextNode();
    }
  };

  let busy = false;
  const obs = new MutationObserver((muts) => {
    if (busy) return;
    busy = true;
    try {
      muts.forEach((m) => {
        if (m.type === "characterData") translateText(m.target);
        else if (m.type === "attributes") translateAttrs(m.target);
        else m.addedNodes.forEach(walk);
      });
    } finally {
      // our own edits queue mutation records too; drop them
      obs.takeRecords();
      busy = false;
    }
  });
  walk(root);
  obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  return () => obs.disconnect();
}
