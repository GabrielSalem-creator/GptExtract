'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// Per-platform extraction strategies
//
// Research findings per platform:
//   DeepSeek  – .ds-markdown is the only stable AI class; hashed user classes.
//               Use structural sibling detection anchored on .ds-markdown.
//   Perplexity – No stable API. DOM only. User query in .my-md, answers in .prose
//   Gemini    – Uses custom web components: <user-query> and <model-response>
//   Grok      – data-testid="message-bubble" wraps both; author detected by
//               text alignment / class
//   Qwen      – alternating class-named blocks; markdown in .markdown-body
//   Tongyi    – similar to Qwen with Alibaba-specific classes
//   Mistral   – data-message-author-role attribute (same as some others)
//   Poe       – [class*="humanMessageBubble"] / [class*="botMessageBubble"]
//   Copilot   – DOM only; role text "You" vs bot name distinguishes turns
//   Meta AI   – data-author-type attribute
// ─────────────────────────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== 'EXTRACT') return;
  sendResponse(extractPage());
  return true;
});

function extractPage() {
  const host     = location.hostname;
  const messages = extractMessages(host);
  return { platform: getPlatformName(host), title: getTitle(), url: location.href, messages };
}

function getPlatformName(host) {
  const names = {
    'chat.deepseek.com': 'DeepSeek', 'www.perplexity.ai': 'Perplexity',
    'perplexity.ai': 'Perplexity', 'gemini.google.com': 'Gemini',
    'grok.com': 'Grok', 'chat.qwen.ai': 'Qwen', 'tongyi.aliyun.com': 'Qwen/Tongyi',
    'chat.mistral.ai': 'Mistral', 'poe.com': 'Poe',
    'copilot.microsoft.com': 'Microsoft Copilot',
    'www.meta.ai': 'Meta AI', 'meta.ai': 'Meta AI', 'huggingface.co': 'HuggingChat',
  };
  return names[host] || host;
}

// ─── Router ───────────────────────────────────────────────────────────────────
function extractMessages(host) {
  let msgs = null;

  if (host === 'chat.deepseek.com')     msgs = extractDeepSeek();
  else if (host.includes('perplexity')) msgs = extractPerplexity();
  else if (host === 'gemini.google.com')msgs = extractGemini();
  else if (host === 'grok.com')         msgs = extractGrok();
  else if (host === 'chat.qwen.ai')     msgs = extractPaired('[class*="human"]',    '[class*="markdown"]',       'You', 'Qwen');
  else if (host === 'tongyi.aliyun.com')msgs = extractPaired('[class*="chatbox--user"]','[class*="chatbox--ai"]','You', 'Qwen/Tongyi')
                                           || extractPaired('[class*="bubble--user"]','[class*="bubble--ai"]',    'You', 'Qwen/Tongyi');
  else if (host === 'chat.mistral.ai')  msgs = extractByRoleAttr('You', 'Mistral');
  else if (host === 'poe.com')          msgs = extractPoe();
  else if (host.includes('copilot'))    msgs = extractCopilot();
  else if (host.includes('meta.ai'))    msgs = extractMetaAI();
  else if (host === 'huggingface.co')   msgs = extractPaired('[data-role="user"] .prose','[data-role="assistant"] .prose','You','HuggingChat')
                                           || extractPaired('[class*="user-message"]','[class*="assistant-message"]','You','HuggingChat');

  return msgs ?? genericExtract();
}

// ─── DeepSeek ─────────────────────────────────────────────────────────────────
// .ds-markdown is the only stable class (confirmed by community research).
// User message blocks are structural siblings that precede each AI block.
function extractDeepSeek() {
  const aiNodes = [...document.querySelectorAll('.ds-markdown')];
  if (!aiNodes.length) return null;

  const messages = [];

  for (const aiNode of aiNodes) {
    // Walk up from .ds-markdown to find the top-level message block in the list.
    // Stop when the parent either IS the list container or has many direct children.
    let aiBlock = aiNode;
    for (let i = 0; i < 8; i++) {
      const p = aiBlock.parentElement;
      if (!p) break;
      if (p.childElementCount > 4 || p.matches('main,section,[class*="chat-content"],[class*="conversation"]')) break;
      aiBlock = p;
    }

    // The preceding sibling is the user message block
    const userBlock = aiBlock.previousElementSibling;
    if (userBlock && !userBlock.querySelector('.ds-markdown')) {
      const t = (userBlock.innerText ?? '').trim();
      if (t) messages.push({ role: 'You', text: t });
    }

    const aiText = (aiNode.innerText ?? '').trim();
    if (aiText) messages.push({ role: 'DeepSeek', text: aiText });
  }

  return messages.length ? messages : null;
}

