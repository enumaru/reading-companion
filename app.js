/**
 * 読書メモ AI (Reading Companion) — Android One-Handed PWA
 * Gemini API (via GAS) + Notion DB_Reading list Direct Sync
 */

const STORAGE_KEYS = {
  SETTINGS: 'reading_companion_settings_v1',
  ACTIVE_BOOK: 'reading_companion_active_book_v1',
  TAB: 'reading_companion_tab_v1'
};

const state = {
  settings: loadSettings(),
  activeBook: loadActiveBook(),
  tab: localStorage.getItem(STORAGE_KEYS.TAB) || 'word',
  pickerStatus: '',
  booksCache: [],
  notes: { words: [], quotes: [] },
  busy: false
};

const el = {
  statusPill: document.getElementById('status-pill'),
  statusText: document.getElementById('status-text'),
  btnSettings: document.getElementById('btn-settings'),
  btnOpenPicker: document.getElementById('btn-open-book-picker'),
  activeCover: document.getElementById('active-book-cover'),
  activeCoverEmpty: document.getElementById('active-book-cover-empty'),
  activeStatus: document.getElementById('active-book-status'),
  activeKind: document.getElementById('active-book-kind'),
  activeStartBadge: document.getElementById('active-book-start-badge'),
  activeTitle: document.getElementById('active-book-title'),
  activeAuthor: document.getElementById('active-book-author'),
  activeNotionLink: document.getElementById('active-book-notion-link'),
  btnToggleMeta: document.getElementById('btn-toggle-meta'),
  bookMetaBar: document.getElementById('book-meta-bar'),
  inputStartDate: document.getElementById('input-start-date'),
  inputEndDate: document.getElementById('input-end-date'),
  btnStartToday: document.getElementById('btn-start-today'),
  btnEndToday: document.getElementById('btn-end-today'),
  selectBookStatus: document.getElementById('select-book-status'),
  btnSaveBookMeta: document.getElementById('btn-save-book-meta'),
  panelWord: document.getElementById('panel-word'),
  panelQuote: document.getElementById('panel-quote'),
  tabWord: document.getElementById('tab-word'),
  tabQuote: document.getElementById('tab-quote'),
  wordForm: document.getElementById('word-form'),
  inputWord: document.getElementById('input-word'),
  inputWordContext: document.getElementById('input-word-context'),
  btnLookupWord: document.getElementById('btn-lookup-word'),
  wordResultCard: document.getElementById('word-result-card'),
  resultWordHead: document.getElementById('result-word-head'),
  resultSaveBadge: document.getElementById('result-save-badge'),
  resultMeaning: document.getElementById('result-meaning'),
  resultNuance: document.getElementById('result-nuance'),
  btnRefreshWord: document.getElementById('btn-refresh-notes-word'),
  wordNotesList: document.getElementById('word-notes-list'),
  wordNotesEmpty: document.getElementById('word-notes-empty'),
  quoteForm: document.getElementById('quote-form'),
  inputQuotePage: document.getElementById('input-quote-page'),
  inputQuoteContent: document.getElementById('input-quote-content'),
  inputQuoteImpression: document.getElementById('input-quote-impression'),
  btnVoiceQuote: document.getElementById('btn-voice-quote'),
  btnVoiceImpression: document.getElementById('btn-voice-impression'),
  btnAiHint: document.getElementById('btn-ai-hint'),
  btnSaveQuote: document.getElementById('btn-save-quote'),
  btnRefreshQuote: document.getElementById('btn-refresh-notes-quote'),
  quoteNotesList: document.getElementById('quote-notes-list'),
  quoteNotesEmpty: document.getElementById('quote-notes-empty'),
  pickerModal: document.getElementById('book-picker-modal'),
  btnClosePicker: document.getElementById('btn-close-picker'),
  pickerSearchInput: document.getElementById('picker-search-input'),
  btnPickerSearch: document.getElementById('btn-picker-search'),
  pickerLoading: document.getElementById('picker-loading'),
  pickerBookList: document.getElementById('picker-book-list'),
  settingsModal: document.getElementById('settings-modal'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  settingGasUrl: document.getElementById('setting-gas-url'),
  settingSecret: document.getElementById('setting-secret'),
  btnTestGas: document.getElementById('btn-test-gas'),
  testResult: document.getElementById('test-result'),
  btnGenerateQr: document.getElementById('btn-generate-qr'),
  qrContainer: document.getElementById('qr-container'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  toast: document.getElementById('toast')
};

init();

function init() {
  importSetupFromUrlHash();
  registerServiceWorker();
  renderTab();
  renderActiveBook();
  updateStatusPill();
  bindEvents();

  if (state.settings.gasUrl) {
    verifyConnectionSilent();
    if (state.activeBook && state.activeBook.id) {
      loadBookNotes(state.activeBook.id);
    } else {
      autoSelectFirstReadingBook();
    }
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (raw) {
      const p = JSON.parse(raw);
      return { gasUrl: (p.gasUrl || '').trim(), secret: (p.secret || '').trim() };
    }
  } catch (_) {}
  return { gasUrl: '', secret: '' };
}

function saveSettingsToStorage() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
}

function loadActiveBook() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_BOOK);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

