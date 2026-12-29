import { escapeHTML as h } from './art.js';
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export async function loadSchedule(root, api) {
  const data = await api('/api/timetable/schedule');
  if (!root.isConnected) return;
  root.replaceChildren();
  if (!data) return;
  const {
    lessons = [],
    window: range = { start: '08:00', end: '19:00', minimum: 30 },
  } = data;
  root.innerHTML = `<section class="panel planner">
 <h2>Weekly classes</h2>
 <p>${data.confirmed ? 'Your reviewed week. Edit any class to recalculate your free time.' : lessons.length ? 'Check every day against the image above. Add any missing classes and remove incorrect entries.' : 'No classes detected. Enter classes manually or upload a clearer timetable with visible weekdays and times.'}</p>
 <form><div class="lessons"></div>
 <button type="button" class="outline add">＋ Add class</button>
 <h3>Find free time</h3>
 <div class="window"><label>From<input required type="time" name="start" value="${range.start}"></label>
 <label>Until<input required type="time" name="end" value="${range.end}"></label>
 <label>Minimum minutes<input required name="minimum" type="number" min="1" max="1440" value="${range.minimum}"></label></div>
 <label class="flex"><input type="checkbox" required name="checked">I checked the entire week. Days without classes will count as free.</label>
 <button class="primary">Save and find free slots</button><span role="status" class="error"></span></form>
 <section class="gaps" aria-live="polite"></section></section>`;
  const form = root.querySelector('form'),
    list = root.querySelector('.lessons'),
    gaps = root.querySelector('.gaps');
  if (!data.lessons) {
    const button = document.createElement('button');
    button.className = 'primary';
    button.type = 'button';
    button.textContent = 'Read existing timetable';
    root.querySelector('p').textContent =
      'Extract classes from your existing screenshot or enter your week manually.';
    form.prepend(button);
    button.onclick = async () => {
      if (
        list.children.length &&
        !confirm('Replace unsaved classes with the scanned timetable?')
      )
        return;
      button.disabled = true;
      button.textContent = 'Reading timetable…';
      try {
        await api('/api/timetable/parse', 'POST');
        await loadSchedule(root, api);
      } catch (err) {
        form.querySelector('.error').textContent = err.message;
        button.disabled = false;
        button.textContent = 'Retry scan';
      }
    };
  }
  function dirty() {
    form.elements.checked.checked = false;
    gaps.replaceChildren();
  }
  function add(l = {}) {
    const row = document.createElement('div');
    row.className = 'lesson';
    row.innerHTML = `<label>Day<select>${days.map((d) => '<option>' + d + '</option>').join('')}</select></label>
 <label>Start<input type="time" required></label><label>End<input type="time" required></label>
 <label>Class<input maxlength="100" type="text" placeholder="Optional"></label><button type="button" class="danger">Remove</button>`;
    row.querySelector('select').value = l.day || 'Mon';
    const inputs = row.querySelectorAll('input');
    inputs[0].value = l.start || '';
    inputs[1].value = l.end || '';
    inputs[2].value = l.label || '';
    row.querySelector('button').onclick = () => {
      row.remove();
      dirty();
    };
    list.append(row);
  }
  lessons.forEach(add);
  root.querySelector('.add').onclick = () => {
    add();
    dirty();
    list.lastChild.querySelector('select').focus();
  };
  form.oninput = (ev) => {
    if (ev.target.name !== 'checked') dirty();
  };
  if (data.confirmed) {
    gaps.innerHTML =
      '<h3>Free slots · campus local time</h3>' +
      days
        .map((day) => {
          const ranges = data.slots.filter((s) => s.day === day);
          return (
            '<div class="list"><b>' +
            day +
            '</b><div class="intervals">' +
            (ranges
              .map(
                (s) =>
                  `<span class="badge">${h(s.start)} – ${h(s.end)} · ${s.duration} min</span>`,
              )
              .join('') || 'No matching gaps') +
            '</div></div>'
          );
        })
        .join('');
  }
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    const rows = Array.from(list.children, (row) => {
      const [start, end, label] = row.querySelectorAll('input');
      return {
        day: row.querySelector('select').value,
        start: start.value,
        end: end.value,
        label: label.value,
      };
    });
    const fields = new FormData(form);
    const save = form.querySelector('.primary');
    save.disabled = true;
    try {
      await api('/api/timetable/schedule', 'PATCH', {
        version: data.version,
        lessons: rows,
        window: {
          start: fields.get('start'),
          end: fields.get('end'),
          minimum: Number(fields.get('minimum')),
        },
      });
      await loadSchedule(root, api);
      root.querySelector('.gaps')?.scrollIntoView({ block: 'nearest' });
    } catch (err) {
      form.querySelector('.error').textContent = err.message;
    } finally {
      save.disabled = false;
    }
  };
}