// ─── Perplexity ───────────────────────────────────────────────────────────────
// No stable API. User queries in .my-md, AI answers in .prose blocks.
// Multiple strategies tried in order.
function extractPerplexity() {
  const strategies = [
    { user: '.my-md',                         ai: '.prose.dark\\:prose-invert, .prose' },
    { user: '[data-testid="user-query-text"]', ai: '[data-testid="answer-text"]' },
    { user: '[class*="userMessage"]',          ai: '[class*="answerText"]' },
    { user: 'h1',                              ai: '[class*="prose"]' },  // single-turn page
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Perplexity');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Gemini ───────────────────────────────────────────────────────────────────
// Uses Google custom web components — <user-query> and <model-response>.
// These component names are stable (confirmed in multiple exporter projects).
function extractGemini() {
  const strategies = [
    { user: 'user-query .query-text, user-query-content .query-text, user-query',
      ai:   'model-response .markdown, model-response-text .markdown, model-response' },
    { user: '.query-text',
      ai:   'message-content .markdown, .model-response-text' },
    { user: '[data-testid="user-query"]',
      ai:   '[data-testid="model-response"]' },
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Gemini');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Grok ─────────────────────────────────────────────────────────────────────
// data-testid attributes are the most stable handles available.
function extractGrok() {
  const strategies = [
    { user: '[data-testid="userMessage"]',      ai: '[data-testid="botMessage"], [data-testid="assistantMessage"]' },
    { user: '[class*="userMessage"]',            ai: '[class*="botMessage"], [class*="assistantMessage"]' },
    { user: '[class*="HumanMessage"]',           ai: '[class*="GrokMessage"], [class*="AIMessage"]' },
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Grok');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Mistral ──────────────────────────────────────────────────────────────────
// data-message-author-role is set by Mistral's front-end.
function extractByRoleAttr(userLabel, aiLabel) {
  const els = [...document.querySelectorAll('[data-message-author-role]')];
  if (!els.length) return null;
  return els
    .map(el => ({
      role: el.getAttribute('data-message-author-role') === 'user' ? userLabel : aiLabel,
      text: (el.innerText ?? '').trim(),
    }))
    .filter(m => m.text.length > 0) || null;
}

// ─── Poe ─────────────────────────────────────────────────────────────────────
// GraphQL-driven SPA. humanMessageBubble / botMessageBubble are stable class fragments.
function extractPoe() {
  const strategies = [
    { user: '[class*="humanMessageBubble"]',  ai: '[class*="botMessageBubble"]' },
    { user: '[class*="HumanMessage"]',         ai: '[class*="BotMessage"]' },
    { user: '[class*="human_message"]',        ai: '[class*="bot_message"]' },
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Poe');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Microsoft Copilot ────────────────────────────────────────────────────────
// Consumer copilot.microsoft.com has no confirmed API. DOM only.
function extractCopilot() {
  const strategies = [
    { user: '[data-content="user-message"]',  ai: '[data-content="ai-message"]' },
    { user: '[class*="userMessage"]',          ai: '[class*="botMessage"], [class*="aiMessage"]' },
    { user: '[class*="user-turn"]',            ai: '[class*="bot-turn"]' },
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Copilot');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Meta AI ──────────────────────────────────────────────────────────────────
// No conversation history API. data-author-type is used in some versions.
function extractMetaAI() {
  const strategies = [
    { user: '[data-author-type="human"]',   ai: '[data-author-type="ai"]' },
    { user: '[class*="human-turn"]',        ai: '[class*="ai-turn"]' },
    { user: '[class*="HumanMessage"]',      ai: '[class*="AIMessage"], [class*="BotMessage"]' },
  ];

  for (const { user, ai } of strategies) {
    const msgs = mergeAndSort(user, 'You', ai, 'Meta AI');
    if (msgs?.length) return msgs;
  }
  return null;
}

// ─── Generic paired extractor ────────────────────────────────────────────────
// Given a user CSS selector and an AI CSS selector, collect all matching elements,
// sort them by DOM document order, deduplicate, and return as message array.
function extractPaired(userSel, aiSel, userLabel, aiLabel) {
  return mergeAndSort(userSel, userLabel, aiSel, aiLabel);
}

function mergeAndSort(userSel, userLabel, aiSel, aiLabel) {
  const items = [];
  try { document.querySelectorAll(userSel).forEach(el => items.push({ el, role: userLabel })); } catch {}
  try { document.querySelectorAll(aiSel)  .forEach(el => items.push({ el, role: aiLabel  })); } catch {}
  if (!items.length) return null;

  // Sort by DOM position
  items.sort((a, b) => {
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING)  return  1;
    return 0;
  });

  // Remove duplicate elements (element matching both selectors)
  const seen = new Set();
  const msgs = [];
  for (const { el, role } of items) {
    if (seen.has(el)) continue;
    seen.add(el);
    const text = (el.innerText ?? '').trim();
    if (text) msgs.push({ role, text });
  }
  return msgs.length ? msgs : null;
}

// ─── Generic fallback ────────────────────────────────────────────────────────
// Tries widely-used data-attribute conventions before giving up.
function genericExtract() {
  // 1. data-message-author-role (used by several platforms)
  const byRole = [...document.querySelectorAll('[data-message-author-role]')];
  if (byRole.length) {
    return byRole
      .map(el => ({ role: el.getAttribute('data-message-author-role') === 'user' ? 'You' : 'AI', text: (el.innerText ?? '').trim() }))
      .filter(m => m.text);
  }

  // 2. data-role="user"|"assistant"
  const byDataRole = [...document.querySelectorAll('[data-role="user"],[data-role="assistant"]')];
  if (byDataRole.length) {
    return byDataRole
      .map(el => ({ role: el.getAttribute('data-role') === 'user' ? 'You' : 'AI', text: (el.innerText ?? '').trim() }))
      .filter(m => m.text);
  }

  // 3. role="article" (common alternating chat pattern)
  const articles = [...document.querySelectorAll('[role="article"]')];
  if (articles.length > 1) {
    return articles
      .map((el, i) => ({ role: i % 2 === 0 ? 'You' : 'AI', text: (el.innerText ?? '').trim() }))
      .filter(m => m.text);
  }

  // 4. Last resort: entire main content
  const root = document.querySelector('main') ?? document.body;
  const text = (root.innerText ?? '').trim();
  return text ? [{ role: 'Page', text }] : [];
}

// ─── Title ────────────────────────────────────────────────────────────────────
function getTitle() {
  const h1 = document.querySelector('h1');
  if (h1?.innerText?.trim()) return h1.innerText.trim();
  return document.title?.replace(/\s*[-|].*$/, '').trim() || '';
}