function saveActiveBook(book) {
  state.activeBook = book;
  localStorage.setItem(STORAGE_KEYS.ACTIVE_BOOK, JSON.stringify(book));
  renderActiveBook();
}

function importSetupFromUrlHash() {
  if (!location.hash || !location.hash.includes('setup=')) return;
  try {
    const params = new URLSearchParams(location.hash.slice(1));
    const encoded = params.get('setup');
    if (!encoded) return;
    const jsonStr = decodeURIComponent(escape(atob(encoded)));
    const imported = JSON.parse(jsonStr);
    if (imported && typeof imported.gasUrl === 'string') {
      state.settings = {
        gasUrl: imported.gasUrl.trim(),
        secret: (imported.secret || '').trim()
      };
      saveSettingsToStorage();
      history.replaceState(null, '', location.pathname + location.search);
      setTimeout(() => showToast('✅ 連携設定を取り込みました！'), 250);
    }
  } catch (_) {}
}

function bindEvents() {
  el.tabWord.addEventListener('click', () => setTab('word'));
  el.tabQuote.addEventListener('click', () => setTab('quote'));

  el.btnSettings.addEventListener('click', openSettingsModal);
  el.statusPill.addEventListener('click', openSettingsModal);
  el.btnCloseSettings.addEventListener('click', () => el.settingsModal.classList.add('hidden'));
  el.settingsModal.addEventListener('click', (e) => {
    if (e.target === el.settingsModal) el.settingsModal.classList.add('hidden');
  });
  el.btnSaveSettings.addEventListener('click', handleSaveSettings);
  el.btnTestGas.addEventListener('click', handleTestConnection);
  el.btnGenerateQr.addEventListener('click', handleGenerateQr);

  el.btnOpenPicker.addEventListener('click', openBookPicker);
  el.btnClosePicker.addEventListener('click', () => el.pickerModal.classList.add('hidden'));
  el.pickerModal.addEventListener('click', (e) => {
    if (e.target === el.pickerModal) el.pickerModal.classList.add('hidden');
  });
  el.btnPickerSearch.addEventListener('click', () => fetchBooksForPicker(el.pickerSearchInput.value.trim(), ''));
  el.pickerSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      fetchBooksForPicker(el.pickerSearchInput.value.trim(), '');
    }
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      el.pickerSearchInput.value = '';
      state.pickerStatus = chip.dataset.status || '';
      fetchBooksForPicker('', state.pickerStatus);
    });
  });

  el.wordForm.addEventListener('submit', handleWordLookupSubmit);
  el.quoteForm.addEventListener('submit', handleQuoteSubmit);
  el.btnAiHint.addEventListener('click', handleAiImpressionHint);
  el.btnVoiceQuote.addEventListener('click', () => toggleVoiceInput('quote'));
  el.btnVoiceImpression.addEventListener('click', () => toggleVoiceInput('impression'));

  const refreshFn = () => {
    if (state.activeBook?.id) loadBookNotes(state.activeBook.id, true);
  };
  el.btnRefreshWord.addEventListener('click', refreshFn);
  el.btnRefreshQuote.addEventListener('click', refreshFn);

  el.btnToggleMeta.addEventListener('click', () => {
    const isHidden = el.bookMetaBar.classList.toggle('hidden');
    el.btnToggleMeta.textContent = isHidden ? '📅 開始日・読了日を編集 ▾' : '📅 開始日・読了日を閉じる ▴';
  });
  el.btnStartToday.addEventListener('click', () => {
    el.inputStartDate.value = getTodayIso();
  });
  el.btnEndToday.addEventListener('click', () => {
    el.inputEndDate.value = getTodayIso();
  });
  el.btnSaveBookMeta.addEventListener('click', handleSaveBookMeta);
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function setTab(tab) {
  state.tab = tab;
  localStorage.setItem(STORAGE_KEYS.TAB, tab);
  renderTab();
}

