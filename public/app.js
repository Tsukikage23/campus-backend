import { loadSchedule } from './schedule.js';
import { poster, icon, cats, escapeHTML as h } from './art.js';
const $ = (id) => document.getElementById(id);
const main = $('main'),
  modal = $('modal'),
  theme = $('theme'),
  account = $('account');
let user,
  events = [],
  clubs = [],
  hosts = [],
  od = [],
  page = 'Explore',
  category = 0,
  timer;
const admin = () => user?.role === 'ADMIN';
const manages = (c) =>
  admin() || (user?.role === 'HOST' && c.hostId === user.id);
function paint() {
  const dark = document.documentElement.dataset.theme === 'dark';
  theme.textContent = dark ? '☀' : '☾';
  theme.title = dark ? 'Light mode' : 'Dark mode';
  theme.setAttribute('aria-pressed', dark);
}
theme.onclick = () => {
  localStorage.setItem(
    'campus-theme',
    (document.documentElement.dataset.theme =
      document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  );
  paint();
};
paint();
function notify(message) {
  clearTimeout(timer);
  $('notice').textContent = message;
  $('notice').hidden = false;
  timer = setTimeout(() => ($('notice').hidden = true), 4000);
}
function error(e) {
  if (modal.open) $('error').textContent = e.message;
  else notify(e.message);
}
async function api(url, method = 'GET', body) {
  const r = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (r.status === 401) {
    if (user) location.replace('/');
    return null;
  }
  if (r.status === 204) return;
  const d = await r.json();
  if (!r.ok) throw Error(d.message || d.error || 'Request failed');
  return d;
}
function showTimetable() {
  if (!user) {
    main.innerHTML +=
      '<section class="panel"><h2>Bring your schedule to Campus</h2><p>Enter VIT slot codes manually or upload a screenshot. Sign in with your @vitstudent.ac.in account to save your private timetable. Your guest bookmarks and registrations will move to that account.</p><div class="flex"><button class="primary" id="manualLogin">Enter slots manually</button><button class="outline" id="uploadLogin">Upload timetable</button></div></section>';
    $('manualLogin').onclick = $('uploadLogin').onclick = (ev) => {
      if (ev.currentTarget.id === 'manualLogin')
        sessionStorage.setItem('manualEntry', '1');
      sessionStorage.setItem('returnTimetable', 'yes');
      location.assign('/auth/google');
    };
    return;
  }
  main.innerHTML +=
    '<section class="panel"><h2>Your private timetable</h2><p>Enter slots below or upload a PNG or JPEG (5 MiB, 12 megapixels maximum). Uploading replaces your entire schedule.</p><form id="schedule"><label>Choose timetable<input type="file" id="image" required accept="image/png,image/jpeg"></label><div class="flex"><button class="primary">Upload timetable</button><button class="danger" type="button" id="removeSchedule" hidden>Delete</button></div></form><p id="scheduleStatus" role="status"></p><img id="scheduleImage" hidden alt="Your uploaded timetable"></section>';
  const image = $('scheduleImage'),
    status = $('scheduleStatus'),
    remove = $('removeSchedule'),
    form = $('schedule');
  const planner = document.createElement('div');
  main.append(planner);
  loadSchedule(planner, api).catch(error);
  image.onload = () => {
    image.hidden = remove.hidden = false;
    status.textContent = '';
  };
  image.onerror = () => {
    image.hidden = true;
  };
  image.src = '/api/timetable';
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const file = $('image').files[0];
    if (!file || file.size > 5 * 1024 * 1024) {
      status.textContent = 'Choose an image up to 5 MiB.';
      return;
    }
    if (
      !remove.hidden &&
      !confirm('Replace your saved timetable and manual edits?')
    )
      return;
    status.textContent = 'Reading your timetable locally on the server…';
    planner.hidden = true;
    form.querySelector('button').disabled = remove.disabled = true;
    try {
      const r = await fetch('/api/timetable', { method: 'POST', body: file });
      if (r.status === 401) {
        location.replace('/');
        return;
      }
      if (!r.ok) {
        const d = await r.json();
        throw Error(d.message || d.error || 'Upload failed');
      }
      image.src = '/api/timetable?v=' + Date.now();
      form.reset();
      await loadSchedule(planner, api);
      notify('Timetable saved. Review your weekly classes.');
    } catch (e) {
      status.textContent = e.message;
    } finally {
      planner.hidden = false;
      form.querySelector('button').disabled = remove.disabled = false;
    }
  };
  remove.onclick = async () => {
    if (!confirm('Delete your timetable?')) return;
    try {
      await api('/api/timetable', 'DELETE');
      image.hidden = remove.hidden = true;
      image.removeAttribute('src');
      await loadSchedule(planner, api);
      notify('Timetable deleted');
    } catch (e) {
      error(e);
    }
  };
}
async function getClubs() {
  const rows = [];
  let more = true;
  while (more) {
    const data = await api('/clubs?limit=100&offset=' + rows.length);
    rows.push(...data.clubs);
    more = data.hasMore;
  }
  return rows;
}
async function refresh() {
  [events, clubs, od, hosts] = await Promise.all([
    api('/api/events'),
    getClubs(),
    user ? api('/api/milestones') : [],
    admin() ? api('/api/hosts') : [],
  ]);
}
function popup(html) {
  modal.innerHTML =
    '<button class="close" aria-label="Close" data-close>' +
    icon(12) +
    '</button>' +
    html +
    '<div role="alert" class="error" id="error"></div>';
  modal.showModal();
}
const date = (e) =>
  new Date(e.startsAt).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
