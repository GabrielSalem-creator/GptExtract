'use strict';

// ─── Platform registry ───────────────────────────────────────────────────────
// type:'api'  = can extract ALL conversations via internal/official API
// type:'dom'  = only the currently open conversation can be scraped from the page
const PLATFORMS = {
  'chatgpt.com':           { name: 'ChatGPT',           type: 'api', key: 'chatgpt',      color: '#10a37f' },
  'chat.openai.com':       { name: 'ChatGPT',           type: 'api', key: 'chatgpt',      color: '#10a37f' },
  'claude.ai':             { name: 'Claude',             type: 'api', key: 'claude',       color: '#cc785c' },
  'huggingface.co':        { name: 'HuggingChat',       type: 'api', key: 'huggingchat',  color: '#FFD21E' },
  'chat.deepseek.com':     { name: 'DeepSeek',          type: 'dom', color: '#4D6BFE' },
  'www.perplexity.ai':     { name: 'Perplexity',        type: 'dom', color: '#20b2aa' },
  'perplexity.ai':         { name: 'Perplexity',        type: 'dom', color: '#20b2aa' },
  'gemini.google.com':     { name: 'Gemini',            type: 'dom', color: '#4285F4' },
  'grok.com':              { name: 'Grok',              type: 'dom', color: '#e0e0e0' },
  'chat.qwen.ai':          { name: 'Qwen',              type: 'dom', color: '#6C47FF' },
  'tongyi.aliyun.com':     { name: 'Qwen / Tongyi',     type: 'dom', color: '#6C47FF' },
  'chat.mistral.ai':       { name: 'Mistral',           type: 'dom', color: '#FF7000' },
  'poe.com':               { name: 'Poe',               type: 'dom', color: '#8B5CF6' },
  'copilot.microsoft.com': { name: 'Microsoft Copilot', type: 'dom', color: '#0078D4' },
  'www.meta.ai':           { name: 'Meta AI',           type: 'dom', color: '#0082FB' },
  'meta.ai':               { name: 'Meta AI',           type: 'dom', color: '#0082FB' },
};

// ─── DOM refs ────────────────────────────────────────────────────────────────
const platformNameEl   = document.getElementById('platform-name');
const extractionModeEl = document.getElementById('extraction-mode');
const sessionStatus    = document.getElementById('session-status');
const controls         = document.getElementById('controls');
const extractBtn       = document.getElementById('extract-btn');
const progressSection  = document.getElementById('progress-section');
const statusMsg        = document.getElementById('status-msg');
const progressBar      = document.getElementById('progress-bar');
const progressLabel    = document.getElementById('progress-label');
const logSection       = document.getElementById('log-section');
const logMsg           = document.getElementById('log-msg');
const supportedList    = document.getElementById('supported-list');

let activePlatform = null;
let activeTabId    = null;

// ─── Init & re-init on tab change ────────────────────────────────────────────
async function init() {
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch { return; }
  if (!tab?.url) return;

  let hostname;
  try { hostname = new URL(tab.url).hostname; }
  catch { return; }

  const platform = PLATFORMS[hostname];
  activeTabId    = tab.id;

  if (activePlatform === platform) return; // already showing correct platform
  activePlatform = platform;
  resetUI();

  if (!platform) { showUnsupported(hostname); return; }

  renderPlatformBadge(platform);

  if (platform.type === 'api') await initAPIMode(platform);
  else                         initDOMMode();
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'TAB_CHANGED' || msg.type === 'TAB_UPDATED') init();
});

init();

// ─── UI helpers ──────────────────────────────────────────────────────────────
function resetUI() {
  controls.style.display        = 'none';
  progressSection.style.display = 'none';
  logSection.style.display      = 'none';
  supportedList.style.display   = 'none';
  extractBtn.disabled           = false;
  progressBar.style.width       = '0%';
  progressLabel.textContent     = '';
  sessionStatus.textContent     = '';
  sessionStatus.className       = 'status-line neutral';
  extractionModeEl.className    = 'mode-badge';
  extractionModeEl.textContent  = '';
  platformNameEl.style.color    = '#e8e8e8';
}