function renderTab() {
  const isWord = state.tab === 'word';
  el.panelWord.classList.toggle('hidden', !isWord);
  el.panelQuote.classList.toggle('hidden', isWord);
  el.tabWord.classList.toggle('active', isWord);
  el.tabQuote.classList.toggle('active', !isWord);
}

function renderActiveBook() {
  const b = state.activeBook;
  if (!b) {
    el.activeTitle.textContent = '本を選択してください（タップ）';
    el.activeAuthor.textContent = 'Notion「DB_Reading list」から自動取得';
    el.activeStatus.textContent = '未選択';
    el.activeKind.classList.add('hidden');
    el.activeStartBadge.classList.add('hidden');
    el.activeCover.classList.add('hidden');
    el.activeCoverEmpty.classList.remove('hidden');
    el.activeNotionLink.classList.add('hidden');
    el.btnToggleMeta.classList.add('hidden');
    el.bookMetaBar.classList.add('hidden');
    return;
  }

  el.activeTitle.textContent = b.title;
  el.activeAuthor.textContent = b.author || '著者未設定';
  el.activeStatus.textContent = b.status || '書籍';
  if (b.kind) {
    el.activeKind.textContent = b.kind;
    el.activeKind.classList.remove('hidden');
  } else {
    el.activeKind.classList.add('hidden');
  }

  if (b.startDate) {
    el.activeStartBadge.textContent = `開始: ${b.startDate}`;
    el.activeStartBadge.classList.remove('hidden');
  } else {
    el.activeStartBadge.classList.add('hidden');
  }

  el.inputStartDate.value = b.startDate || '';
  el.inputEndDate.value = b.endDate || '';
  el.selectBookStatus.value = b.status || '読書中';
  el.btnToggleMeta.classList.remove('hidden');

  if (b.cover) {
    el.activeCover.src = b.cover;
    el.activeCover.classList.remove('hidden');
    el.activeCoverEmpty.classList.add('hidden');
  } else {
    el.activeCover.classList.add('hidden');
    el.activeCoverEmpty.classList.remove('hidden');
  }

  if (b.url) {
    el.activeNotionLink.href = b.url;
    el.activeNotionLink.classList.remove('hidden');
  }
}

async function handleSaveBookMeta() {
  if (state.busy || !state.activeBook?.id) return;
  if (!state.settings.gasUrl) {
    openSettingsModal();
    return;
  }

  state.busy = true;
  el.btnSaveBookMeta.disabled = true;
  el.btnSaveBookMeta.textContent = '更新中...';

  try {
    const res = await callGas({
      action: 'reading_update_book_meta',
      pageId: state.activeBook.id,
      startDate: el.inputStartDate.value || '',
      endDate: el.inputEndDate.value || '',
      status: el.selectBookStatus.value
    });

    if (res?.ok && res.book) {
      saveActiveBook(res.book);
      el.bookMetaBar.classList.add('hidden');
      el.btnToggleMeta.textContent = '📅 開始日・読了日を編集 ▾';
      showToast('✅ Notionの開始日・ステータスを更新しました');
    } else {
      showToast(`❌ 更新エラー: ${res?.error || ''}`);
    }
  } catch (_) {
    showToast('❌ 通信エラーが発生しました');
  } finally {
    state.busy = false;
    el.btnSaveBookMeta.disabled = false;
    el.btnSaveBookMeta.textContent = '💾 日付・状態を更新';
  }
}

