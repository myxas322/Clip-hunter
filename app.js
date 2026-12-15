
const API_ENDPOINT =
  "https://clip-hunter-api.myxas322.workers.dev/api/clips?category=all";

const categories = {
  dota2: {
    title: "Dota 2",
    target: 25
  },
  justchatting: {
    title: "Общение",
    target: 15
  },
  cs2: {
    title: "CS2",
    target: 10
  }
};

let selectedCategory = "all";
let dailyData = null;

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
  const seconds = Math.floor(value || 0);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;

  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function getClips() {
  if (!dailyData) return [];

  if (selectedCategory === "all") {
    return dailyData.clips || [];
  }

  return dailyData.categories?.[selectedCategory] || [];
}

function render() {
  if (!app) return;

  if (!dailyData) {
    app.innerHTML = `
      <div class="loading">
        <h2>Clip Hunter</h2>
        <p>Загружаем клипы...</p>
      </div>
    `;
    return;
  }

  const clips = getClips();
  const counts = dailyData.counts || {};

  const tabs = `
    <div class="category-tabs">
      <button data-category="all"
        class="${selectedCategory === "all" ? "active" : ""}">
        Все (${dailyData.total_count || 0})
      </button>

      ${Object.entries(categories).map(([key, config]) => `
        <button data-category="${key}"
          class="${selectedCategory === key ? "active" : ""}">
          ${config.title} (${counts[key] || 0}/${config.target})
        </button>
      `).join("")}
    </div>
  `;

  const cards = clips.map(clip => `
    <article class="clip-card">
      <a href="${escapeHTML(clip.url)}"
         target="_blank"
         rel="noopener noreferrer"
         class="thumbnail-link">
        <img
          class="thumbnail"
          src="${escapeHTML(clip.thumbnail_url)}"
          alt="${escapeHTML(clip.title)}"
          loading="lazy"
        >
        <span class="duration">
          ${formatDuration(clip.duration)}
        </span>
      </a>

      <div class="clip-info">
        <h3>${escapeHTML(clip.title)}</h3>

        <p class="streamer">
          ${escapeHTML(clip.broadcaster_name)}
        </p>

        <div class="clip-meta">
          <span>👁 ${formatViews(clip.view_count)}</span>
          <span>${escapeHTML(clip.category || clip.game_name)}</span>
        </div>

        <a class="watch-button"
           href="${escapeHTML(clip.url)}"
           target="_blank"
           rel="noopener noreferrer">
          Смотреть на Twitch
        </a>
      </div>
    </article>
  `).join("");

  const updated = dailyData.updated_at
    ? new Date(dailyData.updated_at).toLocaleString("ru-RU")
    : "Неизвестно";

  app.innerHTML = `
    <header class="app-header">
      <div>
        <h1>🎯 Clip Hunter</h1>
        <p>Лучшие русскоязычные клипы Twitch</p>
      </div>

      <button id="refreshButton" class="refresh-button">
        ↻ Обновить
      </button>
    </header>

    <section class="daily-summary">
      <div class="summary-number">
        ${dailyData.total_count || 0}
        <small>/ 50 клипов</small>
      </div>

      <div class="summary-details">
        <strong>Ежедневная подборка</strong>
        <p>
          Dota 2: ${counts.dota2 || 0}/25 ·
          Общение: ${counts.justchatting || 0}/15 ·
          CS2: ${counts.cs2 || 0}/10
        </p>
        <small>Обновлено: ${updated}</small>
      </div>
    </section>

    ${tabs}

    <section class="clips-grid">
      ${cards || `
        <div class="empty-state">
          <h3>Пока нет клипов</h3>
          <p>В этой категории Twitch пока не нашёл русскоязычные клипы.</p>
        </div>
      `}
    </section>

    <footer class="app-footer">
      Clip Hunter · Только клипы с языком ru
    </footer>
  `;

  app.querySelectorAll("[data-category]").forEach(button => {
    button.addEventListener("click", () => {
      selectedCategory = button.dataset.category;
      render();
    });
  });

  document.querySelector("#refreshButton")
    ?.addEventListener("click", loadClips);
}

async function loadClips() {
  if (!app) return;

  const refreshButton = document.querySelector("#refreshButton");

  if (refreshButton) {
    refreshButton.disabled = true;
    refreshButton.textContent = "Загрузка...";
  } else {
    app.innerHTML = `
      <div class="loading">
        <h2>Clip Hunter</h2>
        <p>Получаем ежедневную подборку...</p>
      </div>
    `;
  }

  try {
    const response = await fetch(API_ENDPOINT, {
      method: "GET",
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error("Ошибка сервера: " + response.status);
    }

    const data = await response.json();

    if (data.status !== "ok") {
      throw new Error(data.message || "Не удалось получить клипы");
    }

    dailyData = data;
    render();

  } catch (error) {
    app.innerHTML = `
      <div class="error-state">
        <h2>Не удалось загрузить клипы</h2>
        <p>${escapeHTML(error.message)}</p>
        <button id="retryButton">Попробовать снова</button>
      </div>
    `;

    document.querySelector("#retryButton")
      ?.addEventListener("click", loadClips);
  }
}

loadClips();
