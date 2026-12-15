
const API_ENDPOINT = "https://clip-hunter-api.myxas322.workers.dev/api/clips";

const demos = [
  {cat:"cs2",game:"CS2",title:"Пример: напряжённый клатч",creator:"Демо-карточка · не реальный клип",score:96,time:"00:34"},
  {cat:"dota",game:"Dota 2",title:"Пример: командная драка",creator:"Демо-карточка · не реальный клип",score:93,time:"00:48"},
  {cat:"irl",game:"IRL",title:"Пример: неожиданная встреча",creator:"Демо-карточка · не реальный клип",score:90,time:"00:29"},
  {cat:"justchat",game:"Just Chatting",title:"Пример: забавная история",creator:"Демо-карточка · не реальный клип",score:88,time:"00:41"},
  {cat:"reaction",game:"Реакции",title:"Пример: яркая реакция стримера",creator:"Демо-карточка · не реальный клип",score:86,time:"00:22"},
  {cat:"fun",game:"Юмор",title:"Пример: смешной момент",creator:"Демо-карточка · не реальный клип",score:84,time:"00:18"}
];

let selected = "all";

const results = document.querySelector("#results");
const statusEl = document.querySelector("#status");
const countEl = document.querySelector("#count");
const endpointInput = document.querySelector("#endpoint");

const saved = localStorage.getItem("cliphunter_endpoint") || API_ENDPOINT;
endpointInput.value = saved;

document.querySelector("#endpointStatus").textContent =
  "Сервер Clip Hunter подключён.";

function render(items, demo = false) {
  results.innerHTML = "";

  items.forEach(item => {
    const card = document.createElement("section");
    card.className = "panel";

    const game = item.game_name || item.game || "Twitch";
    const title = item.title || "Клип Twitch";
    const creator = item.broadcaster_name || item.creator || "Автор клипа";
    const duration = item.duration
      ? `${Math.round(item.duration)} сек.`
      : (item.time || "");

    card.innerHTML = `
      <div class="clip">
        <div class="thumb">▶</div>
        <div style="min-width:0;flex:1">
          <div class="cliptitle"></div>
          <div class="muted"></div>
          <div class="muted"></div>
        </div>
        <div class="score"></div>
      </div>
    `;

    card.querySelector(".cliptitle").textContent = `${game} · ${title}`;
    card.querySelectorAll(".muted")[0].textContent = creator;
    card.querySelectorAll(".muted")[1].textContent =
      duration + (demo ? " · демонстрация" : "");

    card.querySelector(".score").textContent =
      item.score ? `${item.score}/100` : "";

    if (item.url) {
      const link = document.createElement("a");
      link.href = item.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Открыть клип Twitch";
      link.className = "smallbtn";
      link.style.display = "inline-block";
      link.style.marginTop = "12px";
      card.appendChild(link);
    }

    if (item.thumbnail_url) {
      const image = document.createElement("img");
      image.src = item.thumbnail_url;
      image.alt = "Превью клипа";
      image.loading = "lazy";
      image.style.width = "100%";
      image.style.borderRadius = "12px";
      image.style.marginTop = "12px";
      card.appendChild(image);
    }

    results.appendChild(card);
  });

  countEl.textContent = demo ? "Примеры" : `${items.length} клипов`;
}

const categoryMap = {
  cs2: ["cs2"],
  dota: ["dota2"],
  irl: ["irl"],
  justchat: ["justchatting"],
  reaction: ["reactions"],
  fun: ["humor"]
};

async function fetchCategory(category) {
  const url = new URL(endpointInput.value.trim() || API_ENDPOINT);
  url.searchParams.set("category", category);

  const response = await fetch(url.toString());

  if (!response.ok) {
    throw new Error(`Ошибка сервера: HTTP ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(data.error);
  }

  return data.clips || [];
}

async function getClips() {
  if (selected === "all") {
    const categories = [
      "dota2",
      "cs2",
      "irl",
      "justchatting",
      "reactions",
      "humor"
    ];

    const groups = await Promise.all(
      categories.map(category => fetchCategory(category))
    );

    const unique = new Map();

    groups.flat().forEach(clip => {
      if (clip.id) unique.set(clip.id, clip);
    });

    return [...unique.values()].sort(
      (a, b) => (b.view_count || 0) - (a.view_count || 0)
    );
  }

  const categories = categoryMap[selected] || ["dota2"];
  const groups = await Promise.all(
    categories.map(category => fetchCategory(category))
  );

  return groups.flat();
}

document.querySelector("#categories").addEventListener("click", event => {
  const btn = event.target.closest("button[data-cat]");
  if (!btn) return;

  selected = btn.dataset.cat;

  document.querySelectorAll(".chip").forEach(button => {
    button.classList.toggle("active", button === btn);
  });

  render(
    demos.filter(item => selected === "all" || item.cat === selected),
    true
  );

  statusEl.textContent = "Категория выбрана. Нажми «Начать поиск».";
});

document.querySelector("#searchBtn").addEventListener("click", async () => {
  statusEl.textContent = "Ищем настоящие клипы Twitch…";
  countEl.textContent = "Загрузка…";

  try {
    const clips = await getClips();

    render(clips, false);

    statusEl.textContent = clips.length
      ? "Получены реальные результаты Twitch."
      : "Подходящих клипов пока нет. Попробуй другую категорию.";

  } catch (error) {
    console.error(error);
    statusEl.textContent =
      "Ошибка подключения: " + error.message;

    countEl.textContent = "Ошибка";
    results.innerHTML = "";
  }
});

document.querySelector("#saveEndpoint").addEventListener("click", () => {
  const value = endpointInput.value.trim();

  if (!value.startsWith("https://")) {
    document.querySelector("#endpointStatus").textContent =
      "Нужен HTTPS-адрес.";
    return;
  }

  try {
    new URL(value);
  } catch {
    document.querySelector("#endpointStatus").textContent =
      "Проверь правильность адреса.";
    return;
  }

  localStorage.setItem("cliphunter_endpoint", value);

  document.querySelector("#endpointStatus").textContent =
    "Адрес сервера сохранён.";
});

render(demos, true);

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(console.error);
  });
}