/* ============================================================================
 * Book Picker & Existing Notes
 * ============================================================================ */
async function autoSelectFirstReadingBook() {
  try {
    const res = await callGas({ action: 'reading_list_books', statusFilter: '読書中' });
    if (res?.ok && Array.isArray(res.books) && res.books.length > 0) {
      saveActiveBook(res.books[0]);
      loadBookNotes(res.books[0].id);
    }
  } catch (_) {}
}

function openBookPicker() {
  if (!state.settings.gasUrl) {
    openSettingsModal();
    showToast('⚠️ 先にGAS WebアプリURLを設定してください');
    return;
  }
  el.pickerModal.classList.remove('hidden');
  fetchBooksForPicker(el.pickerSearchInput.value.trim(), state.pickerStatus);
}

async function fetchBooksForPicker(query, statusFilter) {
  el.pickerLoading.classList.remove('hidden');
  el.pickerBookList.innerHTML = '';
  try {
    const res = await callGas({
      action: 'reading_list_books',
      query: query || '',
      statusFilter: statusFilter || ''
    });
    if (!res?.ok) {
      showToast(`❌ 取得エラー: ${res?.error || 'GASエラー'}`);
      return;
    }
    state.booksCache = res.books || [];
    renderPickerBooks(state.booksCache);
  } catch (_) {
    showToast('❌ Notion書籍一覧の取得に失敗しました');
  } finally {
    el.pickerLoading.classList.add('hidden');
  }
}

function renderPickerBooks(books) {
  el.pickerBookList.innerHTML = '';
  if (books.length === 0) {
    el.pickerBookList.innerHTML = '<li class="notes-empty">該当する書籍が見つかりません</li>';
    return;
  }

  for (const b of books) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `picker-book-item${state.activeBook?.id === b.id ? ' selected' : ''}`;

    if (b.cover) {
      const img = document.createElement('img');
      img.className = 'active-book-cover';
      img.src = b.cover;
      btn.appendChild(img);
    } else {
      const empty = document.createElement('div');
      empty.className = 'active-book-cover-empty';
      empty.textContent = '📖';
      btn.appendChild(empty);
    }

    const info = document.createElement('div');
    info.className = 'active-book-info';

    const badges = document.createElement('div');
    badges.className = 'active-book-badges';
    if (b.status) {
      const st = document.createElement('span');
      st.className = 'mini-badge badge-reading';
      st.textContent = b.status;
      badges.appendChild(st);
    }
    if (b.kind) {
      const kd = document.createElement('span');
      kd.className = 'mini-badge badge-kind';
      kd.textContent = b.kind;
      badges.appendChild(kd);
    }
    if (b.startDate) {
      const sd = document.createElement('span');
      sd.className = 'mini-badge badge-date';
      sd.textContent = `開始:${b.startDate}`;
      badges.appendChild(sd);
    }

    const title = document.createElement('div');
    title.className = 'active-book-title';
    title.textContent = b.title;

    const author = document.createElement('div');
    author.className = 'active-book-author';
    author.textContent = b.author || '';

    info.appendChild(badges);
    info.appendChild(title);
    info.appendChild(author);
    btn.appendChild(info);

    btn.addEventListener('click', () => {
      saveActiveBook(b);
      el.pickerModal.classList.add('hidden');
      el.wordResultCard.classList.add('hidden');
      loadBookNotes(b.id);
      showToast(`📖 「${b.title}」を選択しました`);
    });

    li.appendChild(btn);
    el.pickerBookList.appendChild(li);
  }
}

