
const API_ENDPOINT =
  "https://clip-hunter-api.myxas322.workers.dev/api/clips?category=all";

const categories = {
  dota2: { title: "Dota 2", target: 25 },
  justchatting: { title: "Общение", target: 15 },
  cs2: { title: "CS2", target: 10 }
};

let selectedCategory = "all";
let dailyData = null;
let isLoading = false;
let errorMessage = "";
let selectedClipIds = new Set();
let activeTwitchClipId = "";
const CLIP_QUEUE_STORAGE_KEY = "clip-hunter-montage-queue-v1";
let clipQueue = loadClipQueue();

function loadClipQueue() {
  try {
    const saved = localStorage.getItem(CLIP_QUEUE_STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed)
      ? parsed.filter(clip => clip && clip.id && /^https:\/\/www\.twitch\.tv\//i.test(clip.url || ""))
      : [];
  } catch (error) {
    console.warn("Не удалось прочитать очередь монтажа:", error);
    return [];
  }
}

function saveClipQueue() {
  try {
    localStorage.setItem(CLIP_QUEUE_STORAGE_KEY, JSON.stringify(clipQueue));
  } catch (error) {
    console.warn("Не удалось сохранить очередь монтажа:", error);
    alert("Не удалось сохранить очередь. Возможно, в браузере закончилось место.");
  }
}

let editorOpen = false;
let editorUrl = "";
let editorFile = null;
let editorDuration = 0;
let trimStart = 0;
let trimEnd = 0;
let videoZoom = 1;
let videoX = 50;
let videoY = 50;

let ffmpeg = null;
let ffmpegLogMessages = [];
let isExporting = false;
let isAnalyzingVideo = false;
let highlightResults = [];
let twitchCaptureStream = null;
let twitchCaptureVideo = null;
let twitchCaptureFrame = null;
let twitchCaptureLastSample = 0;
let twitchCaptureStartedAt = 0;
let twitchCaptureClipId = "";
let twitchCaptureSamples = [];
let twitchCaptureLastPixels = null;
let twitchCaptureStatus = "Захват ещё не включён.";
let twitchCaptureResults = [];

const app = document.querySelector("#app");

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function formatViews(value) {
  return new Intl.NumberFormat("ru-RU").format(value || 0);
}

function formatDuration(value) {
  const seconds = Math.floor(Number(value) || 0);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function getClipScoreBreakdown(clip, maxViews) {
  const views = Math.max(0, Number(clip.view_count) || 0);
  const duration = Math.max(0, Number(clip.duration) || 0);

  // Это предварительная оценка по открытым метаданным Twitch, не анализ видео.
  const popularity = maxViews > 0
    ? 50 * Math.log1p(views) / Math.log1p(maxViews)
    : 0;

  let freshness = 0;
  const created = new Date(clip.created_at);

  if (!Number.isNaN(created.getTime())) {
    const ageDays = Math.max(0, (Date.now() - created.getTime()) / 86400000);
    freshness = 30 * Math.exp(-ageDays / 14);
  }

  let durationScore = 0;
  if (duration >= 15 && duration <= 60) {
    durationScore = 20;
  } else if (duration < 15) {
    durationScore = 20 * (duration / 15);
  } else if (duration <= 120) {
    durationScore = 20 * ((120 - duration) / 60);
  }

  const popularityPoints = Math.round(popularity);
  const freshnessPoints = Math.round(freshness);
  const durationPoints = Math.round(durationScore);

  return {
    total: Math.min(100, popularityPoints + freshnessPoints + durationPoints),
    popularity: popularityPoints,
    freshness: freshnessPoints,
    duration: durationPoints
  };
}

function getViralScore(clip, maxViews) {
  return getClipScoreBreakdown(clip, maxViews).total;
}

function getAllRawClips() {
  if (!dailyData) return [];

  return Object.keys(categories).flatMap(key => {
    const list = dailyData.categories?.[key];
    return Array.isArray(list) ? list : [];
  });
}

function getMaxViews() {
  return Math.max(
    0,
    ...getAllRawClips().map(clip => Number(clip.view_count) || 0)
  );
}

function getCategoryClips(key) {
  const list = dailyData?.categories?.[key];
  return Array.isArray(list) ? list : [];
}

function getClips() {
  if (!dailyData) return [];

  const maxViews = getMaxViews();
  let clips;

  if (selectedCategory === "all") {
    const unique = new Map();

    getAllRawClips().forEach(clip => {
      if (clip.id) unique.set(clip.id, clip);
    });

    clips = [...unique.values()];
  } else {
    clips = getCategoryClips(selectedCategory);
  }

  return clips
    .map(clip => {
      const scoreBreakdown = getClipScoreBreakdown(clip, maxViews);
      return {
        ...clip,
        scoreBreakdown,
        viralScore: scoreBreakdown.total,
        videoAnalyzed: false
      };
    })
    .sort((a, b) => b.viralScore - a.viralScore);
}

function formatUpdated() {
  if (!dailyData?.updated_at) return "Время обновления не указано";

  const date = new Date(dailyData.updated_at);

  if (Number.isNaN(date.getTime())) {
    return "Время обновления не указано";
  }

  return "Обновлено: " + date.toLocaleString("ru-RU");
}

function renderEditor() {
  if (!editorOpen) return "";

  if (!editorUrl) {
    return `
      <section class="editor-panel">
        <h2>🎬 Редактор Shorts</h2>
        <p class="editor-description">
          Загрузи видео с телефона, чтобы подготовить вертикальный ролик.
        </p>

        <div class="upload-choices">
          <label class="upload-button">
            <span>＋ Выбрать из галереи</span>
            <input
              id="video-upload"
              class="upload-input"
              type="file"
              accept="video/*"
            >
          </label>
          <label class="upload-button secondary-upload">
            <span>📁 Выбрать MP4 из файлов</span>
            <input
              id="video-file-upload"
              class="upload-input"
              type="file"
              accept=".mp4,video/mp4,application/octet-stream"
            >
          </label>
        </div>
        <div id="upload-status" class="editor-hint" aria-live="polite">
          Можно выбрать ролик из галереи или открыть MP4 через файловый менеджер.
        </div>

        <div class="editor-hint">
          Выбирай видео, на повторную публикацию которого у тебя есть права.
        </div>
      </section>
    `;
  }

  return `
    <section class="editor-panel">
      <h2>🎬 Редактор Shorts</h2>

      <p class="editor-description">
        ${escapeHTML(editorFile?.name || "Загруженное видео")}
      </p>

      <div class="shorts-layout">
        <div class="shorts-frame">
          <video
            id="editor-video"
            src="${editorUrl}"
            playsinline
            controls
          ></video>
          <div class="shorts-guide">9:16</div>
        </div>

        <div class="editor-controls">
          <h3>Обрезка видео</h3>

          <label class="control-label">
            Начало фрагмента:
            <strong id="start-value">${trimStart.toFixed(1)} сек.</strong>
          </label>
          <input
            id="trim-start"
            type="range"
            min="0"
            max="${Math.max(0.1, editorDuration)}"
            step="0.1"
            value="${trimStart}"
          >

          <label class="control-label">
            Конец фрагмента:
            <strong id="end-value">${trimEnd.toFixed(1)} сек.</strong>
          </label>
          <input
            id="trim-end"
            type="range"
            min="0"
            max="${Math.max(0.1, editorDuration)}"
            step="0.1"
            value="${trimEnd}"
          >

          <div class="editor-duration">
            Длительность выбранного фрагмента:
            <strong>${Math.max(0, trimEnd - trimStart).toFixed(1)} сек.</strong>
          </div>

          <h3>Настройка кадра</h3>

          <label class="control-label">
            Масштаб:
            <strong id="zoom-value">${videoZoom.toFixed(1)}×</strong>
          </label>
          <input id="video-zoom" type="range" min="1" max="3" step="0.1" value="${videoZoom}">

          <label class="control-label">
            Положение по горизонтали:
            <strong id="x-value">${videoX}%</strong>
          </label>
          <input id="video-x" type="range" min="0" max="100" value="${videoX}">

          <label class="control-label">
            Положение по вертикали:
            <strong id="y-value">${videoY}%</strong>
          </label>
          <input id="video-y" type="range" min="0" max="100" value="${videoY}">

          <div class="editor-actions">
            <button class="editor-action" data-action="play-from-start">
              ▶ С начала фрагмента
            </button>

            <button class="editor-action" data-action="reset-editor">
              ↺ Сбросить настройки
            </button>

            <button
              class="editor-action"
              data-action="export-video"
              ${isExporting ? "disabled" : ""}
            >
              ${isExporting ? "⏳ Обработка видео..." : "⬇ Сохранить MP4"}
            </button>

            <button
              class="editor-action secondary"
              data-action="remove-video"
              ${isExporting ? "disabled" : ""}
            >
              Удалить видео
            </button>
          </div>

          <div id="export-status" class="editor-hint">
            Готово к экспорту. Нажми «Сохранить MP4».
          </div>

          <div id="export-progress" style="
            display:none;
            height:9px;
            margin-top:10px;
            background:#30384a;
            border-radius:10px;
            overflow:hidden;
          ">
            <div id="export-progress-bar" style="
              width:0%;
              height:100%;
              background:#4ade80;
              transition:width .2s;
            "></div>
          </div>

          <div class="editor-hint">
            Экспорт создаёт вертикальное видео 1080 × 1920 в формате MP4.
            Обработка происходит в браузере телефона.
          </div>
        </div>
      </div>
      <section class="highlight-panel">
        <h3>✨ Поиск интересных моментов</h3>
        <p class="editor-description">Ищем всплески громкости и резкие изменения изображения. Файл остаётся в браузере.</p>
        <button class="editor-action" data-action="analyze-video" ${isAnalyzingVideo ? "disabled" : ""}>${isAnalyzingVideo ? "⏳ Анализируем..." : "🔎 Найти хайлайты"}</button>
        <div id="analysis-status" class="editor-hint">Нажми кнопку, чтобы найти потенциально интересные эпизоды.</div>
        <div id="analysis-results" class="highlight-results"></div>
        <div class="editor-hint">Первая версия обнаруживает технические признаки активности, но пока не распознаёт смысл речи, эмоции или игровые события.</div>
      </section>
    </section>
  `;
}

function updateVideoAppearance() {
  const video = document.querySelector("#editor-video");
  if (!video) return;

  video.style.objectPosition = `${videoX}% ${videoY}%`;
  video.style.transform = `scale(${videoZoom})`;

  const zoomLabel = document.querySelector("#zoom-value");
  const xLabel = document.querySelector("#x-value");
  const yLabel = document.querySelector("#y-value");

  if (zoomLabel) zoomLabel.textContent = `${videoZoom.toFixed(1)}×`;
  if (xLabel) xLabel.textContent = `${videoX}%`;
  if (yLabel) yLabel.textContent = `${videoY}%`;
}

function renderClipQueue() {
  if (!clipQueue.length) return "";
  const items = clipQueue.map(clip => '<div class="clip-meta" style="padding:10px;border-bottom:1px solid #30384a;"><strong>' + escapeHTML(clip.title || "Без названия") + '</strong><p>' + escapeHTML(clip.broadcaster_name || "Неизвестный канал") + '</p><a class="watch-button" href="' + escapeHTML(clip.url) + '" target="_blank" rel="noopener noreferrer">Открыть на Twitch</a> <button class="editor-action secondary" data-action="remove-queue-item" data-clip-id="' + escapeHTML(clip.id) + '">Убрать</button></div>').join("");
  return '<section class="editor-panel" style="margin:18px 0;"><h2>📋 Очередь для монтажа (' + clipQueue.length + ')</h2><p class="editor-description">Открой оригинал на Twitch, затем загрузи видеофайл в редактор Shorts, если у тебя есть право на его использование.</p>' + items + '<button class="editor-action secondary" data-action="clear-queue">Очистить очередь</button></section>';
}

function render() {
  if (!app) return;

  const counts = dailyData?.counts || {};
  const targets = dailyData?.targets || {};
  const clips = getClips();
  const total = dailyData?.total_count ?? clips.length;

  const tabs = `
    <div class="section-title">КАТЕГОРИИ КЛИПОВ</div>
    <nav class="tabs">
      <button class="tab ${selectedCategory === "all" ? "active" : ""}" data-category="all">
        Все (${total})
      </button>

      ${Object.entries(categories).map(([key, config]) => `
        <button class="tab ${selectedCategory === key ? "active" : ""}" data-category="${key}">
          ${config.title} (${counts[key] || 0}/${targets[key] ?? config.target})
        </button>
      `).join("")}
    </nav>
  `;

  const selectedCount = selectedClipIds.size;
  const allVisibleSelected = clips.length > 0 && clips.every(clip => selectedClipIds.has(String(clip.id)));

  const cards = clips.map(clip => {
    const clipUrl = /^https:\/\/www\.twitch\.tv\//i.test(clip.url || "")
      ? clip.url
      : "#";

    const thumbnail = /^https:\/\//i.test(clip.thumbnail_url || "")
      ? clip.thumbnail_url
      : "";

    const score = clip.viralScore;
    const scoreColor = score >= 70
      ? "#35d07f"
      : score >= 40
        ? "#f0b84b"
        : "#9ca3af";

    return `
      <article class="clip-card">
        <label style="display:flex;align-items:center;gap:8px;padding:10px 12px;color:#e5e7eb;font-size:14px;cursor:pointer;">
          <input type="checkbox" class="clip-select" data-clip-id="${escapeHTML(clip.id)}" ${selectedClipIds.has(String(clip.id)) ? "checked" : ""} style="width:18px;height:18px;accent-color:#7c5cff;">
          Выбрать клип
        </label>
        ${activeTwitchClipId === String(clip.id)
          ? `<div class="twitch-player-wrap" style="position:relative;width:100%;aspect-ratio:16/9;background:#000;">
              <iframe
                src="https://clips.twitch.tv/embed?clip=${encodeURIComponent(String(clip.id))}&parent=${encodeURIComponent(location.hostname)}&autoplay=false"
                title="Twitch clip: ${escapeHTML(clip.title || "Клип")}"
                allow="autoplay; fullscreen"
                allowfullscreen
                loading="lazy"
                style="position:absolute;inset:0;width:100%;height:100%;border:0;"
              ></iframe>
            </div>`
          : `<a class="thumbnail-link"
               href="${escapeHTML(clipUrl)}"
               target="_blank"
               rel="noopener noreferrer">
              ${thumbnail
                ? `<img class="thumbnail" src="${escapeHTML(thumbnail)}" alt="${escapeHTML(clip.title)}" loading="lazy">`
                : `<div class="message">Превью недоступно</div>`
              }
              <span class="duration">${formatDuration(clip.duration)}</span>
            </a>`
        }

        <div class="clip-info">
          <div style="
            display:inline-block;
            margin-bottom:10px;
            padding:6px 10px;
            border-radius:8px;
            background:#252a35;
            color:${scoreColor};
            font-weight:700;
            font-size:14px;">
            📊 ${score}/100 — предварительный рейтинг
          </div>

          <h3>${escapeHTML(clip.title || "Без названия")}</h3>

          <p class="streamer">
            ${escapeHTML(clip.broadcaster_name || "Неизвестный канал")}
          </p>

          <div class="clip-meta">
            <span>👁 ${formatViews(clip.view_count)}</span>
            <span>${escapeHTML(clip.category || clip.game_name || "")}</span>
            <span>${escapeHTML(clip.language || "язык не указан")}</span>
          </div>

          <div class="editor-hint" style="margin:0 0 12px;">
            Популярность: ${clip.scoreBreakdown.popularity}/50 ·
            Свежесть: ${clip.scoreBreakdown.freshness}/30 ·
            Длительность: ${clip.scoreBreakdown.duration}/20
            <br>🎞 Видео ещё не анализировалось — это оценка только по статистике Twitch.
          </div>

          ${clipUrl !== "#"
            ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                <button class="watch-button" type="button" data-action="toggle-twitch-player" data-clip-id="${escapeHTML(clip.id)}">${activeTwitchClipId === String(clip.id) ? "Закрыть плеер" : "▶ Смотреть здесь"}</button>
                <a class="watch-button" href="${escapeHTML(clipUrl)}" target="_blank" rel="noopener noreferrer">Открыть на Twitch</a>
              </div>
              <section class="editor-panel" style="margin:12px 0;padding:12px;">
                <strong>🔬 Анализ изображения плеера</strong>
                <p class="editor-hint" style="margin:6px 0 10px;">Разреши захват этой вкладки — Clip-Hunter будет автоматически сравнивать кадры примерно раз в секунду. Звук не записывается.</p>
                <div style="display:flex;gap:8px;flex-wrap:wrap;">
                  <button class="watch-button" type="button" data-action="start-twitch-analysis" data-clip-id="${escapeHTML(clip.id)}" ${twitchCaptureStream ? "disabled" : ""}>${twitchCaptureStream ? "Анализ изображения включён" : "▶ Включить автоанализ"}</button>
                  <button class="watch-button" type="button" data-action="analyze-twitch-now" data-clip-id="${escapeHTML(clip.id)}" ${!twitchCaptureStream ? "disabled" : ""}>🔎 Анализировать сейчас</button>
                  <button class="watch-button" type="button" data-action="stop-twitch-analysis" ${!twitchCaptureStream ? "disabled" : ""}>Остановить</button>
                </div>
                <div id="twitch-analysis-status" class="editor-hint" style="margin-top:8px;" aria-live="polite">${escapeHTML(twitchCaptureStatus)}</div>
                <div id="twitch-analysis-results" class="editor-hint">${renderTwitchCaptureResults()}</div>
                <p class="editor-hint">Это поиск резких визуальных изменений, а не распознавание игровых событий. Браузер попросит выбрать вкладку для захвата; выбери вкладку Clip-Hunter. На телефонах функция может быть недоступна.</p>
              </section>`
            : `<span class="watch-button">Ссылка недоступна</span>`
          }
        </div>
      </article>
    `;
  }).join("");

  app.innerHTML = `
    <header class="header">
      <div>
        <div class="brand">◈ CLIP HUNTER</div>
        <div class="sub">TWITCH CLIP DISCOVERY</div>
      </div>

      <button class="refresh" data-action="refresh" ${isLoading ? "disabled" : ""}>
        ${isLoading ? "Загрузка..." : "↻ Обновить"}
      </button>
    </header>

    <section class="hero">
      <h1>Находи интересные моменты.</h1>
      <p>
        Подборка Twitch-клипов из Dota 2, CS2 и общения.
        Выбирай категорию и открывай клипы на Twitch.
      </p>

      <button class="primary" data-action="search" ${isLoading ? "disabled" : ""}>
        ${isLoading ? "ЗАГРУЖАЕМ КЛИПЫ..." : "⌕ НАЧАТЬ ПОИСК"}
      </button>

      <button class="editor-open-button" data-action="toggle-editor">
        ${editorOpen ? "Закрыть редактор" : "🎬 Редактор Shorts"}
      </button>
    </section>

    ${dailyData ? `
      <section class="summary">
        <div class="summary-number">
          ${total}
          <small>клипов найдено</small>
        </div>

        <div class="summary-details">
          <strong>Ежедневная подборка</strong>
          <p>
            Dota 2: ${counts.dota2 || 0}/${targets.dota2 ?? 25} ·
            Общение: ${counts.justchatting || 0}/${targets.justchatting ?? 15} ·
            CS2: ${counts.cs2 || 0}/${targets.cs2 ?? 10}
          </p>
          <small>${formatUpdated()}</small>
        </div>
      </section>
    ` : ""}

    ${errorMessage ? `
      <div class="message error">
        <strong>Не удалось загрузить клипы</strong>
        <p>${escapeHTML(errorMessage)}</p>
        <button class="refresh" data-action="refresh">Попробовать снова</button>
      </div>
    ` : ""}

    ${renderEditor()}

    ${dailyData ? `
      ${tabs}
      <div style="margin:12px 0 18px;color:#9ca3af;font-size:13px;">
        📊 Сортировка по предварительному рейтингу: просмотры, свежесть и длительность. Само видео в этой подборке не анализируется.
      </div>
      <section style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin:16px 0;">
        <button class="editor-action secondary" data-action="toggle-visible-selection">
          ${allVisibleSelected ? "Снять выбор со всех" : "Выбрать все в категории"}
        </button>
        <button class="editor-action" data-action="queue-selected" ${selectedCount ? "" : "disabled"}>
          ＋ В очередь монтажа (${selectedCount})
        </button>
      </section>
      ${renderClipQueue()}
      <section class="clips-grid">
        ${clips.length ? cards : `<div class="message">В этой категории пока нет клипов.</div>`}
      </section>
    ` : `
      <div class="message">
        ${isLoading
          ? "Связываемся с Twitch и получаем подборку..."
          : "Нажми «Начать поиск», чтобы загрузить клипы."
        }
      </div>
    `}

    <footer class="footer">
      Clip Hunter · Twitch<br>
      Рейтинг клипов предварительный: учитывает просмотры, свежесть и длительность.
      Он не анализирует звук, кадры, эмоции или игровые события Twitch-клипов.
      Реальный поиск всплесков звука и изменений изображения доступен для видеофайла,
      который загружен в редактор Shorts.
      Права на повторную публикацию клипов необходимо проверять отдельно.
    </footer>
  `;

  updateVideoAppearance();
}

function renderTwitchCaptureResults() {
  if (!twitchCaptureResults.length) return "";
  return twitchCaptureResults.map((item, index) =>
    '<div style="padding:6px 0;border-top:1px solid #30384a;">' +
    '<strong>Момент ' + (index + 1) + '</strong> — примерно через ' +
    Math.round(item.elapsed) + ' сек. после включения анализа · изменение кадра ' +
    Math.round(item.change * 100) + '%</div>'
  ).join("");
}

function setTwitchCaptureStatus(message) {
  twitchCaptureStatus = message;
  const node = document.querySelector("#twitch-analysis-status");
  if (node) node.textContent = message;
}

function stopTwitchVisualCapture(message = "Анализ остановлен.") {
  if (twitchCaptureFrame) cancelAnimationFrame(twitchCaptureFrame);
  twitchCaptureFrame = null;
  if (twitchCaptureStream) twitchCaptureStream.getTracks().forEach(track => track.stop());
  twitchCaptureStream = null;
  if (twitchCaptureVideo) {
    twitchCaptureVideo.pause();
    twitchCaptureVideo.srcObject = null;
  }
  twitchCaptureVideo = null;
  twitchCaptureLastPixels = null;
  setTwitchCaptureStatus(message);
  const startButton = document.querySelector('[data-action="start-twitch-analysis"]');
  const manualButton = document.querySelector('[data-action="analyze-twitch-now"]');
  const stopButton = document.querySelector('[data-action="stop-twitch-analysis"]');
  if (startButton) { startButton.disabled = false; startButton.textContent = "▶ Включить автоанализ"; }
  if (manualButton) manualButton.disabled = true;
  if (stopButton) stopButton.disabled = true;
}

async function startTwitchVisualCapture(clipId) {
  if (twitchCaptureStream) return;
  if (!navigator.mediaDevices?.getDisplayMedia) {
    setTwitchCaptureStatus("Этот браузер не поддерживает захват вкладки. Попробуй Chrome или Edge на компьютере.");
    return;
  }
  try {
    const captureRequest = navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 2, max: 5 } },
      audio: false
    });
    twitchCaptureStream = await captureRequest;
    twitchCaptureClipId = String(clipId || "");
    twitchCaptureSamples = [];
    twitchCaptureResults = [];
    twitchCaptureLastPixels = null;
    twitchCaptureLastSample = 0;
    twitchCaptureStartedAt = performance.now();

    twitchCaptureVideo = document.createElement("video");
    twitchCaptureVideo.muted = true;
    twitchCaptureVideo.playsInline = true;
    twitchCaptureVideo.srcObject = twitchCaptureStream;
    await twitchCaptureVideo.play();

    twitchCaptureStream.getVideoTracks()[0]?.addEventListener("ended", () => {
      stopTwitchVisualCapture("Захват вкладки завершён браузером.");
    }, { once: true });

    setTwitchCaptureStatus("Автоанализ работает. Выбери в окне разрешений вкладку Clip-Hunter.");
    const startButton = document.querySelector('[data-action="start-twitch-analysis"]');
    const manualButton = document.querySelector('[data-action="analyze-twitch-now"]');
    const stopButton = document.querySelector('[data-action="stop-twitch-analysis"]');
    if (startButton) { startButton.disabled = true; startButton.textContent = "Автоанализ включён"; }
    if (manualButton) manualButton.disabled = false;
    if (stopButton) stopButton.disabled = false;

    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 54;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const sampleFrame = now => {
      if (!twitchCaptureStream || !twitchCaptureVideo || twitchCaptureVideo.readyState < 2) {
        twitchCaptureFrame = requestAnimationFrame(sampleFrame);
        return;
      }
      if (now - twitchCaptureLastSample >= 1000) {
        twitchCaptureLastSample = now;
        const player = document.querySelector(".twitch-player-wrap");
        const rect = player?.getBoundingClientRect();
        const scaleX = twitchCaptureVideo.videoWidth / Math.max(1, window.innerWidth);
        const scaleY = twitchCaptureVideo.videoHeight / Math.max(1, window.innerHeight);
        if (rect && rect.width > 20 && rect.height > 20) {
          const sx = Math.max(0, rect.left * scaleX);
          const sy = Math.max(0, rect.top * scaleY);
          const sw = Math.min(twitchCaptureVideo.videoWidth - sx, rect.width * scaleX);
          const sh = Math.min(twitchCaptureVideo.videoHeight - sy, rect.height * scaleY);
          if (sw > 0 && sh > 0) {
            try {
              context.drawImage(twitchCaptureVideo, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
              const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
              if (twitchCaptureLastPixels) {
                let difference = 0;
                for (let i = 0; i < pixels.length; i += 4) {
                  difference += (Math.abs(pixels[i] - twitchCaptureLastPixels[i]) +
                    Math.abs(pixels[i + 1] - twitchCaptureLastPixels[i + 1]) +
                    Math.abs(pixels[i + 2] - twitchCaptureLastPixels[i + 2])) / 3;
                }
                const change = difference / (canvas.width * canvas.height * 255);
                twitchCaptureSamples.push({ elapsed: (now - twitchCaptureStartedAt) / 1000, change });
                if (twitchCaptureSamples.length > 900) twitchCaptureSamples.shift();
                if (twitchCaptureSamples.length % 20 === 0) {
                  setTwitchCaptureStatus("Автоанализ идёт: просмотрено " + twitchCaptureSamples.length +
                    " секунд изображения. Звук не записывается.");
                  analyzeTwitchCaptureWindow(false);
                }
              }
              twitchCaptureLastPixels = new Uint8ClampedArray(pixels);
            } catch (error) {
              setTwitchCaptureStatus("Не удалось прочитать изображение вкладки. Проверь, что выбрана вкладка Clip-Hunter.");
            }
          }
        }
      }
      twitchCaptureFrame = requestAnimationFrame(sampleFrame);
    };
    twitchCaptureFrame = requestAnimationFrame(sampleFrame);
  } catch (error) {
    twitchCaptureStream = null;
    const message = error?.name === "NotAllowedError"
      ? "Захват не разрешён. Нажми кнопку и выбери вкладку Clip-Hunter."
      : "Не удалось включить захват: " + (error.message || "ошибка браузера");
    setTwitchCaptureStatus(message);
  }
}

function analyzeTwitchCaptureWindow(manual = true) {
  const cutoff = manual ? Math.max(0, (performance.now() - twitchCaptureStartedAt) / 1000 - 30) : 0;
  const samples = twitchCaptureSamples.filter(item => item.elapsed >= cutoff);
  if (samples.length < 3) {
    if (manual) setTwitchCaptureStatus("Пока мало кадров для сравнения. Посмотри клип ещё несколько секунд.");
    return;
  }
  const candidates = samples
    .filter((item, index) => item.change >= 0.10 &&
      item.change >= (samples[index - 1]?.change || 0) &&
      item.change >= (samples[index + 1]?.change || 0))
    .sort((a, b) => b.change - a.change)
    .slice(0, 5)
    .sort((a, b) => a.elapsed - b.elapsed);
  twitchCaptureResults = candidates;
  const results = document.querySelector("#twitch-analysis-results");
  if (results) results.innerHTML = renderTwitchCaptureResults();
  if (candidates.length) {
    setTwitchCaptureStatus("Найдено визуальных всплесков: " + candidates.length +
      (manual ? " за последние 30 секунд просмотра." : ". Идёт дальнейший поиск."));
  } else if (manual) {
    setTwitchCaptureStatus("За последние 30 секунд резких изменений не обнаружено. Продолжай просмотр.");
  }
}

async function loadClips() {
  if (isLoading) return;

  isLoading = true;
  errorMessage = "";
  render();

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "GET",
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error("Ошибка сервера: " + response.status);
    }

    const data = await response.json();

    if (data.status === "error" || data.error) {
      throw new Error(data.message || data.error);
    }

    if (!data.categories || typeof data.categories !== "object") {
      throw new Error("Ответ API не содержит категории клипов.");
    }

    dailyData = data;
  } catch (error) {
    errorMessage = error.message || "Неизвестная ошибка";
  } finally {
    isLoading = false;
    render();
  }
}

function handleVideoUpload(file) {
  if (!file) return;

  const validVideo = file.type.startsWith("video/") ||
    /\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name);

  if (!validVideo) {
    alert("Выбери видеофайл MP4, MOV или WebM.");
    return;
  }

  if (file.size === 0) {
    alert("Выбранный файл пустой или не был передан браузеру. Попробуй выбрать его через «Файлы».");
    return;
  }

  if (editorUrl) URL.revokeObjectURL(editorUrl);

  editorFile = file;
  editorUrl = URL.createObjectURL(file);
  editorDuration = 0;
  trimStart = 0;
  trimEnd = 0;
  videoZoom = 1;
  videoX = 50;
  videoY = 50;
  highlightResults = [];

  render();

  const video = document.querySelector("#editor-video");
  if (!video) return;

  video.preload = "metadata";
  video.addEventListener("loadedmetadata", () => {
    editorDuration = Number.isFinite(video.duration) ? video.duration : 0;
    trimStart = 0;
    trimEnd = editorDuration;
    render();
  }, { once: true });

  video.addEventListener("error", () => {
    const message = document.querySelector("#export-status");
    if (message) {
      message.textContent = "Браузер получил файл, но не смог открыть видео. Попробуй MP4 с кодеком H.264.";
    }
  }, { once: true });

  video.load();
}

function renderHighlightResults() {
 const root=document.querySelector('#analysis-results'); if(!root)return;
 root.innerHTML=highlightResults.map((item,index)=>'<article class="highlight-item"><div class="highlight-heading"><strong>Момент '+(index+1)+' · '+item.score+'/100</strong><span>'+formatDuration(item.start)+' – '+formatDuration(item.end)+'</span></div><p>'+escapeHTML(item.reasons.join(' · '))+'</p><button class="editor-action secondary" data-action="jump-to-highlight" data-time="'+item.start+'">▶ Перейти к моменту</button></article>').join('');
}
async function analyzeUploadedVideo() {
  if (!editorFile || isAnalyzingVideo) return;
  if (editorFile.size > 250 * 1024 * 1024) {
    alert("Для первой версии выбери файл размером до 250 МБ.");
    return;
  }

  isAnalyzingVideo = true;
  highlightResults = [];
  render();

  const setStatus = message => {
    const node = document.querySelector("#analysis-status");
    if (node) node.textContent = message;
  };

  const video = document.querySelector("#editor-video");
  if (!video) {
    isAnalyzingVideo = false;
    render();
    return;
  }

  const originalTime = video.currentTime || 0;
  const duration = Math.min(editorDuration || video.duration || 0, 3600);
  const events = [];
  let audioContext = null;

  try {
    if (!duration || !Number.isFinite(duration)) {
      throw new Error("Не удалось определить длительность видео.");
    }

    setStatus("Шаг 1/2: ищем необычные звуковые всплески...");

    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioContext = new AudioContextClass();
        const audioBuffer = await audioContext.decodeAudioData(
          (await editorFile.arrayBuffer()).slice(0)
        );
        const windows = [];
        const windowSeconds = 1;

        for (let time = 0; time < Math.min(audioBuffer.duration, duration); time += windowSeconds) {
          const from = Math.floor(time * audioBuffer.sampleRate);
          const to = Math.min(audioBuffer.length, from + audioBuffer.sampleRate);
          const stride = Math.max(1, Math.floor((to - from) / 5000));
          let squareSum = 0;
          let peak = 0;
          let count = 0;

          for (let channel = 0; channel < audioBuffer.numberOfChannels; channel++) {
            const samples = audioBuffer.getChannelData(channel);
            for (let index = from; index < to; index += stride) {
              const sample = Math.abs(samples[index] || 0);
              squareSum += sample * sample;
              peak = Math.max(peak, sample);
              count++;
            }
          }

          windows.push({
            time,
            rms: count ? Math.sqrt(squareSum / count) : 0,
            peak
          });
        }

        const sortedRms = windows.map(item => item.rms).sort((a, b) => a - b);
        const percentile = value => sortedRms[Math.min(
          sortedRms.length - 1,
          Math.floor(sortedRms.length * value)
        )] || 0;
        const globalFloor = Math.max(0.012, percentile(0.35) * 1.5);
        const globalHigh = Math.max(0.045, percentile(0.82));

        windows.forEach((item, index) => {
          const neighborhood = windows
            .slice(Math.max(0, index - 8), Math.min(windows.length, index + 9))
            .map(sample => sample.rms)
            .sort((a, b) => a - b);
          const localMedian = neighborhood[Math.floor(neighborhood.length * 0.5)] || 0;
          const localHigh = neighborhood[Math.floor(neighborhood.length * 0.85)] || 0;
          const threshold = Math.max(globalFloor, localMedian * 1.9, localHigh * 0.78);
          const previous = windows[index - 1]?.rms || 0;
          const next = windows[index + 1]?.rms || 0;
          const isLocalPeak = item.rms >= previous * 1.08 && item.rms >= next * 0.92;
          const relativeRise = item.rms / Math.max(localMedian, 0.012);

          if (
            item.rms >= threshold &&
            item.rms >= globalHigh * 0.62 &&
            relativeRise >= 1.45 &&
            isLocalPeak
          ) {
            const loudnessStrength = Math.min(1, item.rms / Math.max(globalHigh, 0.04));
            const peakStrength = Math.min(1, item.peak / Math.max(item.rms * 3, 0.12));
            events.push({
              time: item.time,
              type: "audio",
              strength: Math.min(1, loudnessStrength * 0.75 + peakStrength * 0.25)
            });
          }
        });
      }
    } catch (audioError) {
      console.warn("Анализ аудио недоступен:", audioError);
    }

    setStatus("Шаг 2/2: сравниваем соседние кадры...");

    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 54;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Браузер не поддерживает анализ кадров.");

    let previousPixels = null;
    const frameChanges = [];

    const seekTo = time => new Promise((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
      };
      const onSeeked = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error("Не удалось прочитать кадр видео.")); };
      video.addEventListener("seeked", onSeeked, { once: true });
      video.addEventListener("error", onError, { once: true });
      video.currentTime = Math.min(time, Math.max(0, duration - 0.05));
    });

    for (let time = 0.5; time < duration; time += 1.5) {
      await seekTo(time);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;

      if (previousPixels) {
        let difference = 0;
        for (let pixel = 0; pixel < pixels.length; pixel += 4) {
          difference += (
            Math.abs(pixels[pixel] - previousPixels[pixel]) +
            Math.abs(pixels[pixel + 1] - previousPixels[pixel + 1]) +
            Math.abs(pixels[pixel + 2] - previousPixels[pixel + 2])
          ) / 3;
        }
        frameChanges.push({
          time,
          change: difference / (canvas.width * canvas.height * 255)
        });
      }

      previousPixels = pixels;
      if (Math.round(time) % 15 === 0) {
        setStatus("Анализ кадров: " + Math.round(time / duration * 100) + "%");
      }
    }

    const sortedChanges = frameChanges.map(item => item.change).sort((a, b) => a - b);
    const visualFloor = sortedChanges[Math.floor(sortedChanges.length * 0.88)] || 0;
    const visualThreshold = Math.max(0.12, visualFloor);

    frameChanges.forEach((item, index) => {
      const nearby = frameChanges
        .slice(Math.max(0, index - 3), Math.min(frameChanges.length, index + 4))
        .map(sample => sample.change)
        .sort((a, b) => a - b);
      const localMedian = nearby[Math.floor(nearby.length * 0.5)] || 0;

      if (item.change >= visualThreshold && item.change >= localMedian * 1.35) {
        events.push({
          time: item.time,
          type: "visual",
          strength: Math.min(1, item.change / Math.max(visualThreshold, 0.01))
        });
      }
    });

    events.sort((a, b) => a.time - b.time);
    const groups = [];

    events.forEach(event => {
      let group = groups.find(item => Math.abs(item.time - event.time) <= 5);
      if (!group) {
        group = { time: event.time, audio: false, visual: false, strength: 0, signals: 0 };
        groups.push(group);
      }
      group.audio ||= event.type === "audio";
      group.visual ||= event.type === "visual";
      group.strength = Math.max(group.strength, event.strength);
      group.signals++;
      group.time = Math.min(group.time, event.time);
    });

    const candidates = groups.map(group => {
      const reasons = [];
      if (group.audio) reasons.push("🔊 необычный всплеск звука");
      if (group.visual) reasons.push("🎞 заметное изменение кадра");
      if (group.audio && group.visual) reasons.push("✨ совпали два независимых сигнала");

      return {
        start: Math.max(0, group.time - 8),
        end: Math.min(duration, group.time + 12),
        score: Math.min(
          99,
          Math.round(35 + (group.audio ? 24 : 0) + (group.visual ? 18 : 0) +
            Math.min(12, group.signals * 3) + group.strength * 10)
        ),
        reasons
      };
    }).sort((a, b) => b.score - a.score);

    // Убираем сильно пересекающиеся отрезки, чтобы список не показывал один эпизод несколько раз.
    const uniqueCandidates = [];
    candidates.forEach(candidate => {
      const overlaps = uniqueCandidates.some(existing =>
        candidate.start < existing.end - 5 && candidate.end > existing.start + 5
      );
      if (!overlaps) uniqueCandidates.push(candidate);
    });

    highlightResults = uniqueCandidates
      .slice(0, 12)
      .sort((a, b) => a.start - b.start);

    setStatus(
      highlightResults.length
        ? "Готово: найдено потенциальных моментов — " + highlightResults.length + "."
        : "Ярких всплесков не найдено. Попробуй другое видео или проверь наличие звука."
    );
  } catch (error) {
    console.error(error);
    setStatus("Не удалось завершить анализ: " + (error.message || "ошибка"));
  } finally {
    try {
      video.pause();
      video.currentTime = originalTime;
    } catch (_) {}
    if (audioContext) {
      try { await audioContext.close(); } catch (_) {}
    }
    isAnalyzingVideo = false;
    render();
    renderHighlightResults();
  }
}

function setExportStatus(message) {
  const status = document.querySelector("#export-status");
  if (status) status.textContent = message;
}

function setExportProgress(value) {
  const progress = document.querySelector("#export-progress");
  const bar = document.querySelector("#export-progress-bar");

  if (progress) progress.style.display = "block";
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, value))}%`;
}
 async function getFFmpeg() {
  if (ffmpeg) return ffmpeg;

  setExportStatus("Загружаем движок обработки видео...");

  const { FFmpeg } = await import(
    "https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm/index.js"
  );

  const { toBlobURL } = await import(
    "https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/esm/index.js"
  );

  const engine = new FFmpeg();

  engine.on("log", ({ message }) => {
    console.log("[FFmpeg]", message);

    ffmpegLogMessages.push(message);

    if (ffmpegLogMessages.length > 80) {
      ffmpegLogMessages.shift();
    }
  });

  engine.on("progress", ({ progress }) => {
    const percent = Math.round(progress * 100);
    setExportProgress(percent);
    setExportStatus(`Обрабатываем видео: ${percent}%`);
  });

  const baseURL =
  "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";
  const localWorkerURL =
    `${location.origin}/Clip-hunter/ffmpeg/worker.js`;

  try {
    await engine.load({
      classWorkerURL: localWorkerURL,
      coreURL: await toBlobURL(
        `${baseURL}/ffmpeg-core.js`,
        "text/javascript"
      ),
      wasmURL: await toBlobURL(
        `${baseURL}/ffmpeg-core.wasm`,
        "application/wasm"
      )
    });

    ffmpeg = engine;
    return engine;
  } catch (error) {
    ffmpeg = null;
    throw error;
  }
 }

async function exportVideo() {
  if (!editorFile || isExporting) return;

  const start = Math.max(0, Math.min(trimStart, editorDuration));
  const end = Math.max(start, Math.min(trimEnd, editorDuration));
  const duration = end - start;

  if (duration < 0.2) {
    alert("Выбери фрагмент длительностью хотя бы 0,2 секунды.");
    return;
  }

  isExporting = true;
  ffmpegLogMessages = [];

  render();
  setExportProgress(0);

  let inputName = "";
  let outputName = "clip-hunter-short.mp4";

  try {
    const engine = await getFFmpeg();

    const extension = (
      editorFile.name.match(/\.([a-z0-9]+)$/i)?.[1] || "mp4"
    )
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    inputName = `input.${extension}`;

    const safeName = editorFile.name
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9а-яА-Я_-]/g, "_")
      .slice(0, 40);

    outputName = `${safeName || "short"}-short.mp4`;

    setExportStatus("Читаем исходное видео...");

    const fileData = new Uint8Array(
      await editorFile.arrayBuffer()
    );

    await engine.writeFile(inputName, fileData);

    const scaleWidth = Math.round(1080 * videoZoom);
    const scaleHeight = Math.round(1920 * videoZoom);

    const filter =
      `scale=${scaleWidth}:${scaleHeight}:force_original_aspect_ratio=increase,` +
      `crop=1080:1920:(in_w-1080)*${videoX}/100:(in_h-1920)*${videoY}/100,` +
      "setsar=1,fps=30";

    setExportStatus("Начинаем обработку видео...");

    try {
      await engine.deleteFile(outputName);
    } catch (_) {}

    const exitCode = await engine.exec([
      "-y",
      "-ss", start.toFixed(2),
      "-i", inputName,
      "-t", duration.toFixed(2),
      "-map", "0:v:0",
      "-map", "0:a?",
      "-vf", filter,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-crf", "23",
      "-pix_fmt", "yuv420p",
      "-c:a", "aac",
      "-b:a", "128k",
      "-movflags", "+faststart",
      outputName
    ]);

    if (exitCode !== 0) {
      throw new Error(
        `FFmpeg завершил обработку с кодом ${exitCode}.\n` +
        ffmpegLogMessages.slice(-15).join("\n")
      );
    }

    setExportStatus("Подготавливаем файл для сохранения...");

    const outputData = await engine.readFile(outputName);

    if (!outputData || outputData.length === 0) {
      throw new Error(
        "FFmpeg создал пустой файл.\n" +
        ffmpegLogMessages.slice(-15).join("\n")
      );
    }

    const blob = new Blob([outputData], {
      type: "video/mp4"
    });

    const downloadUrl = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = downloadUrl;
    link.download = outputName;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => {
      URL.revokeObjectURL(downloadUrl);
    }, 60000);

    setExportProgress(100);
    setExportStatus(
      "Готово! MP4 подготовлен. Проверь папку «Загрузки» на телефоне."
    );

  } catch (error) {
    console.error("Ошибка экспорта:", error);

    let details = "";

    if (error instanceof Error) {
      details = `${error.name}: ${error.message}`;
    } else if (typeof error === "string") {
      details = error;
    } else {
      try {
        details = JSON.stringify(error);
      } catch (_) {
        details = String(error);
      }
    }

    if (!details || details === "{}") {
      details = "Неизвестная ошибка.\n" +
        ffmpegLogMessages.slice(-20).join("\n");
    }

    const logs = ffmpegLogMessages.slice(-20).join("\n");

    if (logs && !details.includes(logs)) {
      details += "\n\nСообщения FFmpeg:\n" + logs;
    }

    setExportStatus("Ошибка экспорта:\n" + details);
    alert("Ошибка экспорта:\n" + details);

  } finally {
    if (ffmpeg && inputName) {
      try {
        await ffmpeg.deleteFile(inputName);
      } catch (_) {}
    }

    if (ffmpeg && outputName) {
      try {
        await ffmpeg.deleteFile(outputName);
      } catch (_) {}
    }

    isExporting = false;

    const button = document.querySelector(
      '[data-action="export-video"]'
    );

    if (button) {
      button.disabled = false;
      button.textContent = "⬇ Сохранить MP4";
    }

    const removeButton = document.querySelector(
      '[data-action="remove-video"]'
    );

    if (removeButton) {
      removeButton.disabled = false;
    }
  }
}
if (app) {
  app.addEventListener("click", event => {
    const categoryButton = event.target.closest("[data-category]");

    if (categoryButton) {
      selectedCategory = categoryButton.dataset.category;
      render();
      return;
    }

    const actionButton = event.target.closest("[data-action]");
    if (!actionButton) return;

    const action = actionButton.dataset.action;

    if (action === "refresh" || action === "search") {
      loadClips();
    }

    if (action === "toggle-twitch-player") {
      const clipId = String(actionButton.dataset.clipId || "");
      if (twitchCaptureStream) stopTwitchVisualCapture("Плеер переключён; анализ остановлен.");
      activeTwitchClipId = activeTwitchClipId === clipId ? "" : clipId;
      render();
    }

    if (action === "start-twitch-analysis") startTwitchVisualCapture(actionButton.dataset.clipId || "");
    if (action === "analyze-twitch-now") analyzeTwitchCaptureWindow(true);
    if (action === "stop-twitch-analysis") stopTwitchVisualCapture();

    if (action === "toggle-visible-selection") {
      const visibleIds = getClips().map(clip => String(clip.id)).filter(Boolean);
      const allSelected = visibleIds.length > 0 && visibleIds.every(id => selectedClipIds.has(id));
      visibleIds.forEach(id => allSelected ? selectedClipIds.delete(id) : selectedClipIds.add(id));
      render();
    }

    if (action === "queue-selected") {
      const selectedClips = getAllRawClips().filter(clip => selectedClipIds.has(String(clip.id)));
      const ids = new Set(clipQueue.map(clip => String(clip.id)));
      selectedClips.forEach(clip => { const id = String(clip.id); if (!ids.has(id) && clip.url) { clipQueue.push(clip); ids.add(id); } });
      saveClipQueue();
      render();
    }

    if (action === "remove-queue-item") {
      const id = String(actionButton.dataset.clipId || "");
      clipQueue = clipQueue.filter(clip => String(clip.id) !== id);
      saveClipQueue();
      render();
    }

    if (action === "clear-queue") { clipQueue = []; saveClipQueue(); render(); }


    if (action === "toggle-editor") {
      editorOpen = !editorOpen;
      render();
    }

    if (action === "play-from-start") {
      const video = document.querySelector("#editor-video");

      if (video) {
        video.currentTime = trimStart;
        video.play();
      }
    }

    if (action === "reset-editor") {
      trimStart = 0;
      trimEnd = editorDuration;
      videoZoom = 1;
      videoX = 50;
      videoY = 50;
      render();
    }

    if (action === "export-video") {
      exportVideo();
    }
    if (action === "analyze-video") analyzeUploadedVideo();
    if (action === "jump-to-highlight") { const v=document.querySelector('#editor-video'); if(v){v.currentTime=Math.max(0,Number(actionButton.dataset.time)||0);v.play().catch(()=>{});} }

    if (action === "remove-video" && !isExporting) {
      if (editorUrl) URL.revokeObjectURL(editorUrl);

      editorUrl = "";
      editorFile = null;
      editorDuration = 0;
      trimStart = 0;
      trimEnd = 0;
      render();
    }
  });

  app.addEventListener("change", event => {
    if (event.target.matches(".clip-select")) {
      const id = String(event.target.dataset.clipId || "");
      if (id) event.target.checked ? selectedClipIds.add(id) : selectedClipIds.delete(id);
      render();
      return;
    }

    if (event.target.id === "video-upload" || event.target.id === "video-file-upload") {
      const file = event.target.files?.[0];
      handleVideoUpload(file);
      // Позволяет повторно выбрать тот же файл и не держит старый input selection.
      event.target.value = "";
    }

    if (event.target.id === "trim-start") {
      trimStart = Math.min(
        Number(event.target.value),
        Math.max(0, trimEnd - 0.1)
      );
      render();
    }

    if (event.target.id === "trim-end") {
      trimEnd = Math.max(
        Number(event.target.value),
        trimStart + 0.1
      );
      trimEnd = Math.min(trimEnd, editorDuration);
      render();
    }
  });

  app.addEventListener("input", event => {
    const value = Number(event.target.value);

    if (event.target.id === "video-zoom") {
      videoZoom = value;
      updateVideoAppearance();
    }

    if (event.target.id === "video-x") {
      videoX = value;
      updateVideoAppearance();
    }

    if (event.target.id === "video-y") {
      videoY = value;
      updateVideoAppearance();
    }

    if (event.target.id === "trim-start") {
      trimStart = Math.min(value, Math.max(0, trimEnd - 0.1));
      const label = document.querySelector("#start-value");
      if (label) label.textContent = `${trimStart.toFixed(1)} сек.`;
    }

    if (event.target.id === "trim-end") {
      trimEnd = Math.max(value, trimStart + 0.1);
      const label = document.querySelector("#end-value");
      if (label) label.textContent = `${trimEnd.toFixed(1)} сек.`;
    }
  });

  app.addEventListener("timeupdate", event => {
    if (event.target.id !== "editor-video") return;

    const video = event.target;

    if (trimEnd > trimStart && video.currentTime >= trimEnd) {
      video.pause();
      video.currentTime = trimStart;
    }
  });
}

render();
loadClips();