function draw() {
  const query = $('query').value.trim().toLowerCase();
  const cards = $('cards');
  if (page === 'Clubs') {
    cards.innerHTML =
      clubs
        .filter((c) => c.name.toLowerCase().includes(query))
        .map(
          (c) =>
            `<article class="panel"><h3>${h(c.name)}</h3><p>${h(c.description)}</p><div class="end"><button class="host" data-filter="${c.id}">View events →</button>${manages(c) ? '<button class="outline" data-edit="' + c.id + '">Edit</button>' : ''}</div></article>`,
        )
        .join('') || '<p>No clubs found.</p>';
    return;
  }
  const rows = events.filter(
    (e) =>
      (page !== 'Saved' || e.saved) &&
      (!category || cats[category] === e.category) &&
      [e.title, e.location, e.clubName].join(' ').toLowerCase().includes(query),
  );
  if ($('sorter').value === 'latest') rows.reverse();
  cards.innerHTML =
    rows
      .map(
        (e) => `<article>
<button class="art" data-detail="${e.id}" aria-label="Open ${h(e.title)}">${poster(e)}</button>
<button class="heart" ${e.cancelledAt && !e.saved ? 'hidden' : ''} data-save="${e.id}" aria-pressed="${e.saved}" aria-label="Save ${h(e.title)}">${icon(6, e.saved ? 'currentColor' : 'none')}</button>
<div class="date">${date(e)}</div><button class="cardtitle" data-detail="${e.id}"><h3>${h(e.title)}</h3></button>
<div class="meta">${icon(5)}${h(e.location || 'Venue pending')}${e.cancelledAt ? '<strong class="danger">Cancelled</strong>' : e.registered ? '<span class="badge">Registered</span>' : e.odEligible ? '<span class="badge">OD eligible</span>' : ''}</div></article>`,
      )
      .join('') ||
    '<p class="empty">' +
      (query || category
        ? 'No matching events.'
        : page === 'Saved'
          ? 'Tap a heart to save an upcoming event.'
          : 'No upcoming events yet.') +
      '</p>';
}
function render() {
  const tabs = ['Explore', 'Clubs', 'Saved'];
  if (!user || user.role === 'STUDENT') tabs.push('Timetable');
  if (user) tabs.push('My OD');
  if (user && user.role !== 'STUDENT') tabs.push('Dashboard');
  if (!tabs.includes(page)) page = 'Explore';
  $('tabs').innerHTML = tabs
    .map(
      (v, i) =>
        `<button data-page="${v}" class="${page === v ? 'active' : ''}">${icon(v === 'Dashboard' ? 11 : v === 'Timetable' ? 0 : v === 'My OD' ? 3 : i)}${v}</button>`,
    )
    .join('');
  const [title, sub] = {
    Timetable: ['Timetable', 'Your class schedule in one place.'],
    Explore: [
      'Explore events',
      'Find your next workshop, gig or game on campus.',
    ],
    Saved: ['Saved events', 'Your bookmarked upcoming events.'],
    Clubs: ['Club directory', 'Meet the groups behind campus events.'],
    'My OD': ['My OD', 'Your on-duty milestones and due dates.'],
    Dashboard: [
      admin() ? 'Admin dashboard' : 'Host dashboard',
      'Manage your clubs and upcoming events.',
    ],
  }[page];
  document.title = title + ' · Campus';
  const feed = ['Explore', 'Saved', 'Clubs'].includes(page);
  main.innerHTML = `<div class="end head"><div><h1>${title}</h1><p>${sub}</p></div>${feed ? '<label>' + icon(4) + '<input type="search" id="query" aria-label="Search" placeholder="' + (page === 'Clubs' ? 'Search clubs' : 'Search events, clubs or venues') + '"></label>' : ''}</div>`;
  if (!feed) {
    const mine = events.filter(
      (e) => !e.cancelledAt && e.attendees !== undefined,
    );
    const managed = clubs.filter(manages);
    main.innerHTML += '<div class="space"></div>';
    if (page === 'Timetable') return showTimetable();
    if (page === 'My OD') {
      main.innerHTML +=
        '<section class="panel"><h2>Milestones</h2>' +
        (od
          .map(
            (m) =>
              `<div class="end list"><div><b>${h(m.title)}</b><p>${h(m.description)} ${m.dueDate ? 'Due ' + new Date(m.dueDate).toLocaleDateString() : ''}</p></div><span class="badge">${m.completed ? 'Completed' : 'Pending'}</span></div>`,
          )
          .join('') || '<p>No OD milestones assigned.</p>') +
        '</section>';
      return;
    }
    main.innerHTML +=
      '<div class="grid">' +
      ['Managed clubs', 'Upcoming events', 'Registrations']
        .map(
          (s, i) =>
            `<div class="panel"><span class="muted">${s}</span><div class="big">${[managed.length, mine.length, mine.reduce((a, e) => a + e.attendees, 0)][i]}</div></div>`,
        )
        .join('') +
      '</div><div class="space"></div><div class="flex"><button class="outline" data-page="Clubs">Manage clubs</button>' +
      (managed.length
        ? '<button class="primary" data-create>New event</button>'
        : '<p>Assign a club before publishing.</p>') +
      '</div>' +
      mine
        .map(
          (e) =>
            `<div class="end list"><button data-detail="${e.id}">${h(e.title)}</button><span>${date(e)} · ${e.attendees} registered</span><button class="outline" data-revise="${e.id}">Edit</button></div>`,
        )
        .join('');
    return;
  }
  main.innerHTML +=
    (page === 'Clubs'
      ? '<div class="bar">' +
        (admin()
          ? '<button class="primary" data-edit="new">New club</button>'
          : '') +
        '</div>'
      : '<div class="bar">' +
        cats
          .map(
            (v, i) =>
              `<button class="chip ${category === i ? 'on' : ''}" data-cat="${i}">${icon([11, 7, 8, 9, 10, 13, 0][i])}${v}</button>`,
          )
          .join('') +
        '</div><div class="end section"><h2>Upcoming events</h2><select id="sorter" aria-label="Sort events"><option>Soonest first</option><option value="latest">Latest first</option></select></div>') +
    '<div id="cards" class="grid"></div>';
  if (!user && page !== 'Clubs')
    main.insertAdjacentHTML(
      'beforeend',
      '<p class="small">Guest bookmarks and registrations are linked to this browser. Clearing cookies removes your access.</p>',
    );
  $('query').oninput = draw;
  if ($('sorter')) $('sorter').onchange = draw;
  draw();
}
function details(e) {
  popup(
    `<div class="art">${poster(e)}</div><div class="date">${date(e)}</div><h3>${h(e.title)}</h3><div class="meta">${icon(5)}${h(e.location)}</div><p>${h(e.description)}</p><p>${h(e.clubName)} ${e.odEligible ? ' · OD eligible' : ''}</p>${e.cancelledAt ? '<p class="danger">This event has been cancelled.</p>' : ''}<button ${e.cancelledAt && !e.registered ? 'hidden' : ''} class="primary" data-register="${e.id}">${e.registered ? (e.cancelledAt ? 'Remove registration' : 'Cancel registration') : 'Register'}</button>`,
  );
}
const options = (rows) =>
  rows.map((c) => `<option value="${c.id}">${h(c.name)}</option>`).join('');