async function loadBookNotes(pageId, showFeedback) {
  if (!state.settings.gasUrl || !pageId) return;
  try {
    const res = await callGas({ action: 'reading_get_notes', pageId });
    if (res?.ok) {
      state.notes = { words: res.words || [], quotes: res.quotes || [] };
      renderNotes();
      if (showFeedback) showToast('↻ Notionの最新メモを読み込みました');
    }
  } catch (_) {}
}

function renderNotes() {
  // Words
  el.wordNotesList.innerHTML = '';
  if (state.notes.words.length === 0) {
    el.wordNotesEmpty.classList.remove('hidden');
  } else {
    el.wordNotesEmpty.classList.add('hidden');
    for (const w of [...state.notes.words].reverse()) {
      const li = document.createElement('li');
      li.className = 'note-item';
      li.textContent = w.text;
      el.wordNotesList.appendChild(li);
    }
  }

  // Quotes
  el.quoteNotesList.innerHTML = '';
  if (state.notes.quotes.length === 0) {
    el.quoteNotesEmpty.classList.remove('hidden');
  } else {
    el.quoteNotesEmpty.classList.add('hidden');
    for (const q of [...state.notes.quotes].reverse()) {
      const li = document.createElement('li');
      li.className = 'note-item';
      if (q.page) {
        const pTag = document.createElement('span');
        pTag.className = 'quote-page-tag';
        pTag.textContent = `p.${q.page}`;
        li.appendChild(pTag);
      }
      if (q.content) {
        const cDiv = document.createElement('div');
        cDiv.className = 'quote-content-text';
        cDiv.textContent = q.content;
        li.appendChild(cDiv);
      }
      if (q.impression) {
        const iDiv = document.createElement('div');
        iDiv.className = 'quote-imp-text';
        iDiv.textContent = `💭 ${q.impression}`;
        li.appendChild(iDiv);
      }
      el.quoteNotesList.appendChild(li);
    }
  }
}

/* ============================================================================
 * Gemini Word Lookup + Auto-Save to Notion
 * ============================================================================ */
async function handleWordLookupSubmit(e) {
  e.preventDefault();
  if (state.busy) return;
  if (!state.settings.gasUrl) {
    openSettingsModal();
    showToast('⚠️ 先にGAS WebアプリURLを設定してください');
    return;
  }
  if (!state.activeBook?.id) {
    openBookPicker();
    showToast('📖 先に記録する本を選択してください');
    return;
  }

  const word = el.inputWord.value.trim();
  const extraContext = el.inputWordContext.value.trim();
  if (!word) return;

  state.busy = true;
  el.btnLookupWord.disabled = true;
  el.btnLookupWord.textContent = '✨ Geminiで解説＆Notion記録中...';
  el.inputWord.blur();

  try {
    const res = await callGas({
      action: 'reading_lookup_word',
      pageId: state.activeBook.id,
      bookTitle: state.activeBook.title,
      bookKind: state.activeBook.kind,
      word,
      extraContext,
      autoSave: true
    });

    if (!res?.ok) {
      showToast(`❌ エラー: ${res?.error || '取得に失敗しました'}`);
      return;
    }

    const head = res.reading && res.reading !== res.word ? `${res.word}（${res.reading}）` : res.word;
    el.resultWordHead.textContent = head;
    el.resultMeaning.textContent = res.meaning || '';
    if (res.nuance) {
      el.resultNuance.textContent = `💡 ${res.nuance}`;
      el.resultNuance.classList.remove('hidden');
    } else {
      el.resultNuance.classList.add('hidden');
    }

    el.resultSaveBadge.classList.remove('save-ok', 'save-err');
    if (res.saved) {
      el.resultSaveBadge.classList.add('save-ok');
      el.resultSaveBadge.textContent = '✅ Notion記録済み';
      state.notes.words.push({ id: 'local_' + Date.now(), text: res.savedLine });
      renderNotes();
      el.inputWord.value = '';
      el.inputWordContext.value = '';
      showToast(`✅ 「${res.word}」をNotionへ自動記録しました`);
    } else {
      el.resultSaveBadge.classList.add('save-err');
      el.resultSaveBadge.textContent = '⚠️ Notion保存エラー';
      showToast(`⚠️ 解説は取得できましたがNotion追記失敗: ${res.saveError || ''}`);
    }

    el.wordResultCard.classList.remove('hidden');
  } catch (_) {
    showToast('❌ 通信エラーが発生しました');
  } finally {
    state.busy = false;
    el.btnLookupWord.disabled = false;
    el.btnLookupWord.textContent = '✨ 意味を調べてNotionへ即記録';
  }
}

