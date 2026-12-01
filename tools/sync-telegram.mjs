// Забирает последние посты из публичного Telegram-канала (t.me/s/<канал>)
// и сохраняет их в content/news.json, а картинки — в assets/tg/.
// Запуск: node tools/sync-telegram.mjs
// На хостинге запускается автоматически по расписанию (см. .github/workflows/sync.yml).

import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHANNEL = 'RodnikChurch';
const MAX_POSTS = 40;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMG_DIR = join(ROOT, 'assets', 'tg');

const decode = (s) => s
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

const htmlToText = (html) => decode(
  html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
).replace(/\n{3,}/g, '\n\n').trim();

function parsePage(html) {
  const posts = [];
  const chunks = html.split('class="tgme_widget_message_wrap').slice(1);
  for (const chunk of chunks) {
    const id = chunk.match(/data-post="[^"/]+\/(\d+)"/)?.[1];
    if (!id) continue;
    const textHtml = chunk.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] || '';
    const image = chunk.match(/(?:tgme_widget_message_photo_wrap|tgme_widget_message_video_thumb)[^>]*background-image:url\('([^']+)'\)/)?.[1] || '';
    const date = chunk.match(/<time datetime="([^"]+)"/)?.[1] || '';
    const hasVideo = chunk.includes('tgme_widget_message_video_player');
    posts.push({ id: +id, date, text: htmlToText(textHtml), image, hasVideo });
  }
  return posts;
}

async function fetchPosts() {
  const all = new Map();
  let before = '';
  for (let page = 0; page < 6 && all.size < MAX_POSTS * 2; page++) {
    const res = await fetch(`https://t.me/s/${CHANNEL}${before ? `?before=${before}` : ''}`);
    if (!res.ok) throw new Error(`Telegram ответил ${res.status}`);
    const posts = parsePage(await res.text());
    if (!posts.length) break;
    posts.forEach((p) => all.set(p.id, p));
    before = Math.min(...posts.map((p) => p.id));
  }
  return [...all.values()].sort((a, b) => b.id - a.id);
}

const PREACHER_RE = /[([]\s*((?:пастор|проповедник)[^)\]]*)[)\]]/i;
const BIBLE_REF_RE = /^(?:к\s|от\s)?(?:[1-3]\s?)?[А-ЯЁ][а-яё]+\.?\s\d+:\d[\d:,\-–\s]*/i;
const DATE_LINE_RE = /^(проповедь.*|\d{1,2}\.\d{1,2}\.\d{2,4})$/i;
const GREETING_RE = /^(доброе утро|дорог|благословений|друзья)/i;

const clean = (s) => s.replace(/^[^\p{L}\d«"(]+|[^\p{L}\d»".!?)]+$/gu, '').trim();
const short = (s) => (s.length > 90 ? s.slice(0, s.lastIndexOf(' ', 87)).replace(/[\s,;:—-]+$/, '') + '…' : s);

// Проповеди в канале оформлены по-разному: дата, тема, «(пастор …)» и место
// из Писания идут в разном порядке. Разбираем первые строки по признакам.
function parseSermon(lines) {
  const head = lines.slice(0, 5);
  let preacher = '';
  let ref = '';
  let title = '';
  let bodyFrom = 0;
  head.forEach((line, i) => {
    const pm = line.match(PREACHER_RE);
    if (pm) {
      preacher = pm[1].trim();
      const rest = clean(line.replace(PREACHER_RE, ''));
      if (rest && !title && !DATE_LINE_RE.test(rest)) title = rest;
      bodyFrom = i + 1;
    } else if (DATE_LINE_RE.test(line) && i === 0) {
      bodyFrom = 1;
    } else if (!ref && BIBLE_REF_RE.test(line)) {
      ref = line.match(BIBLE_REF_RE)[0].replace(/[:\s]+$/, '');
      if (!title) bodyFrom = Math.max(bodyFrom, i);
    } else if (!title && line && !ref) {
      title = clean(line.replace(/^тема:\s*/i, '').replace(/[«»"]/g, ''));
      bodyFrom = i + 1;
    }
  });
  return { title, preacher, ref, body: lines.slice(bodyFrom).join('\n').trim() };
}

function toNewsItem(p) {
  const lines = p.text.split('\n').map((l) => l.trim());
  const head = lines.slice(0, 3).join('\n');
  const isSermon = /^проповедь/i.test(lines[0]) || (PREACHER_RE.test(head) && /тема:|\d:\d/i.test(lines.slice(0, 4).join(' ')));

  let title, body, preacher = '', ref = '';
  if (isSermon) {
    ({ title, preacher, ref, body } = parseSermon(lines));
  } else {
    // Заголовок — первая содержательная строка; приветствие вроде «Дорогая церковь!» пропускаем.
    const meaningful = lines.filter((l) => clean(l));
    let first = clean(meaningful[0] || '');
    if (GREETING_RE.test(first) && first.length < 45 && meaningful[1]) first = clean(meaningful[1]);
    title = short(first.split(/(?<=[.!?])\s/)[0]);
    body = p.text;
  }
  preacher = preacher.replace(/^./, (c) => c.toUpperCase());

  return {
    id: p.id,
    date: p.date,
    kind: isSermon ? 'sermon' : 'news',
    title: title || 'Проповедь',
    preacher,
    ref,
    text: body,
    image: p.image ? `assets/tg/${p.id}.jpg` : '',
    video: p.hasVideo,
    link: `https://t.me/${CHANNEL}/${p.id}`,
    _remoteImage: p.image,
  };
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function download(url, path) {
  if (await exists(path)) return;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Картинка не скачалась: ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
}

const posts = await fetchPosts();
// Посты без текста (альбомы, голые видео) и посты из одной ссылки пропускаем.
const items = posts
  .filter((p) => p.text.length >= 20 && !/^https?:\/\/\S+$/.test(p.text))
  .slice(0, MAX_POSTS)
  .map(toNewsItem);

await mkdir(IMG_DIR, { recursive: true });
for (const item of items) {
  if (item._remoteImage) await download(item._remoteImage, join(ROOT, item.image));
  delete item._remoteImage;
}

const out = join(ROOT, 'content', 'news.json');
await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(items, null, 2) + '\n');
console.log(`Сохранено постов: ${items.length} → content/news.json`);

// Копия всех данных в виде скрипта — чтобы сайт открывался и двойным щелчком по index.html,
// когда браузер не даёт читать .json с диска.
const readJSON = async (name) => JSON.parse(await readFile(join(ROOT, 'content', name), 'utf8'));
const bundle = { site: await readJSON('site.json'), kids: await readJSON('kids.json'), news: items };
await writeFile(join(ROOT, 'content', 'data.js'), `window.SITE_CONTENT = ${JSON.stringify(bundle)};\n`);
