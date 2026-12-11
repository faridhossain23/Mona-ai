// ===== Mona AI frontend =====
const API = '/api/chat';
const LS_HISTORY = 'mona_history_v1';
const LS_TEMPLATES = 'mona_templates_v1';
const LS_LANG = 'mona_lang';

// Default quick templates
const DEFAULT_TEMPLATES = [
  {
    id: 'video',
    label: '🎬 ভিডিও ও কনটেন্ট আইডিয়া',
    prompt: 'আমাকে ৫টি আকর্ষণীয় ইউটিউব ভিডিও আইডিয়া দাও (টাইটেল, hook, short description) — বাংলায়।'
  },
  {
    id: 'story',
    label: '✍️ গল্প, কবিতা ও গানের কথা',
    prompt: 'একটি ছোট সুন্দর বাংলা কবিতা লিখে দাও, থিম: বিকেলের শহর।'
  },
  {
    id: 'image',
    label: '🎨 থাম্বনেইল ও ইমেজ প্রম্পট',
    prompt: 'Generate 3 detailed English image prompts for a YouTube thumbnail about "AI productivity" — cinematic, high-contrast, 16:9.'
  },
  {
    id: 'notes',
    label: '📋 হিসাব ও নোট গোছানো',
    prompt: 'নিচের নোটগুলো পরিষ্কার বুলেট পয়েন্টে গুছিয়ে দাও এবং দরকারি হিসাব করো:\n\n(এখানে লিখুন)'
  }
];

// ===== State =====
let history = load(LS_HISTORY, []);
let templates = load(LS_TEMPLATES, DEFAULT_TEMPLATES);
let currentLang = localStorage.getItem(LS_LANG) || 'bn-BD';
let isRecording = false;
let recognition = null;

// ===== Elements =====
const chatEl = document.getElementById('chat');
const inputEl = document.getElementById('input');
const sendBtn = document.getElementById('sendBtn');
const micBtn = document.getElementById('micBtn');
const clearBtn = document.getElementById('clearBtn');
const quickActionsEl = document.getElementById('quickActions');
const langSelect = document.getElementById('langSelect');
const toastEl = document.getElementById('toast');
const emptyStateEl = document.getElementById('emptyState');

// ===== Helpers =====
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
  catch { return fallback; }
}
function save(key, val) { localStorage.setItem(key, JSON.stringify(val)); }

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toastEl.classList.remove('show'), 1800);
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

// ===== Render =====
function renderTemplates() {
  quickActionsEl.innerHTML = '';
  templates.forEach(t => {
    const btn = document.createElement('button');
    btn.className = 'qa-btn';
    btn.innerHTML = `<span>${escapeHtml(t.label)}</span>` +
      (t.custom ? `<span class="x" data-x="${t.id}">✕</span>` : '');
    btn.addEventListener('click', (e) => {
      if (e.target.dataset.x) {
        e.stopPropagation();
        templates = templates.filter(x => x.id !== e.target.dataset.x);
        save(LS_TEMPLATES, templates);
        renderTemplates();
        toast('Template removed');
        return;
      }
      inputEl.value = t.prompt;
      inputEl.focus();
      autoGrow();
    });
    quickActionsEl.appendChild(btn);
  });

  const addBtn = document.createElement('button');
  addBtn.className = 'qa-btn add';
  addBtn.textContent = '＋ নিজের প্রম্পট';
  addBtn.addEventListener('click', openTemplateModal);
  quickActionsEl.appendChild(addBtn);
}

function renderChat() {
  chatEl.innerHTML = '';
  if (history.length === 0) {
    chatEl.appendChild(emptyStateEl = createEmptyState());
    return;
  }
  history.forEach(m => appendMessage(m.role, m.content, false));
  scrollBottom();
}

function createEmptyState() {
  const d = document.createElement('div');
  d.className = 'empty-state';
  d.innerHTML = `<div class="empty-emoji">🌙</div><h2>হেই মোনা!</h2><p>কীভাবে সাহায্য করতে পারি? Talk or type below.</p>`;
  return d;
}

function appendMessage(role, content, save = true) {
  if (chatEl.querySelector('.empty-state')) chatEl.innerHTML = '';
  const div = document.createElement('div');
  div.className = `msg ${role}`;
  div.textContent = content;

  if (role === 'bot') {
    const copyBtn = document.createElement('button');
    copyBtn.className = 'copy-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.onclick = () => {
      navigator.clipboard.writeText(content).then(() => toast('Copied!'));
    };
    div.appendChild(copyBtn);
  }
  chatEl.appendChild(div);
  if (save) {
    history.push({ role, content });
    save(LS_HISTORY, history);
  }
  scrollBottom();
  return div;
}

