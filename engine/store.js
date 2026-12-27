// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// JSON-файл с настройками/состоянием: значения по умолчанию, отложенная атомарная запись.
import fs from 'node:fs';
import path from 'node:path';

export function merge(def, v) {
  if (Array.isArray(def)) return Array.isArray(v) ? v : def;
  if (!def || typeof def !== 'object') return v === undefined ? def : v;
  const out = { ...def };
  if (v && typeof v === 'object') for (const k of Object.keys(v)) out[k] = k in def ? merge(def[k], v[k]) : v[k];
  return out;
}

export class Store {
  constructor(file, defaults = {}) {
    this.file = file;
    let raw = {};
    for (const f of [file, file + '.bak']) {      // основной файл битый (выключили свет) — берём копию
      try {
        const v = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (v && typeof v === 'object') {
          raw = v;
          break;
        }
      } catch {}
    }
    this.data = merge(structuredClone(defaults), raw);
    this.timer = null;
  }
  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      try {
        this.flush();
      } catch {
        // файл на миг занят (антивирус, бэкап) — не роняем программу, пробуем ещё раз
        this.timer = null;
        setTimeout(() => this.save(), 1000);
      }
    }, 300);
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeSync(fd, JSON.stringify(this.data, null, 2));
      fs.fsyncSync(fd);                            // данные точно на диске, а не в кэше
    } finally {
      fs.closeSync(fd);
    }
    try {
      fs.copyFileSync(this.file, this.file + '.bak');
    } catch {}
    fs.renameSync(tmp, this.file);
  }
}