function renderPlatformBadge(p) {
  platformNameEl.textContent  = p.name;
  platformNameEl.style.color  = p.color;
  if (p.type === 'api') {
    extractionModeEl.textContent = 'all conversations';
    extractionModeEl.className   = 'mode-badge full';
  } else {
    extractionModeEl.textContent = 'current page only';
    extractionModeEl.className   = 'mode-badge page';
  }
}

function showUnsupported(hostname) {
  platformNameEl.textContent  = 'Not a supported site';
  platformNameEl.style.color  = '#555';
  sessionStatus.textContent   = `"${hostname}" is not supported. Navigate to a supported AI chat platform.`;
  sessionStatus.className     = 'status-line neutral';
  supportedList.style.display = 'block';
}

function setStatus(text, type = 'neutral') {
  statusMsg.textContent = text;
  statusMsg.className   = `status-line ${type}`;
}

function setProgress(done, total) {
  progressBar.style.width   = total > 0 ? `${Math.round((done / total) * 100)}%` : '0%';
  progressLabel.textContent = total > 0 ? `${done} / ${total}` : '';
}

function showLog(text, type = 'neutral') {
  logSection.style.display = 'block';
  logMsg.textContent       = text;
  logMsg.className         = `status-line ${type}`;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── API mode ────────────────────────────────────────────────────────────────
async function initAPIMode(platform) {
  try {
    if      (platform.key === 'chatgpt')     await verifyChatGPT();
    else if (platform.key === 'claude')      await verifyClaude();
    else if (platform.key === 'huggingchat') await verifyHuggingChat();

    sessionStatus.textContent = 'Logged in — ready to extract all conversations.';
    sessionStatus.className   = 'status-line ok';
    controls.style.display    = 'block';
    extractBtn.textContent    = '⬇  Download All Conversations';
    extractBtn.onclick        = runAPIExtraction;
  } catch (e) {
    sessionStatus.textContent = e.message;
    sessionStatus.className   = 'status-line error';
  }
}

async function runAPIExtraction() {
  extractBtn.disabled              = true;
  progressSection.style.display   = 'block';
  logSection.style.display        = 'none';

  try {
    let files;
    if      (activePlatform.key === 'chatgpt')     files = await extractChatGPT();
    else if (activePlatform.key === 'claude')      files = await extractClaude();
    else if (activePlatform.key === 'huggingchat') files = await extractHuggingChat();
    else throw new Error('Unknown platform key: ' + activePlatform.key);

    setStatus('Building ZIP…', 'info');
    const zipName = activePlatform.name.toLowerCase().replace(/[\s/]+/g, '_') + '_conversations.zip';
    triggerDownload(buildZip(files), zipName);

    setStatus(`Done! ${files.length} conversation${files.length !== 1 ? 's' : ''} saved.`, 'ok');
    setProgress(files.length, files.length);
    showLog(`Downloaded: ${zipName}`, 'ok');
  } catch (e) {
    setStatus('Error: ' + e.message, 'error');
    showLog(e.message, 'error');
  } finally {
    extractBtn.disabled = false;
  }
}

// ─── DOM mode ────────────────────────────────────────────────────────────────
function initDOMMode() {
  sessionStatus.textContent = 'Open a conversation, then click Extract.';
  sessionStatus.className   = 'status-line neutral';
  controls.style.display    = 'block';
  extractBtn.textContent    = '⬇  Extract Current Conversation';
  extractBtn.onclick        = runDOMExtraction;
}

async function runDOMExtraction() {
  extractBtn.disabled              = true;
  progressSection.style.display   = 'block';
  logSection.style.display        = 'none';
  setStatus('Reading conversation from page…', 'info');
  setProgress(0, 0);

  try {
    const result = await chrome.tabs.sendMessage(activeTabId, { type: 'EXTRACT' });

    if (!result?.messages?.length) {
      throw new Error('No messages found. Make sure a conversation is open and fully loaded.');
    }

    const text     = formatDOMResult(result);
    const filename = sanitize(result.title || activePlatform.name) + '.txt';
    triggerDownload(new Blob([text], { type: 'text/plain' }), filename);

    setStatus(`Done! Extracted ${result.messages.length} messages.`, 'ok');
    setProgress(1, 1);
    showLog(`Saved: ${filename}`, 'ok');
  } catch (e) {
    const msg = e.message?.includes('Could not establish connection')
      ? 'Cannot connect to page. Refresh the page and reopen the panel.'
      : 'Error: ' + e.message;
    setStatus(msg, 'error');
  } finally {
    extractBtn.disabled = false;
  }
}

function formatDOMResult({ title, platform, url, messages }) {
  let out = '';
  out += `Platform: ${platform || activePlatform.name}\n`;
  out += `Title:    ${title || 'Untitled'}\n`;
  if (url) out += `URL:      ${url}\n`;
  out += `Date:     ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC\n`;
  out += '='.repeat(60) + '\n\n';
  for (const { role, text } of messages) out += `[${role}]\n${text}\n\n`;
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// CHATGPT  (chatgpt.com)
// Auth:  GET /api/auth/session → accessToken (Bearer JWT)
// List:  GET /backend-api/conversations?offset=N&limit=100  → {items[], total}
// Conv:  GET /backend-api/conversation/<id>  → {mapping{}, current_node}
// ════════════════════════════════════════════════════════════════════════════
let _cgToken = null;

async function verifyChatGPT() {
  _cgToken = null;
  _cgToken = await getChatGPTToken();
}

async function getChatGPTToken() {
  if (_cgToken) return _cgToken;
  let res;
  try { res = await fetch('https://chatgpt.com/api/auth/session', { credentials: 'include' }); }
  catch { throw new Error('Cannot reach chatgpt.com — are you online?'); }
  if (!res.ok) throw new Error('Session check failed. Log in to chatgpt.com first.');
  const data = await res.json();
  if (!data?.accessToken) throw new Error('Not logged in. Open chatgpt.com, log in, then reopen this panel.');
  return (_cgToken = data.accessToken);
}

async function extractChatGPT() {
  const token = await getChatGPTToken();
  setStatus('Fetching ChatGPT conversation list…', 'info');

  const all  = [];
  let offset = 0;
  let total  = null;

  while (true) {
    const data  = await cgFetch(`/conversations?offset=${offset}&limit=100&order=updated`, token);
    const items = data.items ?? data.conversations ?? [];
    if (total === null) {
      total = data.total ?? items.length;
      setStatus(`Found ${total} total conversations — downloading…`, 'info');
    }
    all.push(...items);
    setProgress(all.length, total);
    if (items.length < 100 || all.length >= total) break;
    offset += 100;
    await sleep(400);
  }

  setStatus(`Fetching content for ${all.length} conversations…`, 'info');
  const files     = [];
  const usedNames = new Set();

  for (let i = 0; i < all.length; i++) {
    const conv = all[i];
    setStatus(`Downloading ${i + 1} / ${all.length}: ${conv.title || 'Untitled'}`, 'info');
    setProgress(i + 1, all.length);
    try {
      const detail = await cgFetch(`/conversation/${conv.id}`, token);
      files.push({ name: uniqueFilename(sanitize(conv.title || 'Untitled'), usedNames), content: fmtChatGPT(detail) });
    } catch (err) {
      files.push({ name: uniqueFilename(sanitize(conv.title || conv.id), usedNames), content: `Error: ${err.message}\n` });
    }
    await sleep(150);
  }
  return files;
}

async function cgFetch(path, token) {
  const res = await fetch(`https://chatgpt.com/backend-api${path}`, {
    credentials: 'include',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/json',
      'Oai-Language': 'en-US',
    },
  });
  if (!res.ok) {
    const t = await res.text().catch(() => '');
    throw new Error(`ChatGPT API ${path} → ${res.status}. ${t.slice(0, 120)}`);
  }
  return res.json();
}

function fmtChatGPT({ title, mapping, current_node, create_time }) {
  let out = `Title: ${title || 'Untitled'}\n`;
  if (create_time) out += `Date:  ${new Date(create_time * 1000).toISOString().replace('T', ' ').slice(0, 19)} UTC\n`;
  out += '='.repeat(60) + '\n\n';
  if (!mapping || !current_node) return out + '(No messages)\n';

  // Walk from current_node → root via parent links, reverse to get chronological order
  const path    = [];
  const visited = new Set();
  let   id      = current_node;
  while (id && mapping[id] && !visited.has(id)) {
    visited.add(id);
    if (mapping[id].message) path.unshift(mapping[id].message);
    id = mapping[id].parent;
  }

  let count = 0;
  for (const msg of path) {
    const role = msg.author?.role;
    if (!role || role === 'system' || role === 'tool') continue;
    const content = msg.content; if (!content) continue;
    const text = Array.isArray(content.parts)
      ? content.parts.filter(p => typeof p === 'string').join('')
      : (content.text ?? '');
    if (!text.trim()) continue;
    out += `[${role === 'user' ? 'You' : 'ChatGPT'}]\n${text}\n\n`;
    count++;
  }
  if (!count) out += '(No text messages)\n';
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// CLAUDE  (claude.ai)
// Auth:  sessionKey cookie (sk-ant-sid01-…) — automatic via credentials:'include'
// OrgID: GET /api/organizations  → array, use last entry .uuid
// List:  GET /api/organizations/<org>/chat_conversations?sort_by=updated_at&limit=500
//        → flat array of {uuid, name, created_at, updated_at}
// Conv:  GET /api/organizations/<org>/chat_conversations/<uuid>
//        → {uuid, name, created_at, chat_messages:[{uuid,text,sender,created_at}]}
// ════════════════════════════════════════════════════════════════════════════
let _claudeOrgId = null;

async function verifyClaude() {
  _claudeOrgId = null;
  _claudeOrgId = await getClaudeOrgId();
}

async function getClaudeOrgId() {
  if (_claudeOrgId) return _claudeOrgId;
  // /api/organizations returns an array of orgs; use the last one (most recent / default)
  const orgs = await claudeFetch('/api/organizations');
  const list  = Array.isArray(orgs) ? orgs : [orgs];
  const id    = list[list.length - 1]?.uuid;
  if (!id) throw new Error('Could not find Claude org ID. Are you logged in to claude.ai?');
  return (_claudeOrgId = id);
}

async function extractClaude() {
  const orgId = await getClaudeOrgId();
  setStatus('Fetching Claude conversation list…', 'info');

  // Fetch all conversations in one call (no confirmed cursor pagination)
  const data  = await claudeFetch(`/api/organizations/${orgId}/chat_conversations?sort_by=updated_at&limit=500`);
  const all   = Array.isArray(data) ? data : (data.conversations ?? []);
  const total = all.length;
  setStatus(`Found ${total} total conversations — downloading…`, 'info');
  setProgress(0, total);

  const files     = [];
  const usedNames = new Set();

  for (let i = 0; i < all.length; i++) {
    const conv = all[i];
    setStatus(`Downloading ${i + 1} / ${total}: ${conv.name || 'Untitled'}`, 'info');
    setProgress(i + 1, total);
    try {
      const detail = await claudeFetch(`/api/organizations/${orgId}/chat_conversations/${conv.uuid}`);
      files.push({ name: uniqueFilename(sanitize(conv.name || 'Untitled'), usedNames), content: fmtClaude(detail) });
    } catch (err) {
      files.push({ name: uniqueFilename(sanitize(conv.name || conv.uuid), usedNames), content: `Error: ${err.message}\n` });
    }
    await sleep(150);
  }
  return files;
}

async function claudeFetch(path) {
  const res = await fetch(`https://claude.ai${path}`, {
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw new Error('Not logged in to Claude. Log in at claude.ai first.');
    throw new Error(`Claude API error ${res.status} at ${path}`);
  }
  return res.json();
}

function fmtClaude({ name, created_at, chat_messages = [] }) {
  let out = `Title: ${name || 'Untitled'}\n`;
  if (created_at) out += `Date:  ${created_at.slice(0, 10)}\n`;
  out += '='.repeat(60) + '\n\n';
  let count = 0;
  for (const msg of chat_messages) {
    const role = msg.sender === 'human' ? 'You' : 'Claude';
    // text field is the main content; some newer versions use content[] array
    const text = (typeof msg.text === 'string' ? msg.text : '')
              || msg.content?.find?.(c => c.type === 'text')?.text
              || '';
    if (!text.trim()) continue;
    out += `[${role}]\n${text}\n\n`;
    count++;
  }
  if (!count) out += '(No text messages)\n';
  return out;
}

// ════════════════════════════════════════════════════════════════════════════
// HUGGINGCHAT  (huggingface.co/chat)
// Auth:  hf-chat session cookie — automatic via credentials:'include'
// List:  GET /chat/api/v2/conversations  → array of {id, title, model, …}
//        fallback: GET /chat/conversations (older endpoint)
// Conv:  GET /chat/api/v2/conversations/<id>
//        → {id, title, model, messages:[{id,from,content,ancestors,children}]}
// Messages: tree structure; from='user'|'assistant'
// ════════════════════════════════════════════════════════════════════════════
async function verifyHuggingChat() {
  // Just attempt to list — will throw 401 if not logged in
  await listHuggingChatConversations();
}

async function listHuggingChatConversations() {
  // Try v2 endpoint first (confirmed by open-source chat-ui repo)
  for (const path of ['/chat/api/v2/conversations', '/chat/conversations']) {
    try {
      const data = await hfFetch(path);
      if (Array.isArray(data)) return data;
      if (data?.conversations) return data.conversations;
    } catch (e) {
      if (e.message.includes('401') || e.message.includes('403')) throw e;
      // Try next endpoint
    }
  }
  throw new Error('Could not list HuggingChat conversations. Are you logged in at huggingface.co/chat?');
}

async function extractHuggingChat() {
  setStatus('Fetching HuggingChat conversation list…', 'info');
  const all   = await listHuggingChatConversations();
  const total = all.length;
  setStatus(`Found ${total} total conversations — downloading…`, 'info');
  setProgress(0, total);

  const files     = [];
  const usedNames = new Set();

  for (let i = 0; i < all.length; i++) {
    const conv = all[i];
    setStatus(`Downloading ${i + 1} / ${total}: ${conv.title || 'Untitled'}`, 'info');
    setProgress(i + 1, total);
    try {
      const detail = await hfFetch(`/chat/api/v2/conversations/${conv.id}`);
      files.push({ name: uniqueFilename(sanitize(conv.title || 'Untitled'), usedNames), content: fmtHuggingChat(detail) });
    } catch (err) {
      files.push({ name: uniqueFilename(sanitize(conv.title || conv.id), usedNames), content: `Error: ${err.message}\n` });
    }
    await sleep(150);
  }
  return files;
}

async function hfFetch(path) {
  const res = await fetch(`https://huggingface.co${path}`, {
    credentials: 'include',
    headers: { 'Accept': 'application/json' },
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw new Error('Not logged in to HuggingFace. Log in at huggingface.co/chat first.');
    throw new Error(`HuggingChat API error ${res.status} at ${path}`);
  }
  return res.json();
}

function fmtHuggingChat({ title, model, messages = [] }) {
  let out = `Title: ${title || 'Untitled'}\n`;
  if (model) out += `Model: ${model}\n`;
  out += '='.repeat(60) + '\n\n';

  // Messages are a tree (ancestors[] + children[]). Walk from root → current leaf.
  const byId = {};
  for (const m of messages) byId[m.id] = m;

  const roots = messages.filter(m => !m.ancestors?.length);
  const path  = [];
  let   cur   = roots[0];
  while (cur) {
    path.push(cur);
    const kids = cur.children ?? [];
    cur = kids.length ? byId[kids[kids.length - 1]] : null;
  }

  // Fallback to linear order if tree walk found nothing
  const toRender = path.length > 1 ? path : messages;

  let count = 0;
  for (const msg of toRender) {
    if (msg.from !== 'user' && msg.from !== 'assistant') continue;
    const text = msg.content ?? '';
    if (!text.trim()) continue;
    out += `[${msg.from === 'user' ? 'You' : 'HuggingChat'}]\n${text}\n\n`;
    count++;
  }
  if (!count) out += '(No text messages)\n';
  return out;
}

// ─── Filename utilities ───────────────────────────────────────────────────────
function sanitize(name) {
  return (name || 'conversation')
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, '_')
    .slice(0, 80).trim() || 'conversation';
}

function uniqueFilename(base, used) {
  let name = `${base}.txt`;
  if (!used.has(name)) { used.add(name); return name; }
  let i = 2;
  while (used.has(`${base}_${i}.txt`)) i++;
  const u = `${base}_${i}.txt`;
  used.add(u); return u;
}

// ─── Pure-JS ZIP writer ───────────────────────────────────────────────────────
function buildZip(files) {
  const enc        = new TextEncoder();
  const localParts = [];
  const centralDir = [];
  const crcTable   = makeCrcTable();
  let   offset     = 0;
  const { dosDate, dosTime } = dosDateTime();

  for (const { name, content } of files) {
    const nb = enc.encode(name), db = enc.encode(content);
    const crc = crc32(crcTable, db), sz = db.length;

    const lh = new Uint8Array(30 + nb.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0,0x04034b50,true); lv.setUint16(4,20,true); lv.setUint16(6,0x0800,true);
    lv.setUint16(8,0,true); lv.setUint16(10,dosTime,true); lv.setUint16(12,dosDate,true);
    lv.setUint32(14,crc,true); lv.setUint32(18,sz,true); lv.setUint32(22,sz,true);
    lv.setUint16(26,nb.length,true); lv.setUint16(28,0,true); lh.set(nb,30);
    const fo = offset; localParts.push(lh, db); offset += lh.length + sz;

    const cd = new Uint8Array(46 + nb.length); const cv = new DataView(cd.buffer);
    cv.setUint32(0,0x02014b50,true); cv.setUint16(4,20,true); cv.setUint16(6,20,true);
    cv.setUint16(8,0x0800,true); cv.setUint16(10,0,true); cv.setUint16(12,dosTime,true);
    cv.setUint16(14,dosDate,true); cv.setUint32(16,crc,true); cv.setUint32(20,sz,true);
    cv.setUint32(24,sz,true); cv.setUint16(28,nb.length,true); cv.setUint16(30,0,true);
    cv.setUint16(32,0,true); cv.setUint16(34,0,true); cv.setUint16(36,0,true);
    cv.setUint32(38,0,true); cv.setUint32(42,fo,true); cd.set(nb,46);
    centralDir.push(cd);
  }

  const cdo  = offset;
  const cdsz = centralDir.reduce((s,b)=>s+b.length,0);
  const eocd = new Uint8Array(22); const ev = new DataView(eocd.buffer);
  ev.setUint32(0,0x06054b50,true); ev.setUint16(4,0,true); ev.setUint16(6,0,true);
  ev.setUint16(8,files.length,true); ev.setUint16(10,files.length,true);
  ev.setUint32(12,cdsz,true); ev.setUint32(16,cdo,true); ev.setUint16(20,0,true);

  const all = [...localParts,...centralDir,eocd];
  const buf = new Uint8Array(all.reduce((s,b)=>s+b.length,0));
  let p = 0; for (const c of all) { buf.set(c,p); p+=c.length; }
  return new Blob([buf],{type:'application/zip'});
}

function makeCrcTable() {
  const t = new Uint32Array(256);
  for (let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);t[n]=c;}
  return t;
}
function crc32(t,d){let c=0xFFFFFFFF;for(let i=0;i<d.length;i++)c=(c>>>8)^t[(c^d[i])&0xFF];return(c^0xFFFFFFFF)>>>0;}
function dosDateTime(){const d=new Date();return{dosDate:((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate(),dosTime:(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1)};}

// ─── Download ─────────────────────────────────────────────────────────────────
function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a   = Object.assign(document.createElement('a'),{href:url,download:filename});
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
