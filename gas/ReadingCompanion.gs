/**
 * ============================================================================
 * ReadingCompanion.gs — Gemini連携 読書メモ（単語即検索＆引用記録）バックエンド
 * ============================================================================
 * 既存の `ScannerWebApp.gs` と同じ Apps Script プロジェクトに追加して使用します。
 * Notionのトークン・DB IDは既存のスクリプトプロパティをそのまま流用し、
 * `GEMINI_API_KEY` のみをスクリプトプロパティに追加してください。
 *
 * 【対応するNotionページ構造（DB_Reading list）】
 *   - 見出し2: 「単語・熟語等メモ」 -> 1行箇条書き（• **単語（読み）**：意味）を自動挿入
 *   - 見出し2: 「引用」 -> 3列テーブル（p / 内容 / 所感）の空行再利用または末尾行追加
 *   ※テンプレート未適用の空ページの場合は見出し・テーブルを自動作成します。
 */

var READING_COMPANION_CONFIG = {
  GEMINI_MODEL: 'gemini-3.5-flash-lite',
  GEMINI_ENDPOINT_BASE: 'https://generativelanguage.googleapis.com/v1beta/models/'
};

/**
 * ScannerWebApp.gs の doPost から `reading_*` アクションを受け取るルーター
 */
function reading_handleWebAction_(action, payload) {
  if (action === 'reading_ping') {
    var hasGemini = !!(PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
    return {
      ok: true,
      geminiConfigured: hasGemini,
      model: READING_COMPANION_CONFIG.GEMINI_MODEL,
      status: isbnScanner_getConfigStatus_()
    };
  }

  if (action === 'reading_list_books') {
    return reading_listBooks_(payload.query || '', payload.statusFilter || '');
  }

  if (action === 'reading_get_notes') {
    if (!payload.pageId) return { ok: false, error: 'pageId が指定されていません。' };
    return reading_getBookNotes_(payload.pageId);
  }

  if (action === 'reading_lookup_word') {
    return reading_lookupWordAndSave_(payload);
  }

  if (action === 'reading_add_quote') {
    return reading_addQuoteRow_(payload);
  }

  if (action === 'reading_ai_impression') {
    return reading_generateImpressionHint_(payload);
  }

  if (action === 'reading_update_book_meta') {
    return reading_updateBookMeta_(payload);
  }

  return { ok: false, error: '未対応の reading action です: ' + action };
}

/**
 * GASエディタから手動実行してGemini＋Notion読書中リストの接続を確認するテスト関数
 */
function reading_testConnection() {
  var list = reading_listBooks_('', '');
  Logger.log('=== 1. Notion書籍リスト取得OK ===');
  Logger.log('取得件数: ' + (list.books ? list.books.length : 0) + '件');
  if (list.books && list.books.length > 0) {
    Logger.log('先頭書籍: ' + JSON.stringify(list.books[0]));
  }

  var gem = reading_callGeminiWordLookup_('根太', '特殊清掃人', '小説', '');
  Logger.log('=== 2. Gemini単語解説テストOK ===');
  Logger.log(JSON.stringify(gem, null, 2));
}

/* ============================================================================
 * 1. Notion DB（DB_Reading list）から書籍一覧・現在ページ内のメモを取得
 * ============================================================================ */

function reading_listBooks_(query, statusFilter) {
  var schema = isbnScanner_getNotionSchema_(false);
  var dbId = schema.dbId;
  var titleProp = schema.mapping.title ? schema.mapping.title.name : 'タイトル';
  var q = isbnScanner_cleanText_(query || '');

  var booksMap = {};
  var orderedBooks = [];

  function pushPages(pages) {
    for (var i = 0; i < pages.length; i++) {
      var p = pages[i];
      if (booksMap[p.id]) continue;
      var parsed = reading_parseBookPageSummary_(p, titleProp);
      if (!parsed.title) continue;
      booksMap[p.id] = true;
      orderedBooks.push(parsed);
    }
  }

  if (q) {
    // タイトル・著者でのキーワード検索
    var searchRes = isbnScanner_notionRequest_('/databases/' + dbId + '/query', 'post', {
      filter: {
        or: [
          { property: titleProp, title: { contains: q } },
          { property: '著者', rich_text: { contains: q } }
        ]
      },
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      page_size: 25
    });
    pushPages(searchRes.results || []);
  } else if (statusFilter) {
    var filterRes = isbnScanner_notionRequest_('/databases/' + dbId + '/query', 'post', {
      filter: { property: 'ステータス', status: { equals: statusFilter } },
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      page_size: 30
    });
    pushPages(filterRes.results || []);
  } else {
    // デフォルト：「読書中」を最優先で先頭に並べ、続けて最近更新された書籍を表示
    try {
      var readingRes = isbnScanner_notionRequest_('/databases/' + dbId + '/query', 'post', {
        filter: { property: 'ステータス', status: { equals: '読書中' } },
        sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
        page_size: 20
      });
      pushPages(readingRes.results || []);
    } catch (e) {}

    var recentRes = isbnScanner_notionRequest_('/databases/' + dbId + '/query', 'post', {
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      page_size: 20
    });
    pushPages(recentRes.results || []);
  }

  return { ok: true, books: orderedBooks };
}

function reading_parseBookPageSummary_(page, titleProp) {
  var props = page.properties || {};
  var title = '';
  if (props[titleProp] && Array.isArray(props[titleProp].title)) {
    title = props[titleProp].title.map(function(r) { return r.plain_text || ''; }).join('');
  }
  var author = '';
  if (props['著者'] && Array.isArray(props['著者'].rich_text)) {
    author = props['著者'].rich_text.map(function(r) { return r.plain_text || ''; }).join('');
  }
  var kind = (props['種別'] && props['種別'].select) ? (props['種別'].select.name || '') : '';
  var status = (props['ステータス'] && props['ステータス'].status) ? (props['ステータス'].status.name || '') : '';

  var cover = '';
  if (props['表紙'] && Array.isArray(props['表紙'].files) && props['表紙'].files.length > 0) {
    var f = props['表紙'].files[0];
    cover = (f.type === 'external' && f.external) ? f.external.url : ((f.file && f.file.url) ? f.file.url : '');
  }

  var startDate = (props['開始日'] && props['開始日'].date && props['開始日'].date.start) ? props['開始日'].date.start : '';
  var endDate = (props['読了日'] && props['読了日'].date && props['読了日'].date.start) ? props['読了日'].date.start : '';

  return {
    id: page.id,
    title: isbnScanner_cleanText_(title),
    author: isbnScanner_cleanText_(author),
    kind: kind,
    status: status,
    startDate: startDate,
    endDate: endDate,
    cover: cover,
    url: page.url || ('https://www.notion.so/' + String(page.id).replace(/-/g, ''))
  };
}

function reading_updateBookMeta_(payload) {
  var pageId = String(payload.pageId || '').trim();
  if (!pageId) return { ok: false, error: '書籍が選択されていません。' };

  var propsPatch = {};
  if (payload.hasOwnProperty('startDate')) {
    var sd = isbnScanner_formatDateForNotion_(payload.startDate || '');
    propsPatch['開始日'] = sd ? { date: { start: sd } } : { date: null };
  }
  if (payload.hasOwnProperty('endDate')) {
    var ed = isbnScanner_formatDateForNotion_(payload.endDate || '');
    propsPatch['読了日'] = ed ? { date: { start: ed } } : { date: null };
  }
  if (payload.status) {
    propsPatch['ステータス'] = { status: { name: String(payload.status).trim() } };
  }

  if (Object.keys(propsPatch).length === 0) {
    return { ok: false, error: '更新する項目がありません。' };
  }

  var updatedPage = isbnScanner_notionRequest_('/pages/' + pageId, 'patch', {
    properties: propsPatch
  });

  var schema = isbnScanner_getNotionSchema_(false);
  var titleProp = schema.mapping.title ? schema.mapping.title.name : 'タイトル';
  return {
    ok: true,
    book: reading_parseBookPageSummary_(updatedPage, titleProp)
  };
}

function reading_getBookNotes_(pageId) {
  var children = reading_fetchAllBlockChildren_(pageId);
  var words = [];
  var quotes = [];
  var inWordSection = false;
  var quoteTableId = null;

  for (var i = 0; i < children.length; i++) {
    var b = children[i];
    if (b.type === 'heading_1' || b.type === 'heading_2' || b.type === 'heading_3') {
      var hText = reading_extractBlockPlainText_(b);
      if (hText.indexOf('単語') !== -1 || hText.indexOf('熟語') !== -1) {
        inWordSection = true;
      } else {
        inWordSection = false;
      }
      continue;
    }

    if (inWordSection && b.type === 'bulleted_list_item') {
      var wText = reading_extractBlockPlainText_(b);
      if (wText) {
        words.push({ id: b.id, text: wText });
      }
    }

    if (b.type === 'table' && !quoteTableId) {
      quoteTableId = b.id;
    }
  }

  if (quoteTableId) {
    var rows = reading_fetchAllBlockChildren_(quoteTableId);
    for (var r = 1; r < rows.length; r++) { // 0行目はヘッダー [p, 内容, 所感]
      var row = rows[r];
      if (row.type !== 'table_row' || !row.table_row || !Array.isArray(row.table_row.cells)) continue;
      var cells = row.table_row.cells.map(function(cell) {
        return cell.map(function(rt) { return rt.plain_text || ''; }).join('').trim();
      });
      if (cells.some(function(c) { return c !== ''; })) {
        quotes.push({
          id: row.id,
          page: cells[0] || '',
          content: cells[1] || '',
          impression: cells[2] || ''
        });
      }
    }
  }

  return {
    ok: true,
    words: words,
    quotes: quotes
  };
}

/* ============================================================================
 * 2. Gemini 単語・熟語検索 ➔ Notion「単語・熟語等メモ」直下へ1行箇条書き自動追記
 * ============================================================================ */

function reading_lookupWordAndSave_(payload) {
  var word = isbnScanner_cleanText_(payload.word || '');
  if (!word) {
    return { ok: false, error: '調べる単語・熟語を入力してください。' };
  }

  var bookTitle = isbnScanner_cleanText_(payload.bookTitle || '');
  var bookKind = isbnScanner_cleanText_(payload.bookKind || '');
  var extraContext = isbnScanner_cleanText_(payload.extraContext || '');
  var pageId = String(payload.pageId || '').trim();
  var autoSave = payload.autoSave !== false;

  var explanation = reading_callGeminiWordLookup_(word, bookTitle, bookKind, extraContext);

  var saved = false;
  var savedLine = reading_formatWordLine_(word, explanation.reading, explanation.meaning);
  var saveError = null;

  if (autoSave && pageId) {
    try {
      reading_appendWordBulletToNotion_(pageId, word, explanation.reading, explanation.meaning);
      saved = true;
    } catch (e) {
      saveError = String(e && e.message ? e.message : e);
    }
  }

  return {
    ok: true,
    word: word,
    reading: explanation.reading,
    meaning: explanation.meaning,
    nuance: explanation.nuance,
    savedLine: savedLine,
    saved: saved,
    saveError: saveError
  };
}

function reading_callGeminiWordLookup_(word, bookTitle, bookKind, extraContext) {
  var contextLines = [];
  if (bookTitle) contextLines.push('読んでいる本：『' + bookTitle + '』' + (bookKind ? '（種別：' + bookKind + '）' : ''));
  if (extraContext) contextLines.push('登場した文脈・補足：' + extraContext);

  var prompt = [
    'あなたは日本語の優秀な辞書・読書アシスタントです。',
    '読書中に出てきた単語・熟語の意味を、スマホでパッと見て理解できるように簡潔・正確に解説してください。',
    contextLines.length > 0 ? contextLines.join('\n') : '',
    '調べる語句：' + word,
    '',
    '以下のJSON形式のみで返答してください（余計な前置きや文字数カウントは不要）：',
    '{',
    '  "reading": "ひらがなの読み方（カタカナ語や英単語などで読み仮名が不要な場合は空文字）",',
    '  "meaning": "本の文脈に最も合う簡潔な意味（35〜85文字程度、1〜2文、体言止めまたは常体）",',
    '  "nuance": "覚えておくと役立つ補足・語源・短い用例（1文・任意）"',
    '}'
  ].filter(Boolean).join('\n');

  var parsed = reading_callGeminiJson_(prompt);
  return {
    reading: isbnScanner_cleanText_(parsed.reading || ''),
    meaning: isbnScanner_cleanText_(parsed.meaning || ''),
    nuance: isbnScanner_cleanText_(parsed.nuance || '')
  };
}

function reading_formatWordLine_(word, reading, meaning) {
  var head = (reading && reading !== word) ? (word + '（' + reading + '）') : word;
  return head + '：' + meaning;
}

/**
 * 該当ページの「## 単語・熟語等メモ」直下に1行箇条書き（• **単語（読み）**：意味）を自動挿入
 */
function reading_appendWordBulletToNotion_(pageId, word, reading, meaning) {
  var head = (reading && reading !== word) ? (word + '（' + reading + '）') : word;
  var richText = [
    {
      type: 'text',
      text: { content: head + '：' },
      annotations: { bold: true }
    },
    {
      type: 'text',
      text: { content: meaning || '' }
    }
  ];

  var children = reading_fetchAllBlockChildren_(pageId);
  var headingIdx = -1;
  for (var i = 0; i < children.length; i++) {
    var b = children[i];
    if (b.type === 'heading_1' || b.type === 'heading_2' || b.type === 'heading_3') {
      var ht = reading_extractBlockPlainText_(b);
      if (ht.indexOf('単語') !== -1 || ht.indexOf('熟語') !== -1) {
        headingIdx = i;
        break;
      }
    }
  }

  // 見出しが存在しないページ（テンプレート未適用）の場合は見出しごと末尾に作成
  if (headingIdx === -1) {
    isbnScanner_notionRequest_('/blocks/' + pageId + '/children', 'patch', {
      children: [
        {
          object: 'block',
          type: 'heading_2',
          heading_2: { rich_text: [{ type: 'text', text: { content: '単語・熟語等メモ' } }] }
        },
        {
          object: 'block',
          type: 'bulleted_list_item',
          bulleted_list_item: { rich_text: richText }
        }
      ]
    });
    return;
  }

  // 見出し直下〜次の見出しまでのブロックを走査し、空のプレースホルダ箇条書きがあれば上書き再利用
  var insertAfterId = children[headingIdx].id;
  for (var j = headingIdx + 1; j < children.length; j++) {
    var cur = children[j];
    if (cur.type === 'heading_1' || cur.type === 'heading_2' || cur.type === 'heading_3') {
      break;
    }
    if (cur.type === 'bulleted_list_item') {
      var curTxt = reading_extractBlockPlainText_(cur);
      if (!curTxt) {
        // テンプレート由来の空箇条書きを上書きして綺麗に埋める
        isbnScanner_notionRequest_('/blocks/' + cur.id, 'patch', {
          bulleted_list_item: { rich_text: richText }
        });
        return;
      }
      insertAfterId = cur.id;
    } else if (cur.type !== 'unsupported') {
      // 箇条書き以外の通常ブロックはスキップし、最後の箇条書きまたは見出し直後に追加
    }
  }

  isbnScanner_notionRequest_('/blocks/' + pageId + '/children', 'patch', {
    after: insertAfterId,
    children: [
      {
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: { rich_text: richText }
      }
    ]
  });
}

/* ============================================================================
 * 3. Notion「引用」テーブル（p / 内容 / 所感）への追記 ＆ 所感ヒント生成
 * ============================================================================ */

function reading_addQuoteRow_(payload) {
  var pageId = String(payload.pageId || '').trim();
  var pageNum = isbnScanner_cleanText_(payload.pageNum || '');
  var content = String(payload.content || '').trim();
  var impression = String(payload.impression || '').trim();

  if (!pageId) return { ok: false, error: '書籍が選択されていません。' };
  if (!content && !impression) return { ok: false, error: '引用内容または所感を入力してください。' };

  var cellsPayload = [
    pageNum ? [{ type: 'text', text: { content: pageNum } }] : [],
    content ? [{ type: 'text', text: { content: content } }] : [],
    impression ? [{ type: 'text', text: { content: impression } }] : []
  ];

  var children = reading_fetchAllBlockChildren_(pageId);
  var quoteTable = null;
  for (var i = 0; i < children.length; i++) {
    if (children[i].type === 'table') {
      quoteTable = children[i];
      break;
    }
  }

  // テーブルがまだない空ページの場合は「## 引用」＋3列テーブルを自動作成
  if (!quoteTable) {
    isbnScanner_notionRequest_('/blocks/' + pageId + '/children', 'patch', {
      children: [
        {
          object: 'block',
          type: 'heading_2',
          heading_2: { rich_text: [{ type: 'text', text: { content: '引用' } }] }
        },
        {
          object: 'block',
          type: 'table',
          table: {
            table_width: 3,
            has_column_header: true,
            has_row_header: false,
            children: [
              {
                type: 'table_row',
                table_row: {
                  cells: [
                    [{ type: 'text', text: { content: 'p' } }],
                    [{ type: 'text', text: { content: '内容' } }],
                    [{ type: 'text', text: { content: '所感' } }]
                  ]
                }
              },
              {
                type: 'table_row',
                table_row: { cells: cellsPayload }
              }
            ]
          }
        }
      ]
    });
    return { ok: true, mode: 'created_table', quote: { page: pageNum, content: content, impression: impression } };
  }

  // 既存テーブルの列数に合わせる（基本は3列）
  var width = (quoteTable.table && quoteTable.table.table_width) ? quoteTable.table.table_width : 3;
  while (cellsPayload.length < width) cellsPayload.push([]);
  if (cellsPayload.length > width) cellsPayload = cellsPayload.slice(0, width);

  // 空のテンプレート行（['', '', '']）が残っていればそこへ上書き挿入して綺麗にする
  var rows = reading_fetchAllBlockChildren_(quoteTable.id);
  for (var r = 1; r < rows.length; r++) {
    var row = rows[r];
    if (row.type !== 'table_row' || !row.table_row || !Array.isArray(row.table_row.cells)) continue;
    var isEmptyRow = row.table_row.cells.every(function(cell) {
      return cell.map(function(rt) { return rt.plain_text || ''; }).join('').trim() === '';
    });
    if (isEmptyRow) {
      isbnScanner_notionRequest_('/blocks/' + row.id, 'patch', {
        table_row: { cells: cellsPayload }
      });
      return { ok: true, mode: 'filled_empty_row', quote: { page: pageNum, content: content, impression: impression } };
    }
  }

  // 空行がなければテーブル末尾に新しい行を追加
  isbnScanner_notionRequest_('/blocks/' + quoteTable.id + '/children', 'patch', {
    children: [
      {
        object: 'block',
        type: 'table_row',
        table_row: { cells: cellsPayload }
      }
    ]
  });

  return { ok: true, mode: 'appended_row', quote: { page: pageNum, content: content, impression: impression } };
}

function reading_generateImpressionHint_(payload) {
  var content = String(payload.content || '').trim();
  if (!content) return { ok: false, error: '先に「内容（引用文）」を入力してください。' };

  var bookTitle = isbnScanner_cleanText_(payload.bookTitle || '');
  var bookKind = isbnScanner_cleanText_(payload.bookKind || '');

  var prompt = [
    'あなたは読者の思考を深める読書パートナーです。',
    bookTitle ? ('書籍：『' + bookTitle + '』' + (bookKind ? '（' + bookKind + '）' : '')) : '',
    '以下の引用文について、読書メモの「所感」欄にそのまま書けるような簡潔な要点・気づきを1〜2文（60〜110文字程度、常体）で提案してください。',
    '引用文：' + content,
    '',
    'JSON形式のみで返答してください：{"hint": "..."}'
  ].filter(Boolean).join('\n');

  var parsed = reading_callGeminiJson_(prompt);
  return { ok: true, hint: isbnScanner_cleanText_(parsed.hint || '') };
}

/* ============================================================================
 * 4. Gemini API ＆ Notion ブロック共通ヘルパー
 * ============================================================================ */

function reading_callGeminiJson_(promptText) {
  var apiKey = (PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    throw new Error('GASのスクリプトプロパティに GEMINI_API_KEY が設定されていません。');
  }

  var url = READING_COMPANION_CONFIG.GEMINI_ENDPOINT_BASE
    + READING_COMPANION_CONFIG.GEMINI_MODEL
    + ':generateContent?key=' + encodeURIComponent(apiKey);

  var body = {
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  };

  var res = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });

  var code = res.getResponseCode();
  var rawText = res.getContentText('UTF-8');
  if (code < 200 || code >= 300) {
    throw new Error('Gemini API エラー (' + code + '): ' + rawText.slice(0, 200));
  }

  var json = JSON.parse(rawText);
  var candidateText = '';
  if (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) {
    candidateText = json.candidates[0].content.parts.map(function(p) { return p.text || ''; }).join('');
  }
  candidateText = candidateText.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
  return JSON.parse(candidateText);
}

function reading_fetchAllBlockChildren_(blockId) {
  var all = [];
  var cursor = null;
  var guard = 0;
  while (guard < 5) {
    guard++;
    var path = '/blocks/' + blockId + '/children?page_size=100' + (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : '');
    var res = isbnScanner_notionRequest_(path, 'get', null);
    var results = res.results || [];
    for (var i = 0; i < results.length; i++) {
      all.push(results[i]);
    }
    if (!res.has_more || !res.next_cursor) break;
    cursor = res.next_cursor;
  }
  return all;
}

function reading_extractBlockPlainText_(block) {
  if (!block || !block.type) return '';
  var inner = block[block.type];
  if (!inner || !Array.isArray(inner.rich_text)) return '';
  return inner.rich_text.map(function(r) { return r.plain_text || ''; }).join('').trim();
}
