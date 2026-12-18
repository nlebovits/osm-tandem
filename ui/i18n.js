import spanish from './es.js';

const storageKey = 'tandem.language';
let language = globalThis.navigator?.language?.startsWith('es') ? 'es' : 'en';
try {
  const saved = globalThis.localStorage?.getItem(storageKey);
  if (['en', 'es'].includes(saved)) language = saved;
} catch {}

export const getLanguage = () => language;
export const locale = () => language === 'es' ? 'es-AR' : 'en-US';
export function t(english, values = {}) {
  const message = language === 'es' && Object.hasOwn(spanish, english) ? spanish[english] : english;
  return message.replace(/\{(\w+)\}/g, (token, key) => Object.hasOwn(values, key) ? values[key] : token);
}

// The HTML is also the English fallback. Record its UI labels once, leaving
// user input, native controls, and text rendered later by the app untouched.
export function initializeLanguage(select, onChange) {
  const labels = [];
  function register(node, read, write) {
    const original = read();
    const key = original.trim();
    if (!Object.hasOwn(spanish, key)) return;
    let last = original;
    labels.push(() => {
      if (!node.isConnected || read() !== last) return;
      const translated = t(key);
      last = translated ? original.replace(key, () => translated) : '';
      write(last);
    });
  }
  const texts = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const label = node;
    register(label, () => label.nodeValue, value => { label.nodeValue = value; });
  }
  for (const element of document.querySelectorAll('[aria-label], [title], [placeholder]')) {
    for (const attr of ['aria-label', 'title', 'placeholder']) {
      if (element.hasAttribute(attr)) register(element, () => element.getAttribute(attr), value => element.setAttribute(attr, value));
    }
  }
  function apply() {
    document.documentElement.lang = language;
    select.value = language;
    for (const update of labels) update();
  }
  select.onchange = () => {
    language = select.value;
    try { localStorage.setItem(storageKey, language); } catch {}
    apply();
    onChange();
  };
  apply();
}

export function serverError(message) {
  const exit=/^(codex|claude|gemini) stopped \(exit (-?\d+)\)\.$/.exec(message);
  if(exit)return t('{agent} stopped (exit {code}).',{agent:exit[1],code:exit[2]});
  const stopped = /^(codex|claude|gemini|Codex|Claude Code|Gemini CLI) stopped\. Check the server terminal for details\.$/.exec(message);
  if (stopped) return t('{agent} stopped. Check the server terminal for details.', {agent: stopped[1]});
  return t(message);
}
