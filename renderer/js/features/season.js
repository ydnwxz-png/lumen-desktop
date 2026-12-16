// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Праздничное оформление: какой сейчас сезон — решает сервер (как на сайте, переключается в боте).
// Рисует vendor/season-fx.js. Выключается в «Настройки → Внешний вид → Праздничное оформление» и вместе с анимациями.
import { S, bus } from '../core/state.js';

let season = '';
const on = () => S.settings.season !== false && S.settings.animations !== false;

function apply() {
  const fx = window.LumenSeasonFX;
  if (!fx) return;
  if (!on() || !season) return fx.stop();
  fx.start(season, { logo: '.rail-logo', z: 30, max: 70 });
}

async function load() {
  try {
    season = window.api?.app?.season ? await window.api.app.season() : 'winter';   // демо без программы — покажем зиму
  } catch {
    season = '';
  }
  apply();
}

export function initSeason() {
  load();
  setInterval(load, 30 * 60e3);
  bus.on('settings', apply);
}