function appendTyping() {
  const div = document.createElement('div');
  div.className = 'msg bot typing';
  div.textContent = 'Mona is typing…';
  chatEl.appendChild(div);
  scrollBottom();
  return div;
}

function scrollBottom() { chatEl.scrollTop = chatEl.scrollHeight; }

// ===== Send message =====
async function sendMessage(text) {
  text = (text || inputEl.value).trim();
  if (!text) return;
  inputEl.value = '';
  autoGrow();
  appendMessage('user', text);

  const typing = appendTyping();
  try {
    const payload = history.map(m => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: m.content }));
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: payload })
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    typing.remove();
    appendMessage('bot', data.reply || '(empty)');
    speakIfVoiceFlow(data.reply);
  } catch (err) {
    typing.remove();
    appendMessage('bot', '⚠️ Error: ' + (err.message || 'Something went wrong'));
  }
}

// ===== Voice =====
function setupRecognition() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { micBtn.disabled = true; micBtn.title = 'Speech not supported'; return; }
  recognition = new SR();
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.lang = currentLang;

  recognition.onresult = (e) => {
    let finalText = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript;
    }
    if (finalText) {
      inputEl.value = finalText;
      autoGrow();
    }
  };
  recognition.onend = () => {
    isRecording = false;
    micBtn.classList.remove('recording');
    if (inputEl.value.trim()) sendMessage();
  };
  recognition.onerror = (e) => {
    isRecording = false;
    micBtn.classList.remove('recording');
    toast('Mic error: ' + e.error);
  };
}

function toggleMic() {
  if (!recognition) return toast('Speech not supported');
  if (isRecording) { recognition.stop(); return; }
  recognition.lang = currentLang;
  try {
    recognition.start();
    isRecording = true;
    micBtn.classList.add('recording');
    toast('🎤 Listening...');
  } catch (e) { toast('Mic busy'); }
}

let voiceFlow = false;
function speakIfVoiceFlow(reply) {
  if (!voiceFlow) return;
  voiceFlow = false;
  const u = new SpeechSynthesisUtterance(reply.replace(/[*#_`>-]/g, ''));
  u.lang = currentLang;
  speechSynthesis.speak(u);
}

// ===== Templates modal =====
function openTemplateModal() {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  backdrop.innerHTML = `
    <div class="modal">
      <h3>নতুন প্রম্পট টেমপ্লেট</h3>
      <input id="tplLabel" placeholder="Label (e.g. ✨ Email writer)" />
      <textarea id="tplPrompt" placeholder="Prompt text…"></textarea>
      <div class="row">
        <button id="tplCancel">Cancel</button>
        <button id="tplSave" class="primary">Save</button>
      </div>
    </div>`;
  document.body.appendChild(backdrop);
  const close = () => backdrop.remove();
  backdrop.addEventListener('click', e => { if (e.target === backdrop) close(); });
  backdrop.querySelector('#tplCancel').onclick = close;
  backdrop.querySelector('#tplSave').onclick = () => {
    const label = backdrop.querySelector('#tplLabel').value.trim();
    const prompt = backdrop.querySelector('#tplPrompt').value.trim();
    if (!label || !prompt) return toast('Fill both fields');
    templates.push({ id: 'c_' + Date.now(), label, prompt, custom: true });
    save(LS_TEMPLATES, templates);
    renderTemplates();
    close();
    toast('Template saved ✓');
  };
}

// ===== Input auto-grow =====
function autoGrow() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 120) + 'px';
}

// ===== Wire up =====
sendBtn.addEventListener('click', () => sendMessage());
inputEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
inputEl.addEventListener('input', autoGrow);
micBtn.addEventListener('click', toggleMic);
clearBtn.addEventListener('click', () => {
  if (!confirm('Delete all chat history?')) return;
  history = [];
  save(LS_HISTORY, history);
  renderChat();
  toast('Cleared');
});
langSelect.value = currentLang;
langSelect.addEventListener('change', () => {
  currentLang = langSelect.value;
  localStorage.setItem(LS_LANG, currentLang);
  toast('Language: ' + currentLang);
});

// ===== Init =====
renderTemplates();
renderChat();
setupRecognition();
autoGrow();
