// Церковь «Родник» — данные берутся из папки content/
document.documentElement.classList.add('js');

const KZ_OFFSET = 5 * 3600e3; // Караганда, UTC+5
const DAYS = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
const PAGE = 6;
const DROP_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2s-7 7.6-7 12.5a7 7 0 0 0 14 0C19 9.6 12 2 12 2Zm-1 6h2v3h3v2h-3v5h-2v-5H8v-2h3V8Z"/></svg>';

const $ = (sel) => document.querySelector(sel);
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loadJSON = (path) => fetch(path, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);

// Время в Караганде — через «сдвинутую» дату и UTC-геттеры, чтобы не зависеть от часового пояса посетителя
const kzDate = (ms) => new Date(ms + KZ_OFFSET);
const fmtDate = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) =>
  iso ? kzDate(Date.parse(iso)).toLocaleDateString('ru-RU', { ...opts, timeZone: 'UTC' }) : '';

// ---------- Расписание и ближайшее служение ----------
function upcomingSlots(site, now = Date.now()) {
  const slots = [];
  const today = kzDate(now);
  for (let i = 0; i < 8; i++) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
    for (const s of site.regular) {
      if (Number(s.day) !== d.getUTCDay()) continue;
      const [h, m] = s.time.split(':').map(Number);
      const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m) - KZ_OFFSET;
      slots.push({ ...s, start, end: start + (s.duration || 90) * 60e3 });
    }
  }
  for (const e of site.events || []) {
    const start = Date.parse(`${String(e.date).slice(0, 10)}T${e.time || '10:00'}:00+05:00`);
    slots.push({ ...e, start, end: start + (e.duration || 120) * 60e3 });
  }
  return slots.filter((s) => s.end > now).sort((a, b) => a.start - b.start);
}

function whenLabel(start, now = Date.now()) {
  const dayDiff = Math.round((Date.UTC(...ymd(start)) - Date.UTC(...ymd(now))) / 864e5);
  const time = kzDate(start).toISOString().slice(11, 16);
  if (dayDiff === 0) return `Сегодня · ${time}`;
  if (dayDiff === 1) return `Завтра · ${time}`;
  const d = kzDate(start);
  return `${DAYS[d.getUTCDay()]}, ${fmtDate(new Date(start).toISOString(), { day: 'numeric', month: 'long' })} · ${time}`;
}
function ymd(ms) { const d = kzDate(ms); return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()]; }

function renderNext(site) {
  const tick = () => {
    const now = Date.now();
    const next = upcomingSlots(site, now)[0];
    if (!next) return;
    $('#nextWhen').textContent = whenLabel(next.start, now);
    $('#nextTitle').textContent = next.title;
    const cd = $('#countdown');
    if (next.start <= now) {
      cd.classList.add('is-live');
      cd.textContent = 'Служение идёт прямо сейчас — приходите!';
      return;
    }
    const left = Math.max(0, next.start - now);
    cd.querySelector('[data-cd="d"]').textContent = Math.floor(left / 864e5);
    cd.querySelector('[data-cd="h"]').textContent = Math.floor((left % 864e5) / 36e5);
    cd.querySelector('[data-cd="m"]').textContent = Math.floor((left % 36e5) / 6e4);
  };
  tick();
  setInterval(tick, 15e3);
}

function renderSchedule(site) {
  const slots = site.regular.map((s) => `
    <article class="card slot reveal">
      <span class="slot__day">${DAYS[s.day]}</span>
      <p class="slot__time grad">${esc(s.time)}</p>
      <h3>${esc(s.title)}</h3>
      ${s.note ? `<p>${esc(s.note)}</p>` : ''}
    </article>`).join('');
  const place = `
    <article class="card slot slot--place reveal">
      <span class="slot__day">Где мы</span>
      <h3>${esc(site.address)}</h3>
      <p>Приходите заранее — вас встретят и помогут найти место.</p>
      <a class="btn btn--light" href="${esc(site.links.map)}" target="_blank" rel="noopener">Построить маршрут</a>
    </article>`;
  $('#scheduleRegular').innerHTML = slots + place;

  const now = Date.now();
  const events = (site.events || [])
    .map((e) => ({ ...e, start: Date.parse(`${String(e.date).slice(0, 10)}T${e.time || '10:00'}:00+05:00`) }))
    .filter((e) => e.start > now - 864e5)
    .sort((a, b) => a.start - b.start);
  if (!events.length) return;
  $('#eventsBlock').hidden = false;
  $('#scheduleEvents').innerHTML = events.map((e) => {
    const d = kzDate(e.start);
    const month = d.toLocaleDateString('ru-RU', { month: 'short', timeZone: 'UTC' }).replace('.', '');
    return `
      <article class="card event reveal">
        <div class="event__date">${d.getUTCDate()}<small>${month}</small></div>
        <div><h3>${esc(e.title)}</h3><p>${esc(e.time || '')}${e.note ? ` · ${esc(e.note)}` : ''}</p></div>
      </article>`;
  }).join('');
}

