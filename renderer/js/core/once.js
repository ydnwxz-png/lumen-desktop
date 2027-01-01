// © 2026 Lumen. Все права защищены. Копирование, изменение и распространение этого кода запрещены без разрешения автора (см. LICENSE).
// Защита от двойной отправки: нажал второй раз, пока сообщение ещё уходит (или только что ушло), — второе не шлём.
const going = new Map(); // «чат\nтекст» → когда закончили отправлять (Infinity — ещё отправляется)
const AFTER = 3000;

/** Отправить один раз. → true, если ушло; false, если точно такое же сообщение в этот чат уже отправляется. */
export async function sendOnce(chat, text, fn) {
  const key = chat + '\n' + String(text).trim();
  if (isSending(chat, text)) return false;
  going.set(key, Infinity);
  try {
    await fn();
    going.set(key, Date.now());
    setTimeout(() => going.get(key) !== Infinity && going.delete(key), AFTER + 50);
    return true;
  } catch (e) {
    going.delete(key); // не ушло — повторить можно сразу
    throw e;
  }
}
export function isSending(chat, text) {
  const t = going.get(chat + '\n' + String(text).trim());
  return t !== undefined && Date.now() - t < AFTER;
}