/* ============================================================================
 * Quote & Impression -> Notion Table + Gemini Hint
 * ============================================================================ */
async function handleQuoteSubmit(e) {
  e.preventDefault();
  if (state.busy) return;
  if (!state.settings.gasUrl) {
    openSettingsModal();
    return;
  }
  if (!state.activeBook?.id) {
    openBookPicker();
    showToast('📖 先に記録する本を選択してください');
    return;
  }

  const pageNum = el.inputQuotePage.value.trim();
  const content = el.inputQuoteContent.value.trim();
  const impression = el.inputQuoteImpression.value.trim();
  if (!content && !impression) {
    showToast('⚠️ 引用内容または所感を入力してください');
    return;
  }

  state.busy = true;
  el.btnSaveQuote.disabled = true;
  el.btnSaveQuote.textContent = '💾 Notion「引用」テーブルへ追記中...';

  try {
    const res = await callGas({
      action: 'reading_add_quote',
      pageId: state.activeBook.id,
      pageNum,
      content,
      impression
    });

    if (!res?.ok) {
      showToast(`❌ 保存エラー: ${res?.error || ''}`);
      return;
    }

    state.notes.quotes.push({ id: 'local_' + Date.now(), page: pageNum, content, impression });
    renderNotes();
    el.inputQuotePage.value = '';
    el.inputQuoteContent.value = '';
    el.inputQuoteImpression.value = '';
    showToast('✅ Notion「引用」テーブルへ追記しました！');
  } catch (_) {
    showToast('❌ 通信エラーが発生しました');
  } finally {
    state.busy = false;
    el.btnSaveQuote.disabled = false;
    el.btnSaveQuote.textContent = '💾 Notion「引用」テーブルへ追記';
  }
}

async function handleAiImpressionHint() {
  const content = el.inputQuoteContent.value.trim();
  if (!content) {
    showToast('⚠️ 先に「内容（引用文）」を入力してください');
    return;
  }
  if (!state.settings.gasUrl) {
    openSettingsModal();
    return;
  }

  el.btnAiHint.disabled = true;
  el.btnAiHint.textContent = '✨ 生成中...';
  try {
    const res = await callGas({
      action: 'reading_ai_impression',
      bookTitle: state.activeBook?.title || '',
      bookKind: state.activeBook?.kind || '',
      content
    });
    if (res?.ok && res.hint) {
      el.inputQuoteImpression.value = res.hint;
      showToast('✨ 所感ヒントを入力しました（自由に編集して保存できます）');
    } else {
      showToast(`❌ ヒント生成エラー: ${res?.error || ''}`);
    }
  } catch (_) {
    showToast('❌ Geminiとの通信に失敗しました');
  } finally {
    el.btnAiHint.disabled = false;
    el.btnAiHint.textContent = '✨ Geminiで所感ヒント';
  }
}

/* ============================================================================
 * Settings, GAS Bridge & QR Transfer
 * ============================================================================ */
async function callGas(payload) {
  const body = { ...payload, secret: state.settings.secret };
  const res = await fetch(state.settings.gasUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
    redirect: 'follow'
  });
  return JSON.parse(await res.text());
}

