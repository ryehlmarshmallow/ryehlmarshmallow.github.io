(() => {
  'use strict';

  const DATA_URL = 'data/hsk-vocabulary.json';
  const SETTINGS_KEY = 'hsk3.settings.v1';
  const PROGRESS_KEY = 'hsk3.progress.v1';
  const CHAR_DATA_BASE = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/';
  const MODES = ['flashcards', 'writing', 'list'];
  const FRONT_SIDES = ['hanzi', 'pinyin', 'meaning', 'random'];
  const WRITING_DISPLAYS = ['full', 'meaning', 'pinyin'];
  const SCOPES = ['all', 'single', 'cumulative'];
  const LIST_FILTERS = ['all', 'known', 'unknown'];

  const DEFAULT_SETTINGS = {
    mode: 'flashcards',
    level: 1,
    scope: 'all',
    lesson: 1,
    endLesson: 15,
    frontSide: 'hanzi',
    writingDisplay: 'full',
    showOutline: false,
  };

  const MODE_COPY = {
    flashcards: {
      eyebrow: 'Thiết lập phiên học',
      title: 'Ôn từ vựng HSK 3.0',
      lede: 'Chọn cấp độ và phạm vi bài học. Danh sách từ được xáo trộn mỗi lần bắt đầu, và những từ chưa nhớ sẽ được đưa về cuối hàng đợi để học lại.',
      start: 'Bắt đầu ôn từ',
    },
    writing: {
      eyebrow: 'Thiết lập phiên luyện viết',
      title: 'Luyện viết chữ Hán',
      lede: 'Chọn cấp độ và phạm vi bài học. Mỗi lượt hiện một từ; bạn viết lại từng chữ Hán theo đúng thứ tự nét và có thể xem mẫu trước khi viết.',
      start: 'Bắt đầu luyện viết',
    },
    list: {
      eyebrow: 'Thiết lập danh sách',
      title: 'Danh sách từ vựng HSK 3.0',
      lede: 'Chọn cấp độ và phạm vi bài để xem danh sách. Từ được nhóm theo bài, kèm hán tự, pinyin, nghĩa, ví dụ và trạng thái ghi nhớ.',
      start: 'Xem danh sách',
    },
  };

  const LIST_STATUS_LABELS = {
    known: 'Đã nhớ',
    learning: 'Chưa nhớ',
    unseen: 'Chưa học',
  };

  const FIELD_LABELS = {
    hanzi: 'Hán tự',
    pinyin: 'Pinyin',
    meaning: 'Nghĩa',
  };

  const numberFormat = new Intl.NumberFormat('vi-VN');

  const els = {};
  const state = {
    data: null,
    settings: loadSettings(),
    progress: loadProgress(),
    session: null,
    writers: [],
    activeWriter: 0,
    writerSize: 0,
    writerToken: 0,
    charData: new Map(),
    charDataPromises: new Map(),
    quizTimer: null,
    resizeTimer: null,
    toastTimer: null,
  };

  /* ---------------------------------------------------------------- *
   * Storage
   * ---------------------------------------------------------------- */

  function readJson(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* Storage can be unavailable in private browsing; the session still works. */
    }
  }

  function clampInt(value, min, max, fallback) {
    const number = Number.parseInt(value, 10);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function loadSettings() {
    const stored = readJson(SETTINGS_KEY);
    const input = stored && typeof stored === 'object' ? stored : {};
    return {
      mode: MODES.includes(input.mode) ? input.mode : DEFAULT_SETTINGS.mode,
      level: [1, 2, 3].includes(Number(input.level))
        ? Number(input.level)
        : DEFAULT_SETTINGS.level,
      scope: SCOPES.includes(input.scope) ? input.scope : DEFAULT_SETTINGS.scope,
      lesson: clampInt(input.lesson, 1, 99, DEFAULT_SETTINGS.lesson),
      endLesson: clampInt(input.endLesson, 1, 99, DEFAULT_SETTINGS.endLesson),
      frontSide: FRONT_SIDES.includes(input.frontSide)
        ? input.frontSide
        : DEFAULT_SETTINGS.frontSide,
      writingDisplay: WRITING_DISPLAYS.includes(input.writingDisplay)
        ? input.writingDisplay
        : DEFAULT_SETTINGS.writingDisplay,
      showOutline: input.showOutline === true,
    };
  }

  function saveSettings() {
    writeJson(SETTINGS_KEY, state.settings);
  }

  function loadProgress() {
    const stored = readJson(PROGRESS_KEY);
    const words =
      stored && stored.words && typeof stored.words === 'object' ? stored.words : {};
    return { words };
  }

  function saveProgress() {
    writeJson(PROGRESS_KEY, state.progress);
  }

  function progressEntry(wordId) {
    const entry = state.progress.words[wordId];
    return entry && typeof entry === 'object' ? entry : null;
  }

  function recordResult(word, known) {
    const previous = progressEntry(word.id) || {};
    const entry = {
      status: known ? 'known' : 'learning',
      seen: clampInt(previous.seen, 0, 100000, 0) + 1,
      forgotten: clampInt(previous.forgotten, 0, 100000, 0) + (known ? 0 : 1),
      updatedAt: Date.now(),
    };
    state.progress.words[word.id] = entry;
    saveProgress();
  }

  /* ---------------------------------------------------------------- *
   * Generic helpers
   * ---------------------------------------------------------------- */

  function formatNumber(value) {
    return numberFormat.format(value);
  }

  function hanziLength(text) {
    return Array.from(text).filter((character) =>
      /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/.test(character),
    ).length;
  }

  function randomIndex(length) {
    if (length <= 0) return 0;
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      const buffer = new Uint32Array(1);
      window.crypto.getRandomValues(buffer);
      return buffer[0] % length;
    }
    return Math.floor(Math.random() * length);
  }

  function shuffle(items) {
    const output = items.slice();
    for (let index = output.length - 1; index > 0; index -= 1) {
      const swapIndex = randomIndex(index + 1);
      [output[index], output[swapIndex]] = [output[swapIndex], output[index]];
    }
    return output;
  }

  function setGroupPressed(container, dataKey, value) {
    if (!container) return;
    const selector = `[data-${dataKey}]`;
    container.querySelectorAll(selector).forEach((button) => {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset[dataKey] === String(value)),
      );
    });
  }

  function setStatus(message) {
    if (!els.srStatus) return;
    els.srStatus.textContent = message;
  }

  function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 3200);
  }

  function formatDuration(milliseconds) {
    const totalSeconds = Math.max(0, Math.round(milliseconds / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes === 0) return `${seconds} giây`;
    if (minutes < 60) return `${minutes} phút ${seconds} giây`;
    const hours = Math.floor(minutes / 60);
    return `${hours} giờ ${minutes % 60} phút`;
  }

  function getLevel(levelId) {
    if (!state.data) return null;
    return state.data.levels.find((level) => level.id === Number(levelId)) || null;
  }

  function totalWordCount() {
    if (!state.data) return 0;
    return state.data.levels.reduce((sum, level) => sum + level.wordCount, 0);
  }

  /* ---------------------------------------------------------------- *
   * Data loading and setup
   * ---------------------------------------------------------------- */

  async function loadData() {
    const response = await fetch(DATA_URL);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.levels) || payload.levels.length === 0) {
      throw new Error('Invalid vocabulary payload');
    }
    return payload;
  }

  function normalizeSettingsForData() {
    const level = getLevel(state.settings.level) || state.data.levels[0];
    state.settings.level = level.id;
    state.settings.lesson = clampInt(state.settings.lesson, 1, level.lessonCount, 1);
    state.settings.endLesson = clampInt(
      state.settings.endLesson,
      1,
      level.lessonCount,
      level.lessonCount,
    );
    saveSettings();
  }

  function renderLevelOptions() {
    els.levelOptions.replaceChildren();
    state.data.levels.forEach((level) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'seg seg-level';
      button.dataset.level = String(level.id);
      button.setAttribute('aria-pressed', 'false');

      const title = document.createElement('span');
      title.className = 'seg-title';
      title.textContent = level.label;

      const meta = document.createElement('span');
      meta.className = 'seg-meta';
      meta.textContent = `${formatNumber(level.wordCount)} từ`;

      button.append(title, meta);
      els.levelOptions.append(button);
    });
  }

  function setLevel(levelId) {
    const previous = getLevel(state.settings.level);
    const next = getLevel(levelId);
    if (!next) return;
    const wasAtLastLesson =
      !previous || state.settings.endLesson >= previous.lessonCount;
    state.settings.level = next.id;
    state.settings.lesson = Math.min(state.settings.lesson, next.lessonCount);
    state.settings.endLesson = wasAtLastLesson
      ? next.lessonCount
      : Math.min(state.settings.endLesson, next.lessonCount);
    saveSettings();
  }

  function renderScopeDetail() {
    const level = getLevel(state.settings.level);
    els.scopeDetail.replaceChildren();
    if (!level) return;

    if (state.settings.scope === 'all') {
      const note = document.createElement('p');
      note.className = 'scope-note';
      note.textContent = `Bao gồm toàn bộ ${level.lessonCount} bài của ${level.label}.`;
      els.scopeDetail.append(note);
      return;
    }

    const line = document.createElement('div');
    line.className = 'scope-line';

    const label = document.createElement('label');
    const select = document.createElement('select');
    select.className = 'select';

    if (state.settings.scope === 'single') {
      label.htmlFor = 'lesson-select';
      label.textContent = 'Bài';
      level.lessons.forEach((lesson) => {
        const option = document.createElement('option');
        option.value = String(lesson.number);
        option.textContent = `Bài ${lesson.number} (${formatNumber(lesson.wordCount)} từ)`;
        select.append(option);
      });
      select.id = 'lesson-select';
      select.value = String(state.settings.lesson);
    } else {
      label.htmlFor = 'end-lesson-select';
      label.textContent = 'Từ bài 1 đến';
      level.lessons.forEach((lesson) => {
        const option = document.createElement('option');
        option.value = String(lesson.number);
        option.textContent = `Bài ${lesson.number}`;
        select.append(option);
      });
      select.id = 'end-lesson-select';
      select.value = String(state.settings.endLesson);
    }

    line.append(label, select);
    els.scopeDetail.append(line);
  }

  function getSelection() {
    const level = getLevel(state.settings.level);
    if (!level) {
      return { level: null, words: [], label: '' };
    }

    let filtered = level.words;
    let label = `Bài 1–${level.lessonCount}`;

    if (state.settings.scope === 'single') {
      const lesson = Math.min(state.settings.lesson, level.lessonCount);
      filtered = level.words.filter((word) => word.lesson === lesson);
      label = `Bài ${lesson}`;
    } else if (state.settings.scope === 'cumulative') {
      const endLesson = Math.min(state.settings.endLesson, level.lessonCount);
      filtered = level.words.filter((word) => word.lesson <= endLesson);
      label = `Bài 1–${endLesson}`;
    }

    return { level, words: filtered, label };
  }

  function updateSelectionSummary() {
    const selection = getSelection();
    const known = selection.words.filter((word) => {
      const entry = progressEntry(word.id);
      return entry && entry.status === 'known';
    }).length;

    els.selectionCount.textContent = `${formatNumber(selection.words.length)} từ`;
    let detail = selection.level
      ? `${selection.level.label} · ${selection.label}`
      : '';
    if (known > 0) {
      detail += ` · Đã nhớ ${formatNumber(known)} từ trong phạm vi này`;
    }
    els.selectionDetail.textContent = detail;
  }

  function updateSavedProgress() {
    if (!state.data) return;
    let knownTotal = 0;
    let hasHistory = false;
    state.data.levels.forEach((level) => {
      level.words.forEach((word) => {
        const entry = progressEntry(word.id);
        if (!entry) return;
        hasHistory = true;
        if (entry.status === 'known') knownTotal += 1;
      });
    });

    const total = totalWordCount();
    if (knownTotal > 0) {
      els.savedProgressText.textContent = `Tiến độ đã lưu trên trình duyệt này: ${formatNumber(knownTotal)}/${formatNumber(total)} từ đã nhớ.`;
      els.btnResetProgress.hidden = false;
    } else if (hasHistory) {
      els.savedProgressText.textContent = 'Có tiến độ đang học được lưu trên trình duyệt này.';
      els.btnResetProgress.hidden = false;
    } else {
      els.savedProgressText.textContent = 'Tiến độ được lưu trên trình duyệt này.';
      els.btnResetProgress.hidden = true;
    }
  }

  function updateModeChrome() {
    const mode = state.settings.mode;
    els.tabFlashcards.classList.toggle('is-active', mode === 'flashcards');
    els.tabWriting.classList.toggle('is-active', mode === 'writing');
    els.tabList.classList.toggle('is-active', mode === 'list');
    els.tabFlashcards.setAttribute('aria-pressed', String(mode === 'flashcards'));
    els.tabWriting.setAttribute('aria-pressed', String(mode === 'writing'));
    els.tabList.setAttribute('aria-pressed', String(mode === 'list'));

    document.querySelectorAll('[data-mode-field]').forEach((field) => {
      field.hidden = field.dataset.modeField !== mode;
    });
    els.setupSecondary.hidden = mode === 'list';

    const copy = MODE_COPY[mode];
    els.setupEyebrow.textContent = copy.eyebrow;
    els.setupTitle.textContent = copy.title;
    els.setupLede.textContent = copy.lede;
    els.btnStart.textContent = copy.start;
  }

  function updateOutlineButton() {
    els.btnOutlineToggle.textContent = state.settings.showOutline
      ? 'Ẩn nét mờ'
      : 'Hiện nét mờ';
  }

  function syncSetupUI() {
    if (!state.data) return;
    const level = getLevel(state.settings.level);
    state.settings.lesson = clampInt(
      state.settings.lesson,
      1,
      level.lessonCount,
      1,
    );
    state.settings.endLesson = clampInt(
      state.settings.endLesson,
      1,
      level.lessonCount,
      level.lessonCount,
    );

    setGroupPressed(els.levelOptions, 'level', state.settings.level);
    setGroupPressed(els.scopeOptions, 'scope', state.settings.scope);
    setGroupPressed(els.frontOptions, 'front', state.settings.frontSide);
    setGroupPressed(
      els.writingDisplayOptions,
      'display',
      state.settings.writingDisplay,
    );

    renderScopeDetail();
    updateSelectionSummary();
    updateSavedProgress();
    updateModeChrome();
    updateOutlineButton();
  }

  function switchMode(mode) {
    if (!MODES.includes(mode)) return;
    if (state.session) {
      if (state.session.mode === 'list') {
        if (mode === state.settings.mode) return;
        endSession(true);
      } else if (!state.session.completed) {
        showToast('Hãy kết thúc phiên học hiện tại trước khi đổi chế độ.');
        return;
      } else {
        endSession(true);
      }
    }
    state.settings.mode = mode;
    saveSettings();
    syncSetupUI();
    window.scrollTo(0, 0);
  }

  /* ---------------------------------------------------------------- *
   * Session lifecycle
   * ---------------------------------------------------------------- */

  function startSession() {
    if (!state.data) return;
    const selection = getSelection();
    if (selection.words.length === 0) {
      showToast('Phạm vi này không có từ vựng.');
      return;
    }

    saveSettings();
    stopWriters();

    if (state.settings.mode === 'list') {
      openListView(selection);
      return;
    }

    const session = {
      mode: state.settings.mode,
      level: selection.level,
      scopeLabel: selection.label,
      queue: shuffle(selection.words),
      total: selection.words.length,
      mastered: new Set(),
      forgotten: new Set(),
      reviews: 0,
      presented: 0,
      startedAt: Date.now(),
      current: null,
      revealed: false,
      frontSide: null,
      completed: false,
    };
    state.session = session;

    els.setupPanel.hidden = true;
    els.errorPanel.hidden = true;
    els.completionPanel.hidden = true;
    els.session.hidden = false;
    els.flashcardPanel.hidden = session.mode !== 'flashcards';
    els.writingPanel.hidden = session.mode !== 'writing';
    els.listPanel.hidden = true;
    els.listGroups.replaceChildren();
    els.sessionProgress.hidden = false;
    els.btnExit.textContent = 'Kết thúc';

    els.sessionLevel.textContent = selection.level.label;
    els.sessionScope.textContent = selection.label;
    els.sessionMode.textContent =
      session.mode === 'flashcards' ? 'Ôn từ' : 'Luyện viết';

    updateSessionProgress();
    window.scrollTo(0, 0);

    if (session.mode === 'flashcards') {
      nextFlashcard();
    } else {
      nextWritingCard();
    }
  }

  function openListView(selection) {
    state.session = {
      mode: 'list',
      level: selection.level,
      scopeLabel: selection.label,
      words: selection.words,
      total: selection.words.length,
      completed: false,
      query: '',
      filter: 'all',
    };

    els.setupPanel.hidden = true;
    els.errorPanel.hidden = true;
    els.completionPanel.hidden = true;
    els.session.hidden = false;
    els.flashcardPanel.hidden = true;
    els.writingPanel.hidden = true;
    els.listPanel.hidden = false;
    els.sessionProgress.hidden = true;

    els.sessionLevel.textContent = selection.level.label;
    els.sessionScope.textContent = selection.label;
    els.sessionMode.textContent = 'Danh sách';
    els.btnExit.textContent = 'Quay lại';

    els.listSearch.value = '';
    setGroupPressed(els.listFilter, 'filter', 'all');
    renderListView();
    window.scrollTo(0, 0);
    els.listPanel.focus({ preventScroll: true });
    setStatus(`Danh sách ${formatNumber(selection.words.length)} từ.`);
  }

  function endSession(force) {
    if (!state.session) {
      showSetup();
      return;
    }
    const isList = state.session.mode === 'list';
    if (!force && !isList && !state.session.completed) {
      const confirmed = window.confirm(
        'Kết thúc phiên học hiện tại? Tiến độ đã ghi nhớ vẫn được lưu.',
      );
      if (!confirmed) return;
    }

    stopWriters();
    state.session = null;
    els.session.hidden = true;
    els.completionPanel.hidden = true;
    els.flashcardPanel.hidden = false;
    els.writingPanel.hidden = true;
    els.listPanel.hidden = true;
    els.listGroups.replaceChildren();
    els.listEmpty.hidden = true;
    els.sessionProgress.hidden = false;
    els.btnExit.textContent = 'Kết thúc';
    showSetup();
  }

  function showSetup() {
    els.setupPanel.hidden = false;
    syncSetupUI();
    window.scrollTo(0, 0);
  }

  function updateSessionProgress() {
    const session = state.session;
    if (!session) return;
    const known = session.mastered.size;
    const remaining = session.queue.length + (session.current ? 1 : 0);
    const percent = session.total > 0 ? (known / session.total) * 100 : 0;

    els.progressKnown.textContent = `Đã nhớ ${formatNumber(known)}/${formatNumber(session.total)}`;
    els.progressDetail.textContent = `Còn ${formatNumber(remaining)} từ`;
    els.progressFill.style.width = `${percent}%`;
    els.progressBar.setAttribute('aria-valuemax', String(session.total));
    els.progressBar.setAttribute('aria-valuenow', String(known));
  }

  function completeSession() {
    const session = state.session;
    if (!session) return;

    session.completed = true;
    session.current = null;
    session.revealed = false;
    stopWriters();
    updateSessionProgress();

    els.flashcardPanel.hidden = true;
    els.writingPanel.hidden = true;
    els.completionPanel.hidden = false;

    const isFlashcards = session.mode === 'flashcards';
    els.completionEyebrow.textContent = isFlashcards
      ? 'Hoàn thành phiên học'
      : 'Hoàn thành phiên luyện viết';
    els.completionTitle.textContent = isFlashcards
      ? `Đã ôn xong ${formatNumber(session.total)} từ`
      : `Đã luyện viết xong ${formatNumber(session.total)} từ`;

    const firstTryRate = Math.round(
      ((session.total - session.forgotten.size) / session.total) * 100,
    );
    const forgottenNote =
      session.forgotten.size > 0
        ? `${formatNumber(session.forgotten.size)} từ đã được đưa về cuối hàng đợi để học lại.`
        : 'Bạn đã nhớ tất cả các từ ngay lần đầu.';
    els.completionLede.textContent = `${session.level.label} · ${session.scopeLabel}. ${forgottenNote} Tổng cộng ${formatNumber(session.reviews)} lượt.`;

    const stats = [
      ['Tổng số từ', formatNumber(session.total)],
      ['Nhớ ngay lần đầu', `${firstTryRate}%`],
      ['Thời gian', formatDuration(Date.now() - session.startedAt)],
    ];
    els.completionStats.replaceChildren();
    stats.forEach(([term, value]) => {
      const group = document.createElement('div');
      group.className = 'completion-stat';
      const dt = document.createElement('dt');
      dt.textContent = term;
      const dd = document.createElement('dd');
      dd.textContent = value;
      group.append(dt, dd);
      els.completionStats.append(group);
    });

    els.completionPanel.focus({ preventScroll: true });
    setStatus(`Hoàn thành phiên học với ${formatNumber(session.total)} từ.`);
  }

  /* ---------------------------------------------------------------- *
   * Flashcards
   * ---------------------------------------------------------------- */

  function nextFlashcard() {
    const session = state.session;
    if (!session) return;
    if (session.queue.length === 0) {
      completeSession();
      return;
    }

    session.current = session.queue.shift();
    session.presented += 1;
    session.revealed = false;
    session.frontSide =
      state.settings.frontSide === 'random'
        ? FRONT_SIDES[randomIndex(3)]
        : state.settings.frontSide;

    renderFlashcard();
    updateSessionProgress();
  }

  function renderFlashcard() {
    const session = state.session;
    const word = session && session.current;
    if (!session || !word) return;

    const side = session.frontSide;
    els.cardLesson.textContent = `Bài ${word.lesson}`;
    els.cardPosition.textContent = `Lượt ${session.presented}`;
    els.frontLabel.textContent = FIELD_LABELS[side];

    const value = document.createElement('div');
    value.textContent = word[side];
    if (side === 'hanzi') {
      value.className = 'front-hanzi';
      value.lang = 'zh-Hans';
      const displayedLength = hanziLength(word.hanzi);
      if (displayedLength >= 4) {
        value.classList.add('is-xlong');
      } else if (displayedLength >= 3) {
        value.classList.add('is-long');
      }
    } else if (side === 'pinyin') {
      value.className = 'front-pinyin';
    } else {
      value.className = 'front-meaning';
    }
    els.frontValue.replaceChildren(value);

    els.answerList.replaceChildren();
    els.revealPanel.hidden = true;
    els.cardExample.hidden = true;
    els.cardExample.replaceChildren();
    els.revealControls.hidden = false;
    els.ratingControls.hidden = true;

    els.flashcardPanel.focus({ preventScroll: true });
    setStatus(
      `${FIELD_LABELS[side]}: ${word[side]}. Nhấn phím cách để hiện đáp án.`,
    );
  }

  function revealFlashcard() {
    const session = state.session;
    const word = session && session.current;
    if (!session || !word || session.revealed) return;
    session.revealed = true;

    const fields = ['hanzi', 'pinyin', 'meaning'].filter(
      (field) => field !== session.frontSide,
    );
    const fragment = document.createDocumentFragment();
    fields.forEach((field) => {
      const row = document.createElement('div');
      row.className = 'answer-row';

      const term = document.createElement('dt');
      term.className = 'answer-label';
      term.textContent = FIELD_LABELS[field];

      const value = document.createElement('dd');
      value.className = 'answer-value';
      if (field === 'hanzi') {
        value.classList.add('answer-value--hanzi');
        value.lang = 'zh-Hans';
      }
      if (field === 'pinyin') value.classList.add('answer-value--pinyin');
      value.textContent = word[field];

      row.append(term, value);
      fragment.append(row);
    });
    els.answerList.replaceChildren(fragment);

    if (word.example) {
      const label = document.createElement('span');
      label.className = 'example-label';
      label.textContent = 'Ví dụ';
      const text = document.createElement('span');
      text.textContent = word.example;
      els.cardExample.replaceChildren(label, text);
      els.cardExample.hidden = false;
    }

    els.revealPanel.hidden = false;
    els.revealControls.hidden = true;
    els.ratingControls.hidden = false;
    els.flashcardPanel.focus({ preventScroll: true });
    setStatus(`Đáp án: ${word.hanzi}, ${word.pinyin}, ${word.meaning}`);
  }

  function rateFlashcard(known) {
    const session = state.session;
    const word = session && session.current;
    if (!session || !word || !session.revealed) return;

    recordResult(word, known);
    session.reviews += 1;

    if (known) {
      session.mastered.add(word.id);
    } else {
      session.forgotten.add(word.id);
      session.queue.push(word);
    }

    session.current = null;
    session.revealed = false;
    updateSessionProgress();

    if (session.mastered.size >= session.total && session.queue.length === 0) {
      completeSession();
      return;
    }
    nextFlashcard();
  }

  /* ---------------------------------------------------------------- *
   * Writing practice
   * ---------------------------------------------------------------- */

  function setWriterStatus(message, variant) {
    els.writerStatus.textContent = message;
    els.writerStatus.className = 'writer-status';
    if (variant) els.writerStatus.classList.add(variant);
  }

  function stopWriters() {
    window.clearTimeout(state.quizTimer);
    state.quizTimer = null;
    state.writerToken += 1;
    state.writers.forEach((writer) => {
      try {
        writer.cancelQuiz();
      } catch (error) {
        /* The writer may already be disposed. */
      }
    });
    state.writers = [];
    state.activeWriter = 0;
  }

  function resetWritingArea() {
    stopWriters();
    els.writerBoxes.replaceChildren();
    els.btnWritingNext.disabled = true;
    els.btnShowStrokes.disabled = false;
    setWriterStatus('Đang chuẩn bị luyện viết…');
    state.writerSize = 0;
  }

  function nextWritingCard() {
    const session = state.session;
    if (!session) return;
    if (session.queue.length === 0) {
      completeSession();
      return;
    }

    session.current = session.queue.shift();
    session.presented += 1;

    resetWritingArea();
    renderWritingCard();
    updateSessionProgress();
  }

  function renderWritingCard() {
    const session = state.session;
    const word = session && session.current;
    if (!session || !word) return;

    els.writingLesson.textContent = `Bài ${word.lesson}`;
    els.writingPosition.textContent = `Lượt ${session.presented}`;
    renderWritingPrompt(word);
    els.writingPanel.focus({ preventScroll: true });

    const token = state.writerToken;
    window.requestAnimationFrame(() => {
      if (state.session !== session || session.current !== word) return;
      createWriters(word, token);
    });
  }

  function promptItem(labelText, valueText, valueClass) {
    const item = document.createElement('div');
    item.className = 'prompt-item';
    const label = document.createElement('span');
    label.className = 'prompt-label';
    label.textContent = labelText;
    const value = document.createElement('span');
    value.className = valueClass;
    value.textContent = valueText;
    if (valueClass === 'prompt-hanzi') value.lang = 'zh-Hans';
    item.append(label, value);
    return item;
  }

  function renderWritingPrompt(word) {
    const mode = state.settings.writingDisplay;
    els.writingPrompt.replaceChildren();

    if (mode === 'full') {
      const grid = document.createElement('div');
      grid.className = 'prompt-grid';
      grid.append(
        promptItem('Hán tự', word.hanzi, 'prompt-hanzi'),
        promptItem('Pinyin', word.pinyin, 'prompt-pinyin'),
        promptItem('Nghĩa', word.meaning, 'prompt-meaning'),
      );
      els.writingPrompt.append(grid);
      const writingText = word.writing.join('');
      if (writingText !== word.hanzi) {
        const note = document.createElement('p');
        note.className = 'prompt-hint';
        note.textContent = `Phần luyện viết: ${writingText}.`;
        els.writingPrompt.append(note);
      }
      return;
    }

    const solo = document.createElement('div');
    solo.className = 'prompt-solo';
    if (mode === 'meaning') {
      solo.append(promptItem('Nghĩa', word.meaning, 'prompt-meaning'));
    } else {
      solo.append(promptItem('Pinyin', word.pinyin, 'prompt-pinyin'));
    }
    const hint = document.createElement('p');
    hint.className = 'prompt-hint';
    hint.textContent = 'Nhớ mặt chữ và viết từng nét vào ô bên dưới.';
    els.writingPrompt.append(solo, hint);
  }

  function computeWriterSize(characterCount) {
    const width = window.innerWidth;
    let size = width <= 640 ? 104 : width <= 900 ? 128 : 146;
    if (characterCount === 3) size = width <= 640 ? 92 : 124;
    if (characterCount >= 4) size = width <= 640 ? 100 : 118;
    return size;
  }

  async function loadCharData(character) {
    if (state.charData.has(character)) {
      return state.charData.get(character);
    }
    if (state.charDataPromises.has(character)) {
      return state.charDataPromises.get(character);
    }
    const promise = fetch(CHAR_DATA_BASE + encodeURIComponent(character) + '.json')
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then((data) => {
        state.charData.set(character, data);
        state.charDataPromises.delete(character);
        return data;
      })
      .catch((error) => {
        state.charDataPromises.delete(character);
        throw error;
      });
    state.charDataPromises.set(character, promise);
    return promise;
  }

  async function createWriters(word, token) {
    const session = state.session;
    if (!session || session.current !== word) return;

    if (typeof window.HanziWriter === 'undefined') {
      setWriterStatus(
        'Không tải được thư viện luyện viết. Kiểm tra kết nối mạng rồi tải lại trang.',
        'is-error',
      );
      setStatus('Không tải được thư viện luyện viết. Có thể chuyển sang từ tiếp theo.');
      els.btnWritingNext.disabled = false;
      return;
    }

    const characters = word.writing;
    setWriterStatus('Đang tải dữ liệu nét chữ…');

    try {
      await Promise.all(characters.map((character) => loadCharData(character)));
    } catch (error) {
      if (token !== state.writerToken) return;
      setWriterStatus(
        'Không tải được dữ liệu nét chữ. Kiểm tra kết nối mạng và thử lại.',
        'is-error',
      );
      setStatus('Không tải được dữ liệu nét chữ. Có thể chuyển sang từ tiếp theo.');
      els.btnWritingNext.disabled = false;
      return;
    }

    if (token !== state.writerToken || state.session !== session) return;

    const size = computeWriterSize(characters.length);
    state.writerSize = size;
    els.writerBoxes.replaceChildren();

    const targets = characters.map(() => {
      const box = document.createElement('div');
      box.className = 'writer-box';
      box.style.width = `${size}px`;
      box.style.height = `${size}px`;
      const target = document.createElement('div');
      target.style.width = `${size}px`;
      target.style.height = `${size}px`;
      box.append(target);
      els.writerBoxes.append(box);
      return target;
    });

    try {
      state.writers = characters.map((character, index) =>
        window.HanziWriter.create(targets[index], character, {
          width: size,
          height: size,
          padding: 10,
          showCharacter: false,
          showOutline: state.settings.showOutline,
          strokeColor: '#1e1c19',
          outlineColor: '#ddd4c4',
          highlightColor: '#8b2f2b',
          drawingColor: '#8b2f2b',
          drawingWidth: Math.max(18, Math.round(size * 0.14)),
          strokeAnimationSpeed: 1,
          delayBetweenStrokes: 220,
          charDataLoader: (char, onComplete, onError) => {
            loadCharData(char)
              .then((data) => onComplete(data))
              .catch((error) => {
                if (typeof onError === 'function') onError(error);
              });
          },
        }),
      );
    } catch (error) {
      setWriterStatus(
        'Không khởi tạo được công cụ luyện viết. Hãy thử lại.',
        'is-error',
      );
      setStatus('Không khởi tạo được công cụ luyện viết. Có thể chuyển sang từ tiếp theo.');
      els.btnWritingNext.disabled = false;
      return;
    }

    els.btnWritingNext.disabled = true;
    beginQuiz(0, token);
  }

  function setActiveBox(index) {
    Array.from(els.writerBoxes.children).forEach((box, boxIndex) => {
      box.classList.toggle('is-active', boxIndex === index);
    });
  }

  function beginQuiz(index, token) {
    const session = state.session;
    const word = session && session.current;
    const writer = state.writers[index];
    if (!session || !word || !writer) return;
    if (token !== state.writerToken) return;

    const total = state.writers.length;
    state.activeWriter = index;
    setActiveBox(index);
    els.btnShowStrokes.disabled = false;
    setWriterStatus(
      state.settings.writingDisplay === 'full'
        ? `Viết chữ ${index + 1}/${total}: ${word.writing[index]}`
        : `Viết chữ ${index + 1}/${total}.`,
    );

    try {
      writer.cancelQuiz();
      writer.quiz({
        onMistake: () => {
          if (token !== state.writerToken || state.session !== session) return;
          setWriterStatus(
            `Nét chưa đúng, thử lại. Chữ ${index + 1}/${total}.`,
          );
        },
        onCorrectStroke: (strokeData) => {
          if (token !== state.writerToken || state.session !== session) return;
          const remaining =
            strokeData && typeof strokeData.strokesRemaining === 'number'
              ? strokeData.strokesRemaining
              : null;
          setWriterStatus(
            remaining !== null && remaining > 0
              ? `Chữ ${index + 1}/${total} · còn ${remaining} nét.`
              : `Chữ ${index + 1}/${total} · sắp hoàn thành.`,
          );
        },
        onComplete: () => {
          if (
            token !== state.writerToken ||
            state.session !== session ||
            session.current !== word
          ) {
            return;
          }
          const box = els.writerBoxes.children[index];
          if (box) {
            box.classList.remove('is-active');
            box.classList.add('is-done');
          }

          if (index + 1 < total) {
            setWriterStatus(
              `Đã viết xong chữ ${index + 1}/${total}. Tiếp tục chữ tiếp theo.`,
              'is-success',
            );
            setStatus(`Đã viết xong chữ ${index + 1}/${total}.`);
            els.btnShowStrokes.disabled = true;
            state.quizTimer = window.setTimeout(() => {
              if (state.session === session && session.current === word) {
                beginQuiz(index + 1, token);
              }
            }, 400);
          } else {
            setWriterStatus(
              'Đã viết xong từ. Chọn “Từ tiếp theo” để tiếp tục.',
              'is-success',
            );
            els.btnWritingNext.disabled = false;
            els.btnShowStrokes.disabled = false;
            setStatus(`Đã viết xong ${word.hanzi}.`);
          }
        },
      });
    } catch (error) {
      setWriterStatus('Không bắt đầu được bài luyện viết. Hãy thử lại.', 'is-error');
    }
  }

  function applyOutline() {
    state.writers.forEach((writer) => {
      try {
        if (state.settings.showOutline) {
          writer.showOutline();
        } else {
          writer.hideOutline();
        }
      } catch (error) {
        /* Ignore writers that have not finished loading. */
      }
    });
  }

  function toggleOutline() {
    state.settings.showOutline = !state.settings.showOutline;
    saveSettings();
    updateOutlineButton();
    applyOutline();
  }

  function animateSample() {
    const session = state.session;
    const writer = state.writers[state.activeWriter];
    if (!session || !session.current || !writer) return;
    const index = state.activeWriter;
    const total = state.writers.length;
    const token = state.writerToken;

    window.clearTimeout(state.quizTimer);
    state.quizTimer = null;
    els.btnShowStrokes.disabled = true;
    els.btnWritingNext.disabled = false;
    setWriterStatus(`Đang xem thứ tự nét của chữ ${index + 1}/${total}…`);
    setStatus(`Đang xem thứ tự nét của chữ ${index + 1}/${total}.`);

    try {
      writer.cancelQuiz();
      if (state.settings.showOutline) writer.showOutline();
      writer.animateCharacter({
        onComplete: () => {
          els.btnShowStrokes.disabled = false;
          if (token !== state.writerToken || state.session !== session) return;
          try {
            writer.hideCharacter();
            if (state.settings.showOutline) {
              writer.showOutline();
            } else {
              writer.hideOutline();
            }
          } catch (error) {
            /* Ignore. */
          }
          beginQuiz(index, token);
        },
      });
    } catch (error) {
      els.btnShowStrokes.disabled = false;
      beginQuiz(index, token);
    }
  }

  function retryWriting() {
    const session = state.session;
    if (!session || !session.current) return;
    resetWritingArea();
    renderWritingCard();
  }

  function finishWritingCard(known) {
    const session = state.session;
    const word = session && session.current;
    if (!session || !word) return;

    recordResult(word, known);
    session.reviews += 1;

    if (known) {
      session.mastered.add(word.id);
    } else {
      session.forgotten.add(word.id);
      session.queue.push(word);
    }

    session.current = null;
    resetWritingArea();
    updateSessionProgress();

    if (session.mastered.size >= session.total && session.queue.length === 0) {
      completeSession();
      return;
    }
    nextWritingCard();
  }

  /* ---------------------------------------------------------------- *
   * Vocabulary list
   * ---------------------------------------------------------------- */

  function listStatus(word) {
    const entry = progressEntry(word.id);
    if (!entry) return 'unseen';
    return entry.status === 'known' ? 'known' : 'learning';
  }

  function normalizeSearchText(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase();
  }

  function listSearchTokens(query) {
    return normalizeSearchText(query).split(/\s+/).filter(Boolean);
  }

  function matchesListFilters(word, tokens, filter) {
    const status = listStatus(word);
    if (filter === 'known' && status !== 'known') return false;
    if (filter === 'unknown' && status === 'known') return false;
    if (tokens.length === 0) return true;
    const haystack = normalizeSearchText(
      [word.hanzi, word.pinyin, word.meaning, word.example]
        .filter(Boolean)
        .join(' '),
    );
    return tokens.every((token) => haystack.includes(token));
  }

  function buildWordTable(words, lessonNumber) {
    const table = document.createElement('table');
    table.className = 'word-table';

    const caption = document.createElement('caption');
    caption.className = 'visually-hidden';
    caption.textContent = `Danh sách từ vựng bài ${lessonNumber}`;
    table.append(caption);

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    ['Hán tự', 'Pinyin', 'Nghĩa', 'Trạng thái'].forEach((label) => {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.append(th);
    });
    thead.append(headRow);

    const tbody = document.createElement('tbody');
    words.forEach((word) => {
      const status = listStatus(word);
      const row = document.createElement('tr');
      row.dataset.status = status;

      const hanziCell = document.createElement('td');
      const hanzi = document.createElement('span');
      hanzi.className = 'word-hanzi';
      hanzi.lang = 'zh-Hans';
      hanzi.textContent = word.hanzi;
      hanziCell.append(hanzi);

      const pinyinCell = document.createElement('td');
      pinyinCell.className = 'word-pinyin';
      pinyinCell.textContent = word.pinyin;

      const meaningCell = document.createElement('td');
      meaningCell.className = 'word-meaning';
      const meaning = document.createElement('span');
      meaning.textContent = word.meaning;
      meaningCell.append(meaning);
      if (word.example) {
        const example = document.createElement('span');
        example.className = 'word-example';
        example.lang = 'zh-Hans';
        example.textContent = word.example;
        meaningCell.append(example);
      }

      const statusCell = document.createElement('td');
      statusCell.className = 'word-status';
      const pill = document.createElement('span');
      pill.className = `status-pill is-${status}`;
      pill.textContent = LIST_STATUS_LABELS[status];
      statusCell.append(pill);

      row.append(hanziCell, pinyinCell, meaningCell, statusCell);
      tbody.append(row);
    });

    table.append(thead, tbody);
    return table;
  }

  function renderListView() {
    const session = state.session;
    if (!session || session.mode !== 'list') return;

    const tokens = listSearchTokens(session.query);
    const visible = session.words.filter((word) =>
      matchesListFilters(word, tokens, session.filter),
    );
    const knownInRange = session.words.filter(
      (word) => listStatus(word) === 'known',
    ).length;

    els.listSummary.textContent =
      visible.length === session.total
        ? `${formatNumber(session.total)} từ · ${formatNumber(knownInRange)} từ đã nhớ.`
        : `Hiển thị ${formatNumber(visible.length)}/${formatNumber(session.total)} từ · ${formatNumber(knownInRange)} từ đã nhớ trong phạm vi.`;

    els.listGroups.replaceChildren();
    els.listEmpty.hidden = visible.length > 0;
    els.listGroups.hidden = visible.length === 0;
    if (visible.length === 0) return;

    const grouped = new Map();
    visible.forEach((word) => {
      if (!grouped.has(word.lesson)) grouped.set(word.lesson, []);
      grouped.get(word.lesson).push(word);
    });

    const fragment = document.createDocumentFragment();
    Array.from(grouped.keys())
      .sort((a, b) => a - b)
      .forEach((lessonNumber) => {
        const words = grouped.get(lessonNumber);
        const known = words.filter((word) => listStatus(word) === 'known').length;

        const section = document.createElement('section');
        section.className = 'word-group';

        const head = document.createElement('div');
        head.className = 'word-group-head';
        const heading = document.createElement('h3');
        heading.textContent = `Bài ${lessonNumber}`;
        const meta = document.createElement('span');
        meta.className = 'word-group-meta';
        meta.textContent = `${formatNumber(words.length)} từ · ${formatNumber(known)} đã nhớ`;
        head.append(heading, meta);

        const wrap = document.createElement('div');
        wrap.className = 'word-table-wrap';
        wrap.append(buildWordTable(words, lessonNumber));

        section.append(head, wrap);
        fragment.append(section);
      });
    els.listGroups.append(fragment);
  }

  /* ---------------------------------------------------------------- *
   * Events
   * ---------------------------------------------------------------- */

  function cacheElements() {
    els.loadingPanel = document.getElementById('loading-panel');
    els.errorPanel = document.getElementById('error-panel');
    els.btnReload = document.getElementById('btn-reload');
    els.setupPanel = document.getElementById('setup-panel');
    els.setupEyebrow = document.getElementById('setup-eyebrow');
    els.setupTitle = document.getElementById('setup-title');
    els.setupLede = document.getElementById('setup-lede');
    els.setupSecondary = document.getElementById('setup-secondary');
    els.levelOptions = document.getElementById('level-options');
    els.scopeOptions = document.getElementById('scope-options');
    els.scopeDetail = document.getElementById('scope-detail');
    els.frontOptions = document.getElementById('front-options');
    els.writingDisplayOptions = document.getElementById('writing-display-options');
    els.selectionCount = document.getElementById('selection-count');
    els.selectionDetail = document.getElementById('selection-detail');
    els.btnStart = document.getElementById('btn-start');
    els.savedProgressText = document.getElementById('saved-progress-text');
    els.btnResetProgress = document.getElementById('btn-reset-progress');
    els.setupForm = document.getElementById('setup-form');

    els.tabFlashcards = document.getElementById('tab-flashcards');
    els.tabWriting = document.getElementById('tab-writing');
    els.tabList = document.getElementById('tab-list');

    els.session = document.getElementById('session');
    els.sessionLevel = document.getElementById('session-level');
    els.sessionScope = document.getElementById('session-scope');
    els.sessionMode = document.getElementById('session-mode');
    els.btnExit = document.getElementById('btn-exit');
    els.sessionProgress = document.getElementById('session-progress');
    els.progressKnown = document.getElementById('progress-known');
    els.progressDetail = document.getElementById('progress-detail');
    els.progressFill = document.getElementById('progress-fill');
    els.progressBar = document.getElementById('progress-bar');

    els.flashcardPanel = document.getElementById('flashcard-panel');
    els.cardLesson = document.getElementById('card-lesson');
    els.cardPosition = document.getElementById('card-position');
    els.frontLabel = document.getElementById('front-label');
    els.frontValue = document.getElementById('front-value');
    els.revealPanel = document.getElementById('reveal-panel');
    els.answerList = document.getElementById('answer-list');
    els.cardExample = document.getElementById('card-example');
    els.revealControls = document.getElementById('reveal-controls');
    els.ratingControls = document.getElementById('rating-controls');
    els.btnReveal = document.getElementById('btn-reveal');
    els.btnAgain = document.getElementById('btn-again');
    els.btnKnown = document.getElementById('btn-known');

    els.writingPanel = document.getElementById('writing-panel');
    els.writingLesson = document.getElementById('writing-lesson');
    els.writingPosition = document.getElementById('writing-position');
    els.writingPrompt = document.getElementById('writing-prompt');
    els.writerBoxes = document.getElementById('writer-boxes');
    els.writerStatus = document.getElementById('writer-status');
    els.btnShowStrokes = document.getElementById('btn-show-strokes');
    els.btnOutlineToggle = document.getElementById('btn-outline-toggle');
    els.btnRetry = document.getElementById('btn-retry');
    els.btnWritingAgain = document.getElementById('btn-writing-again');
    els.btnWritingNext = document.getElementById('btn-writing-next');

    els.listPanel = document.getElementById('list-panel');
    els.listSearch = document.getElementById('list-search');
    els.listFilter = document.getElementById('list-filter');
    els.listSummary = document.getElementById('list-summary');
    els.listGroups = document.getElementById('list-groups');
    els.listEmpty = document.getElementById('list-empty');
    els.btnClearListFilters = document.getElementById('btn-clear-list-filters');

    els.completionPanel = document.getElementById('completion-panel');
    els.completionEyebrow = document.getElementById('completion-eyebrow');
    els.completionTitle = document.getElementById('completion-title');
    els.completionLede = document.getElementById('completion-lede');
    els.completionStats = document.getElementById('completion-stats');
    els.btnRestartSession = document.getElementById('btn-restart-session');
    els.btnBackSetup = document.getElementById('btn-back-setup');

    els.srStatus = document.getElementById('sr-status');
    els.footerCount = document.getElementById('footer-count');
    els.toast = document.getElementById('toast');
  }

  function bindEvents() {
    els.btnReload.addEventListener('click', () => window.location.reload());

    els.levelOptions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-level]');
      if (!button) return;
      setLevel(Number(button.dataset.level));
      syncSetupUI();
    });

    els.scopeOptions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-scope]');
      if (!button) return;
      state.settings.scope = button.dataset.scope;
      saveSettings();
      syncSetupUI();
    });

    els.frontOptions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-front]');
      if (!button) return;
      state.settings.frontSide = button.dataset.front;
      saveSettings();
      syncSetupUI();
    });

    els.writingDisplayOptions.addEventListener('click', (event) => {
      const button = event.target.closest('[data-display]');
      if (!button) return;
      state.settings.writingDisplay = button.dataset.display;
      saveSettings();
      syncSetupUI();
    });

    els.scopeDetail.addEventListener('change', (event) => {
      const level = getLevel(state.settings.level);
      if (!level) return;
      if (event.target.id === 'lesson-select') {
        state.settings.lesson = clampInt(
          event.target.value,
          1,
          level.lessonCount,
          1,
        );
      } else if (event.target.id === 'end-lesson-select') {
        state.settings.endLesson = clampInt(
          event.target.value,
          1,
          level.lessonCount,
          level.lessonCount,
        );
      } else {
        return;
      }
      saveSettings();
      updateSelectionSummary();
    });

    els.setupForm.addEventListener('submit', (event) => {
      event.preventDefault();
      startSession();
    });

    els.tabFlashcards.addEventListener('click', () => switchMode('flashcards'));
    els.tabWriting.addEventListener('click', () => switchMode('writing'));
    els.tabList.addEventListener('click', () => switchMode('list'));

    els.listSearch.addEventListener('input', () => {
      const session = state.session;
      if (!session || session.mode !== 'list') return;
      session.query = els.listSearch.value;
      renderListView();
    });

    els.listFilter.addEventListener('click', (event) => {
      const button = event.target.closest('[data-filter]');
      if (!button || !LIST_FILTERS.includes(button.dataset.filter)) return;
      const session = state.session;
      if (!session || session.mode !== 'list') return;
      session.filter = button.dataset.filter;
      setGroupPressed(els.listFilter, 'filter', session.filter);
      renderListView();
    });

    els.btnClearListFilters.addEventListener('click', () => {
      const session = state.session;
      if (!session || session.mode !== 'list') return;
      session.query = '';
      session.filter = 'all';
      els.listSearch.value = '';
      setGroupPressed(els.listFilter, 'filter', 'all');
      renderListView();
      els.listSearch.focus();
    });

    els.btnResetProgress.addEventListener('click', () => {
      if (!window.confirm('Xóa toàn bộ tiến độ đã lưu trên trình duyệt này?')) return;
      state.progress = { words: {} };
      saveProgress();
      updateSavedProgress();
      updateSelectionSummary();
      showToast('Đã xóa tiến độ đã lưu.');
    });

    els.btnReveal.addEventListener('click', revealFlashcard);
    els.btnAgain.addEventListener('click', () => rateFlashcard(false));
    els.btnKnown.addEventListener('click', () => rateFlashcard(true));
    els.btnExit.addEventListener('click', () => endSession(false));

    els.btnShowStrokes.addEventListener('click', animateSample);
    els.btnOutlineToggle.addEventListener('click', toggleOutline);
    els.btnRetry.addEventListener('click', retryWriting);
    els.btnWritingAgain.addEventListener('click', () => finishWritingCard(false));
    els.btnWritingNext.addEventListener('click', () => {
      const session = state.session;
      if (!session || !session.current) return;
      finishWritingCard(true);
    });

    els.btnRestartSession.addEventListener('click', () => {
      state.session = null;
      startSession();
    });
    els.btnBackSetup.addEventListener('click', () => endSession(true));

    document.addEventListener('keydown', (event) => {
      const session = state.session;
      if (!session || session.mode !== 'flashcards' || session.completed) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const tagName = event.target.tagName;
      const inControl =
        tagName === 'BUTTON' ||
        tagName === 'SELECT' ||
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA';

      if (event.code === 'Space' && !session.revealed && !inControl) {
        event.preventDefault();
        revealFlashcard();
      } else if (session.revealed && (event.key === '1' || event.key === '2')) {
        event.preventDefault();
        rateFlashcard(event.key === '2');
      }
    });

    window.addEventListener('resize', () => {
      window.clearTimeout(state.resizeTimer);
      state.resizeTimer = window.setTimeout(() => {
        const session = state.session;
        if (!session || session.mode !== 'writing' || !session.current) return;
        const size = computeWriterSize(session.current.writing.length);
        if (size === state.writerSize) return;
        resetWritingArea();
        renderWritingCard();
      }, 250);
    });
  }

  async function init() {
    cacheElements();
    bindEvents();

    try {
      state.data = await loadData();
    } catch (error) {
      console.error(error);
      els.loadingPanel.hidden = true;
      els.errorPanel.hidden = false;
      return;
    }

    normalizeSettingsForData();
    renderLevelOptions();
    syncSetupUI();
    renderScopeDetail();
    els.footerCount.textContent = formatNumber(totalWordCount());
    els.loadingPanel.hidden = true;
    els.setupPanel.hidden = false;
  }

  init();
})();