function editClub(c) {
  popup(
    `<h2>${c.id ? 'Edit' : 'New'} club</h2><form><label>Name<input name="name" required maxlength="120" value="${h(c.name)}"></label><label>Description<textarea name="description" maxlength="2000">${h(c.description)}</textarea></label>${admin() ? '<label>Host<select name="hostId"><option value="">Unassigned</option>' + options(hosts) + '</select></label>' : ''}<button class="primary">Save club</button></form>${admin() && c.id ? '<button class="danger list" data-delete="' + c.id + '">Delete club</button>' : ''}`,
  );
  if (admin()) modal.querySelector('select').value = c.hostId || '';
  submit(async (d) => {
    if (admin()) d.hostId = d.hostId || null;
    await api('/clubs' + (c.id ? '/' + c.id : ''), c.id ? 'PATCH' : 'POST', d);
  });
}
async function scanFlyer(input) {
  const file = input.files[0];
  if (!file) return;
  const form = input.form,
    status = $('scan');
  input.disabled = true;
  try {
    if (file.size > 4 * 1024 * 1024) throw Error('Choose a file under 4 MiB.');
    status.textContent = 'Reading flyer…';
    const response = await fetch('/flyers', { method: 'POST', body: file });
    const job = await response.json();
    if (!response.ok) throw Error(job.message || job.error || 'Upload failed');
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      if (!input.isConnected || !modal.open) return;
      const { status: state, result } = await api('/flyers/' + job.id);
      if (state === 'failed') throw Error('Could not read this image.');
      if (state !== 'completed') continue;
      for (const key of ['title', 'location']) {
        const field = form.elements.namedItem(key);
        if (!field.value && result.event[key])
          field.value = result.event[key].slice(0, field.maxLength);
      }
      status.textContent =
        'Review the extracted fields and enter the date manually. ' +
        [result.event.date, result.event.time].filter(Boolean).join(' ');
      return;
    }
    status.textContent = 'Still processing. You can continue manually.';
  } catch (err) {
    status.textContent = err.message;
  } finally {
    input.disabled = false;
  }
}

