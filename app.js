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
const saved = localStorage.getItem("cliphunter_endpoint") || "";
endpointInput.value = saved;
document.querySelector("#endpointStatus").textContent = saved ? "Адрес сохранён на этом устройстве." : "Адрес пока не задан.";

function render(items, demo=false) {
 results.innerHTML = "";
 items.forEach(item => {
  const card = document.createElement("section");
  card.className = "panel";
  const game = item.game_name || item.game || "Twitch";
  const title = item.title || "Клип Twitch";
  const creator = item.broadcaster_name || item.creator || "Автор клипа";
  const score = item.score || "—";
  const duration = item.duration ? `${Math.round(item.duration)} сек.` : (item.time || "");
  card.innerHTML = `<div class="clip"><div class="thumb">▶</div><div style="min-width:0;flex:1"><div class="cliptitle"></div><div class="muted"></div><div class="muted"></div></div><div class="score"></div></div>`;
  card.querySelector(".cliptitle").textContent = `${game} · ${title}`;
  card.querySelectorAll(".muted")[0].textContent = creator;
  card.querySelectorAll(".muted")[1].textContent = duration + (demo ? " · демонстрация" : "");
  card.querySelector(".score").textContent = typeof score === "number" ? `${score}/100` : score;
  if (item.url || item.embed_url) {
    const link = document.createElement("a");
    link.href = item.url || item.embed_url; link.target="_blank"; link.rel="noopener";
    link.textContent = "Открыть клип Twitch"; link.className="smallbtn"; link.style.display="inline-block"; link.style.marginTop="12px";
    card.appendChild(link);
  }
  results.appendChild(card);
 });
 countEl.textContent = demo ? "Примеры" : `${items.length} клипов`;
}

document.querySelector("#categories").addEventListener("click", e => {
 const btn = e.target.closest("button[data-cat]"); if (!btn) return;
 selected = btn.dataset.cat;
 document.querySelectorAll(".chip").forEach(x => x.classList.toggle("active", x === btn));
 render(demos.filter(x => selected === "all" || x.cat === selected), true);
});
document.querySelector("#searchBtn").addEventListener("click", async () => {
 const endpoint = localStorage.getItem("cliphunter_endpoint");
 if (!endpoint) {
  statusEl.textContent = "Демо-режим: сначала нужно развернуть бесплатный Twitch API-посредник и сохранить его адрес ниже.";
  render(demos.filter(x => selected === "all" || x.cat === selected), true);
  return;
 }
 statusEl.textContent = "Запрашиваем клипы…";
 try {
  const url = new URL(endpoint);
  url.searchParams.set("category", selected);
  url.searchParams.set("language", "ru");
  const response = await fetch(url.toString());
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const clips = Array.isArray(data) ? data : (data.clips || []);
  render(clips, false);
  statusEl.textContent = clips.length ? "Результаты получены от сервера." : "Подходящих клипов пока нет.";
 } catch(err) {
  statusEl.textContent = "Не удалось связаться с API-сервером. Проверь адрес и настройки сервера.";
 }
});
document.querySelector("#saveEndpoint").addEventListener("click", () => {
 const value = endpointInput.value.trim();
 if (value && !value.startsWith("https://")) {
  document.querySelector("#endpointStatus").textContent = "Нужен HTTPS-адрес.";
  return;
 }
 localStorage.setItem("cliphunter_endpoint", value);
 document.querySelector("#endpointStatus").textContent = value ? "Адрес сохранён." : "Адрес удалён.";
});
render(demos, true);
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(()=>{}));
