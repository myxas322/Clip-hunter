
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

let editorOpen = false;
let editorUrl = "";
let editorFile = null;
let editorDuration = 0;
let trimStart = 0;
let trimEnd = 0;
let videoZoom = 1;
let videoX = 50;
let videoY = 50;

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
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function getViralScore(clip, maxViews) {
  const views = Math.max(0, Number(clip.view_count) || 0);
  const duration = Math.max(0, Number(clip.duration) || 0);

  const popularity = maxViews > 0
    ? 50 * Math.log1p(views) / Math.log1p(maxViews)
    : 0;

  let freshness = 0;
  const created = new Date(clip.created_at);

  if (!Number.isNaN(created.getTime())) {
    const ageDays = Math.max(
      0,
      (Date.now() - created.getTime()) / 86400000
    );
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

  return Math.round(
    Math.min(100, popularity + freshness + durationScore)
  );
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
    ...getAllRawClips().map(clip =>
      Number(clip.view_count) || 0
    )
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
    .map(clip => ({
      ...clip,
      viralScore: getViralScore(clip, maxViews)
    }))
    .sort((a, b) => b.viralScore - a.viralScore);
}

function formatUpdated() {
  if (!dailyData?.updated_at) {
    return "Время обновления не указано";
  }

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
          Загрузи видео MP4 с телефона, чтобы подготовить
          вертикальный ролик для YouTube Shorts.
        </p>

        <label class="upload-button">
          <span>＋ Выбрать видео</span>
          <input
            id="video-upload"
            type="file"
            accept="video/mp4,video/webm,video/quicktime,video/*"
          >
        </label>

        <div class="editor-hint">
          Поддерживаются видеофайлы, которые может открыть
          браузер телефона. Для монтажа используй видео,
          на повторную публикацию которого у тебя есть права.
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
          <input
            id="video-zoom"
            type="range"
            min="1"
            max="3"
            step="0.1"
            value="${videoZoom}"
          >

          <label class="control-label">
            Положение по горизонтали:
            <strong id="x-value">${videoX}%</strong>
          </label>
          <input
            id="video-x"
            type="range"
            min="0"
            max="100"
            value="${videoX}"
          >

          <label class="control-label">
            Положение по вертикали:
            <strong id="y-value">${videoY}%</strong>
          </label>
          <input
            id="video-y"
            type="range"
            min="0"
            max="100"
            value="${videoY}"
          >

          <div class="editor-actions">
            <button class="editor-action" data-action="play-from-start">
              ▶ С начала фрагмента
            </button>

            <button class="editor-action" data-action="reset-editor">
              ↺ Сбросить настройки
            </button>

            <button class="editor-action secondary" data-action="remove-video">
              Удалить видео
            </button>
          </div>

          <div class="editor-hint">
            Сейчас доступен предпросмотр и настройка фрагмента.
            Экспорт готового MP4 подключим следующим этапом.
          </div>
        </div>
      </div>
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

function render() {
  if (!app) return;

  const counts = dailyData?.counts || {};
  const targets = dailyData?.targets || {};
  const clips = getClips();
  const total = dailyData?.total_count ?? clips.length;

  const tabs = `
    <div class="section-title">КАТЕГОРИИ КЛИПОВ</div>
    <nav class="tabs">
      <button class="tab ${selectedCategory === "all" ? "active" : ""}"
        data-category="all">
        Все (${total})
      </button>

      ${Object.entries(categories).map(([key, config]) => `
        <button class="tab ${selectedCategory === key ? "active" : ""}"
          data-category="${key}">
          ${config.title} (${counts[key] || 0}/${targets[key] ?? config.target})
        </button>
      `).join("")}
    </nav>
  `;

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
        <a class="thumbnail-link"
           href="${escapeHTML(clipUrl)}"
           target="_blank"
           rel="noopener noreferrer">
          ${thumbnail
            ? `<img class="thumbnail"
                    src="${escapeHTML(thumbnail)}"
                    alt="${escapeHTML(clip.title)}"
                    loading="lazy">`
            : `<div class="message">Превью недоступно</div>`
          }
          <span class="duration">${formatDuration(clip.duration)}</span>
        </a>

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
            🔥 ${score}/100 — рейтинг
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

          ${clipUrl !== "#"
            ? `<a class="watch-button"
                 href="${escapeHTML(clipUrl)}"
                 target="_blank"
                 rel="noopener noreferrer">
                 Смотреть на Twitch
               </a>`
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

      <button class="refresh" data-action="refresh"
        ${isLoading ? "disabled" : ""}>
        ${isLoading ? "Загрузка..." : "↻ Обновить"}
      </button>
    </header>

    <section class="hero">
      <h1>Находи интересные моменты.</h1>
      <p>
        Подборка Twitch-клипов из Dota 2, CS2 и общения.
        Выбирай категорию и открывай клипы на Twitch.
      </p>

      <button class="primary" data-action="search"
        ${isLoading ? "disabled" : ""}>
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
        <button class="refresh" data-action="refresh">
          Попробовать снова
        </button>
      </div>
    ` : ""}

    ${renderEditor()}

    ${dailyData ? `
      ${tabs}

      <div style="
        margin:12px 0 18px;
        color:#9ca3af;
        font-size:13px;">
        🔥 Клипы отсортированы по предварительному рейтингу.
      </div>

      <section class="clips-grid">
        ${clips.length
          ? cards
          : `<div class="message">В этой категории пока нет клипов.</div>`
        }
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
      Рейтинг предварительный и основан на статистике клипа.
      Он не анализирует эмоции и содержание видео.
      Язык указан Twitch и не гарантирует язык речи в самом клипе.
      Права на повторную публикацию клипов необходимо проверять отдельно.
    </footer>
  `;

  updateVideoAppearance();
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

  if (!file.type.startsWith("video/")) {
    alert("Выбери видеофайл.");
    return;
  }

  if (editorUrl) {
    URL.revokeObjectURL(editorUrl);
  }

  editorFile = file;
  editorUrl = URL.createObjectURL(file);
  editorDuration = 0;
  trimStart = 0;
  trimEnd = 0;
  videoZoom = 1;
  videoX = 50;
  videoY = 50;

  render();

  const video = document.querySelector("#editor-video");

  if (video) {
    video.addEventListener("loadedmetadata", () => {
      editorDuration = Number.isFinite(video.duration)
        ? video.duration
        : 0;

      trimStart = 0;
      trimEnd = editorDuration;
      render();
    }, { once: true });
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

    if (action === "remove-video") {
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
    if (event.target.id === "video-upload") {
      handleVideoUpload(event.target.files?.[0]);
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
      document.querySelector("#zoom-value").textContent =
        `${videoZoom.toFixed(1)}×`;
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