function openSettingsModal() {
  el.settingGasUrl.value = state.settings.gasUrl;
  el.settingSecret.value = state.settings.secret;
  el.testResult.classList.add('hidden');
  el.qrContainer.classList.add('hidden');
  el.settingsModal.classList.remove('hidden');
}

function handleSaveSettings() {
  state.settings = {
    gasUrl: el.settingGasUrl.value.trim(),
    secret: el.settingSecret.value.trim()
  };
  saveSettingsToStorage();
  el.settingsModal.classList.add('hidden');
  updateStatusPill();
  if (state.settings.gasUrl) {
    verifyConnectionSilent();
    autoSelectFirstReadingBook();
  }
  showToast('設定を保存しました');
}

async function handleTestConnection() {
  state.settings = {
    gasUrl: el.settingGasUrl.value.trim(),
    secret: el.settingSecret.value.trim()
  };
  saveSettingsToStorage();
  if (!state.settings.gasUrl) {
    showTestResult('⚠️ GAS WebアプリURLを入力してください。');
    return;
  }
  el.btnTestGas.disabled = true;
  el.btnTestGas.textContent = '確認中...';
  try {
    const res = await callGas({ action: 'reading_ping' });
    if (!res?.ok) {
      showTestResult(`❌ エラー: ${res?.error || '応答エラー'}`);
      updateStatusPill('error', '接続エラー');
      return;
    }
    const lines = [
      `✅ GAS接続OK`,
      `・Gemini API (${res.model || 'gemini'}): ${res.geminiConfigured ? 'OK（設定済み）' : '未設定'}`,
      `・Notion DB: ${res.status?.notionConfigured ? 'OK（接続済み）' : '未設定'}`
    ];
    showTestResult(lines.join('\n'));
    updateStatusPill('ok', res.geminiConfigured ? 'Gemini ＋ Notion 接続OK' : 'Geminiキー未設定');
  } catch (_) {
    showTestResult('❌ 接続失敗：GAS URLおよびデプロイ状態を確認してください。');
    updateStatusPill('error', 'GAS接続失敗');
  } finally {
    el.btnTestGas.disabled = false;
    el.btnTestGas.textContent = '🔌 Gemini ＋ Notion 接続テスト';
  }
}

async function verifyConnectionSilent() {
  try {
    const res = await callGas({ action: 'reading_ping' });
    if (res?.ok && res.geminiConfigured && res.status?.notionConfigured) {
      updateStatusPill('ok', 'Gemini ＋ Notion 接続OK');
    } else if (res?.ok) {
      updateStatusPill('error', 'API設定を確認');
    }
  } catch (_) {
    updateStatusPill('error', 'GAS未応答');
  }
}

function updateStatusPill(type, text) {
  el.statusPill.classList.remove('status-ok', 'status-error', 'status-unconfigured');
  if (!state.settings.gasUrl) {
    el.statusPill.classList.add('status-unconfigured');
    el.statusText.textContent = 'GAS未設定（タップして設定）';
    return;
  }
  if (type === 'ok') {
    el.statusPill.classList.add('status-ok');
    el.statusText.textContent = text || '接続OK';
  } else if (type === 'error') {
    el.statusPill.classList.add('status-error');
    el.statusText.textContent = text || '接続エラー';
  } else {
    el.statusText.textContent = '接続確認中...';
  }
}

function showTestResult(msg) {
  el.testResult.textContent = msg;
  el.testResult.classList.remove('hidden');
}

function handleGenerateQr() {
  state.settings = {
    gasUrl: el.settingGasUrl.value.trim(),
    secret: el.settingSecret.value.trim()
  };
  saveSettingsToStorage();
  if (!state.settings.gasUrl) {
    showToast('⚠️ 先にGAS WebアプリURLを入力してください');
    return;
  }
  if (typeof window.qrcode !== 'function') return;
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(state.settings))));
  const setupUrl = `${location.origin}${location.pathname}#setup=${encoded}`;
  const qr = window.qrcode(0, 'M');
  qr.addData(setupUrl);
  qr.make();
  el.qrContainer.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2 });
  el.qrContainer.classList.remove('hidden');
}