function createEvent(event) {
  popup(
    `<h2>${event ? 'Edit event' : 'Publish event'}</h2><form><label>Autofill from flyer (optional)<input id="flyer" type="file" accept="image/png,image/jpeg"></label><span id="scan" role="status" class="small muted"></span><label>Club<select name="clubId" required>${options(clubs.filter(manages))}</select></label><label>Title<input name="title" required maxlength="120"></label><label>Category<select name="category">${cats
      .slice(1)
      .map((c) => '<option>' + c + '</option>')
      .join(
        '',
      )}</select></label><label>Starts in your local time<input type="datetime-local" name="startsAt" required></label><label>Venue<input name="location" maxlength="200" required></label><label>Description<textarea name="description" maxlength="4000"></textarea></label><label class="flex"><input name="odEligible" type="checkbox"> OD eligible</label><button class="primary">${event ? 'Save changes' : 'Publish event'}</button></form>${event ? '<button class="list danger" data-cancel="' + event.id + '">Cancel event</button>' : ''}`,
  );
  if (event) {
    const fields = modal.querySelector('form').elements;
    for (const key of [
      'title',
      'location',
      'description',
      'category',
      'clubId',
    ])
      fields.namedItem(key).value = event[key] ?? '';
    fields.namedItem('clubId').disabled = true;
    fields.namedItem('odEligible').checked = event.odEligible;
    const start = new Date(event.startsAt);
    fields.namedItem('startsAt').value = new Date(
      start.getTime() - start.getTimezoneOffset() * 60000,
    )
      .toISOString()
      .slice(0, 16);
  }
  $('flyer').onchange = (ev) => scanFlyer(ev.target);
  submit((d) =>
    api(
      event ? '/api/events/' + event.id : '/api/events',
      event ? 'PATCH' : 'POST',
      {
        ...d,
        odEligible: !!d.odEligible,
        startsAt: new Date(d.startsAt).toISOString(),
      },
    ),
  );
}
function submit(save) {
  const form = modal.querySelector('form');
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      await save(Object.fromEntries(new FormData(form)));
      modal.close();
      await refresh();
      render();
    } catch (e) {
      error(e);
    } finally {
      button.disabled = false;
    }
  };
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  try {
    if ('close' in d) return modal.close();

    if (d.page) {
      page = d.page;
      category = 0;
      render();
      await refresh();
      if (page === d.page && page !== 'Timetable' && !$('query')?.value)
        render();
      return;
    }
    if (b === account)
      return popup(
        '<h2>' +
          h(user.name) +
          '</h2><p>' +
          h(user.email) +
          ' · ' +
          user?.role +
          '</p><button class="primary" data-logout>Sign out</button>',
      );
    if ('logout' in d) {
      await api('/auth/logout', 'POST');
      location.replace('/');
      return;
    }
    if (d.cat) {
      category = Number(d.cat);
      document
        .querySelectorAll('.chip')
        .forEach((c, i) => c.classList.toggle('on', i === category));
      return draw();
    }
    const club = clubs.find((c) => c.id === (d.edit || d.filter || d.delete));
    if (d.filter) {
      page = 'Explore';
      category = 0;
      render();
      $('query').value = club.name;
      return draw();
    }
    if (d.edit) return editClub(club || {});
    if (d.revise) return createEvent(events.find((e) => e.id === d.revise));
    if (d.cancel) {
      if (
        !confirm(
          'Cancel this event? This cannot be undone. Registered students will see it as cancelled.',
        )
      )
        return;
      await api('/api/events/' + d.cancel, 'DELETE');
      modal.close();
      await refresh();
      render();
      notify('Event cancelled');
      return;
    }
    if ('create' in d) return createEvent();
    if (d.delete && confirm('Delete this club? Its events will be kept.')) {
      await api('/clubs/' + club.id, 'DELETE');
      modal.close();
      await refresh();
      return render();
    }
    const e = events.find((x) => x.id === (d.detail || d.save || d.register));
    if (d.detail) return details(e);
    if (d.save || d.register) {
      b.disabled = true;
      const key = d.save ? 'saved' : 'registered',
        enabled = !e[key];
      await api(
        '/api/events/' + e.id + '/' + (d.save ? 'save' : 'register'),
        'POST',
        { enabled },
      );
      e[key] = enabled;
      if (e.cancelledAt && !e.saved && !e.registered)
        events = events.filter((row) => row.id !== e.id);
      if (d.register) {
        if (!e.cancelledAt && e.attendees !== undefined)
          e.attendees += enabled ? 1 : -1;
        modal.close();
        notify(enabled ? 'Registration confirmed' : 'Registration cancelled');
      }
      if ($('cards')) draw();
      else render();
    }
  } catch (err) {
    error(err);
  } finally {
    b.disabled = false;
  }
});
async function boot() {
  user = (await api('/auth/me'))?.user;
  const returning = sessionStorage.getItem('returnTimetable');
  sessionStorage.removeItem('returnTimetable');
  if (returning) page = 'Timetable';
  if (new URLSearchParams(location.search).get('login') === 'vit-required') {
    notify('Use your verified @vitstudent.ac.in Google account.');
    history.replaceState(null, '', '/');
  }
  if (!user) {
    await refresh();
    render();
    return;
  }
  account.hidden = false;
  account.textContent = user.name
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  account.title = 'Account and sign out';
  await refresh();
  render();
}
boot().catch((err) => {
  main.textContent = 'Campus could not load. Refresh to try again.';
  error(err);
});