// ---------- Новости и проповеди ----------
const posts = new Map();

function excerpt(item) {
  let t = item.text.replace(/\s+/g, ' ').trim();
  const at = t.toLowerCase().indexOf(item.title.replace(/…$/, '').toLowerCase());
  if (at !== -1 && at < 60) t = t.slice(at + item.title.replace(/…$/, '').length);
  return t.replace(/^[\s.!,…]+/, '');
}

function postCard(item) {
  posts.set(String(item.id), item);
  const img = item.image
    ? `<img src="${esc(item.image)}" alt="" loading="lazy">`
    : DROP_ICON;
  return `
    <button class="card post reveal" data-post="${item.id}">
      <div class="post__img ${item.image ? '' : 'post__img--empty'}">
        ${img}
        ${item.video ? '<span class="post__badge">▶ Видео</span>' : ''}
      </div>
      <div class="post__body">
        <span class="post__date">${fmtDate(item.date)}</span>
        <h3>${esc(item.title)}</h3>
        ${excerpt(item) ? `<p class="post__excerpt">${esc(excerpt(item))}</p>` : ''}
      </div>
    </button>`;
}

function sermonRow(item) {
  posts.set(String(item.id), item);
  const meta = [item.preacher && `<b>${esc(item.preacher)}</b>`, item.ref && esc(item.ref)].filter(Boolean).join(' · ');
  return `
    <li><button class="sermon reveal" data-post="${item.id}">
      <span class="sermon__date">${fmtDate(item.date, { day: 'numeric', month: 'short', year: 'numeric' })}</span>
      <span>
        <span class="sermon__title">${esc(item.title)}</span>
        ${meta ? `<span class="sermon__meta" style="display:block">${meta}</span>` : ''}
      </span>
      <span class="sermon__arrow" aria-hidden="true">→</span>
    </button></li>`;
}

// Список с кнопкой «Показать ещё»
function paged(list, items, render, moreBtn) {
  let shown = 0;
  const more = () => {
    list.insertAdjacentHTML('beforeend', items.slice(shown, shown + PAGE).map(render).join(''));
    shown += PAGE;
    moreBtn.hidden = shown >= items.length;
    observeReveal();
  };
  moreBtn.addEventListener('click', more);
  more();
}

function openPost(id) {
  const item = posts.get(id);
  if (!item) return;
  const meta = [fmtDate(item.date), item.preacher, item.ref].filter(Boolean).join(' · ');
  $('#modalMeta').textContent = meta;
  $('#modalTitle').textContent = item.title;
  $('#modalText').textContent = item.text;
  const cover = $('#modalCover');
  cover.hidden = !item.image;
  if (item.image) cover.src = item.image;
  $('#modalLink').href = item.link;
  $('#modalLink').textContent = item.video ? 'Смотреть видео в Telegram →' : 'Открыть в Telegram →';
  const modal = $('#postModal');
  modal.showModal();
  modal.scrollTop = 0;
}

// ---------- Детское служение ----------
function renderKids(kids, news) {
  if (!kids) return;
  $('#kidsTitle').innerHTML = `<span class="grad">«${esc(kids.title)}»</span>`;
  $('#kidsIntro').textContent = kids.intro;
  $('#kidsVerse').textContent = kids.verse;
  $('#kidsGroups').innerHTML = kids.groups.map((g) => `
    <article class="card reveal">
      <div class="group__icon">${esc(g.icon)}</div>
      <h3>${esc(g.title)}</h3>
      <p>${esc(g.text)}</p>
    </article>`).join('');
  const re = new RegExp(kids.keywords.join('|'), 'i');
  const kidsNews = news.filter((n) => re.test(n.text)).slice(0, 3);
  if (kidsNews.length) {
    $('#kidsNewsBlock').hidden = false;
    $('#kidsNews').innerHTML = kidsNews.map(postCard).join('');
  }
}

// ---------- Фон ----------
function setupBackground() {
  // Плавные линии течения: сумма двух синусоид, фаза сдвигается от линии к линии
  const svg = $('#bgWaves');
  const paths = [];
  for (let i = 0; i < 26; i++) {
    const base = 40 + i * 52;
    const amp = 18 + 14 * Math.sin(i * 0.7);
    const phase = i * 0.32;
    const pts = [];
    for (let x = 0; x <= 1440; x += 24) {
      const y = base + amp * Math.sin(x / 260 + phase) + amp * 0.45 * Math.sin(x / 110 - phase * 1.7);
      pts.push(`${x},${y.toFixed(1)}`);
    }
    const opacity = (0.05 + 0.07 * Math.abs(Math.sin(i * 0.45))).toFixed(3);
    paths.push(`<path d="M${pts.join(' L')}" stroke-opacity="${opacity}"/>`);
  }
  svg.innerHTML = paths.join('');

  // Пузырьки, медленно поднимающиеся со дна
  const bubbles = [];
  for (let i = 0; i < 14; i++) {
    const size = 5 + ((i * 7) % 12);
    const left = (i * 37 + 11) % 100;
    const dur = 22 + ((i * 5) % 18);
    bubbles.push(`<span style="left:${left}%;width:${size}px;height:${size}px;animation-duration:${dur}s;animation-delay:-${(i * 3.1).toFixed(1)}s"></span>`);
  }
  $('#bgBubbles').innerHTML = bubbles.join('');

  // Линии чуть отстают от прокрутки — лёгкая глубина
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const layer = $('#bgParallax');
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const progress = max > 0 ? scrollY / max : 0;
      layer.style.transform = `translateY(${(-progress * 60).toFixed(2)}vh)`;
      ticking = false;
    });
  }, { passive: true });
}