let activeRecognition = null;
let activeVoiceTarget = '';

function toggleVoiceInput(target) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast('⚠️ このブラウザは音声認識に未対応です（Android Chromeでご利用ください）');
    return;
  }

  // すでに同じボタンで録音中なら停止
  if (activeRecognition && activeVoiceTarget === target) {
    activeRecognition.stop();
    return;
  }

  // 別のボタンで録音中なら一旦止める
  if (activeRecognition) {
    activeRecognition.abort();
    activeRecognition = null;
    resetVoiceButtons();
  }

  const recognition = new SpeechRec();
  recognition.lang = 'ja-JP';
  recognition.interimResults = true;
  recognition.continuous = false;

  activeRecognition = recognition;
  activeVoiceTarget = target;

  const baseContent = el.inputQuoteContent.value;
  const baseImpression = el.inputQuoteImpression.value;

  if (target === 'quote') {
    el.btnVoiceQuote.classList.add('listening');
    el.btnVoiceQuote.textContent = '🔴 聞き取り中...（「〇〇ページ ～～」と話してください / タップで停止）';
  } else {
    el.btnVoiceImpression.classList.add('listening');
    el.btnVoiceImpression.textContent = '🔴 録音中...';
  }

  let finalTranscript = '';

  recognition.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += t;
      } else {
        interim += t;
      }
    }

    const combined = (finalTranscript + interim).trim();
    if (!combined) return;

    if (target === 'quote') {
      const parsed = parseVoicePageAndContent(combined);
      if (parsed.page) {
        el.inputQuotePage.value = parsed.page;
      }
      if (parsed.content) {
        el.inputQuoteContent.value = baseContent
          ? `${baseContent.trimEnd()}\n${parsed.content}`
          : parsed.content;
      }
    } else {
      el.inputQuoteImpression.value = baseImpression
        ? `${baseImpression.trimEnd()} ${combined}`
        : combined;
    }
  };

  recognition.onerror = (event) => {
    if (event.error === 'not-allowed') {
      showToast('⚠️ マイクの使用が許可されていません。ブラウザの設定でマイクを許可してください');
    } else if (event.error !== 'aborted' && event.error !== 'no-speech') {
      showToast(`⚠️ 音声認識エラー: ${event.error}`);
    }
  };

  recognition.onend = () => {
    activeRecognition = null;
    activeVoiceTarget = '';
    resetVoiceButtons();
  };

  try {
    recognition.start();
  } catch (_) {
    activeRecognition = null;
    activeVoiceTarget = '';
    resetVoiceButtons();
  }
}

function resetVoiceButtons() {
  el.btnVoiceQuote.classList.remove('listening');
  el.btnVoiceQuote.textContent = '🎤 音声入力（「〇〇ページ ～～」で自動振り分け）';
  el.btnVoiceImpression.classList.remove('listening');
  el.btnVoiceImpression.textContent = '🎤 音声で所感';
}

/**
 * 「42ページ ～～」「４２ページ、～～」「p42 ～～」等から先頭のページ番号と本文を分離
 */
function parseVoicePageAndContent(rawText) {
  const normalized = String(rawText || '')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();

  // パターン1: "42ページ ～～" / "42頁、～～" / "42P ～～"
  const mJp = normalized.match(/^(?:p\.?\s*|ページ\s*)?(\d{1,4})\s*(?:ページ|頁|p\.?|ぺーじ)(?:[\s　、,。.:：]+(.*))?$/i);
  if (mJp) {
    return {
      page: mJp[1],
      content: (mJp[2] || '').trim()
    };
  }

  // パターン2: "p42 ～～" (後ろに「ページ」がない形式)
  const mP = normalized.match(/^p\.?\s*(\d{1,4})(?:[\s　、,。.:：]+(.*))?$/i);
  if (mP) {
    return {
      page: mP[1],
      content: (mP[2] || '').trim()
    };
  }

  return {
    page: '',
    content: normalized
  };
}

let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}