// ---------- Анимация логотипа ----------
const INTRO_END = 4.3; // к этой секунде логотип собран полностью — дальше заставку не держим

function setupIntro() {
  const intro = $('#intro');
  if (document.documentElement.classList.contains('no-intro')) return intro.remove();
  const video = $('#introVideo');
  document.documentElement.classList.add('intro-active');

  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    try { sessionStorage.setItem('introSeen', '1'); } catch (e) {}
    intro.classList.add('intro--hide');
    document.documentElement.classList.remove('intro-active');
    setTimeout(() => intro.remove(), 900);
  };
  video.addEventListener('timeupdate', () => { if (video.currentTime >= INTRO_END) finish(); });
  video.addEventListener('ended', finish);
  $('#introSkip').addEventListener('click', finish);
  // Если браузер не дал запустить видео (режим энергосбережения) — показываем готовый логотип и уходим
  video.play().catch(() => {
    video.poster = 'assets/logo-anim-poster.jpg';
    setTimeout(finish, 1500);
  });
  setTimeout(finish, 7000);
}

function setupVisitVideo() {
  const video = $('#visitVideo');
  if (!video || !('IntersectionObserver' in window)) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Играет, только пока блок на экране
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting) video.play().catch(() => {});
    else video.pause();
  }, { threshold: 0.35 }).observe(video);
}

// ---------- Интерфейс ----------
let revealObserver;
function observeReveal() {
  const els = document.querySelectorAll('.reveal:not(.is-in)');
  if (!('IntersectionObserver' in window)) return els.forEach((el) => el.classList.add('is-in'));
  revealObserver ||= new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      e.target.classList.add('is-in');
      revealObserver.unobserve(e.target);
    });
  }, { rootMargin: '0px 0px -8% 0px' });
  els.forEach((el) => revealObserver.observe(el));
}

function setupUI() {
  const header = $('.header');
  const onScroll = () => header.classList.toggle('is-scrolled', scrollY > 8);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const burger = $('#burger');
  const nav = $('#nav');
  const toggle = (open) => {
    nav.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open);
  };
  burger.addEventListener('click', () => toggle(!nav.classList.contains('is-open')));
  nav.addEventListener('click', (e) => e.target.closest('a') && toggle(false));

  // Подсветка текущего раздела в меню
  const links = [...nav.querySelectorAll('a')];
  const spy = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      links.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === `#${e.target.id}`));
    });
  }, { rootMargin: '-45% 0px -50% 0px' });
  links.forEach((a) => { const s = $(a.getAttribute('href')); if (s) spy.observe(s); });

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-post]');
    if (btn) openPost(btn.dataset.post);
  });
  const modal = $('#postModal');
  $('#modalClose').addEventListener('click', () => modal.close());
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });

  $('#year').textContent = new Date().getFullYear();
}

async function init() {
  setupIntro();
  setupVisitVideo();
  setupBackground();
  setupUI();
  observeReveal();
  let [site, news, kids] = await Promise.all([
    loadJSON('content/site.json'),
    loadJSON('content/news.json'),
    loadJSON('content/kids.json'),
  ]);
  // Открыт файлом с диска: .json не читаются — берём запасную копию из content/data.js
  if (!site) {
    await new Promise((done) => {
      const s = document.createElement('script');
      s.src = 'content/data.js';
      s.onload = s.onerror = done;
      document.head.append(s);
    });
    ({ site, news, kids } = window.SITE_CONTENT || {});
  }

  if (site) {
    document.querySelectorAll('[data-link]').forEach((a) => { a.href = site.links[a.dataset.link] || '#'; });
    document.querySelectorAll('[data-text="address"]').forEach((el) => { el.textContent = site.address; });
    $('#nextAddress').textContent = site.address;
    renderSchedule(site);
    renderNext(site);
  }

  const all = news || [];
  paged($('#newsList'), all.filter((n) => n.kind === 'news'), postCard, $('#newsMore'));
  paged($('#sermonList'), all.filter((n) => n.kind === 'sermon'), sermonRow, $('#sermonsMore'));
  renderKids(kids, all.filter((n) => n.kind === 'news'));
  observeReveal();
}

init();
