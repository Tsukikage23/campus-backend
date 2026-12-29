import { escapeHTML as h } from './art.js';
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export async function loadSchedule(root, api) {
  const [record, catalog] = await Promise.all([
    api('/api/timetable/schedule'),
    api('/api/timetable/slots'),
  ]);
  const data = record ?? { version: null, lessons: [] };
  if (!root.isConnected) return;
  root.replaceChildren();
  document.getElementById('removeSchedule').hidden = !record;
  const {
    lessons = [],
    window: range = { start: '08:00', end: '19:00', minimum: 30 },
  } = data;
  root.innerHTML = `<section class="panel planner">
 <h2>Enter slots manually</h2>
 <p>VIT Vellore · Add one course at a time. Select slots or type a combination like A2+TA2 or L1+L2.</p>
 <form class="slot-picker">
 <label>Course name or code (optional)<input class="subject" maxlength="80" placeholder="Data Mining"></label>
 <label>Slot codes<input class="codes" maxlength="240" autocomplete="off" placeholder="G2+L1+L2"></label>
 <details><summary>Choose from VIT slots</summary><label>Slot type<select class="group"><option value="theory">Theory</option><option value="lab">Lab</option></select></label><div class="choices"></div></details>
 <span class="preview muted" role="status"></span><button class="primary">Add slots to week</button>
 </form>
 <h3>Weekly classes</h3>
 <p class="guidance">${!record ? 'No screenshot needed. Add slot codes above or enter custom times below.' : data.confirmed ? 'Your reviewed week. Edit any class to recalculate your free time.' : lessons.length ? 'Check every day against the image above. Add any missing classes and remove incorrect entries.' : 'No classes detected. Enter classes manually or upload a clearer timetable with visible weekdays and times.'}</p>
 <form class="week"><div class="lessons"></div>
 <button type="button" class="outline add">＋ Add custom time</button>
 <h3>Find free time</h3>
 <div class="window"><label>From<input required type="time" name="start" value="${range.start}"></label>
 <label>Until<input required type="time" name="end" value="${range.end}"></label>
 <label>Minimum minutes<input required name="minimum" type="number" min="1" max="1440" value="${range.minimum}"></label></div>
 <label class="flex"><input type="checkbox" required name="checked">I checked the entire week. Days without classes will count as free.</label>
 <button class="primary">Save and find free slots</button><span role="status" class="error"></span></form>
 <section class="gaps" aria-live="polite"></section></section>`;
  const form = root.querySelector('.week'),
    list = root.querySelector('.lessons'),
    gaps = root.querySelector('.gaps');
  if (!data.lessons) {
    const button = document.createElement('button');
    button.className = 'primary';
    button.type = 'button';
    button.textContent = 'Read existing timetable';
    root.querySelector('.guidance').textContent =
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
  function readRows() {
    return Array.from(list.children, (row) => {
      const [start, end, label] = row.querySelectorAll('input');
      return {
        day: row.querySelector('select').value,
        start: start.value,
        end: end.value,
        label: label.value,
      };
    });
  }
  lessons.forEach(add);
  const picker = root.querySelector('.slot-picker');
  const codes = picker.querySelector('.codes'),
    subject = picker.querySelector('.subject'),
    preview = picker.querySelector('.preview');
  const group = picker.querySelector('.group'),
    choices = picker.querySelector('.choices');
  function selected() {
    return [
      ...new Set(
        codes.value
          .trim()
          .toUpperCase()
          .split(/[+,\s]+/)
          .filter(Boolean),
      ),
    ];
  }
  function showChoices() {
    const matches = Object.keys(catalog).filter((code) =>
      group.value === 'lab' ? code.startsWith('L') : !code.startsWith('L'),
    );
    choices.innerHTML = matches
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
      .map(
        (code) =>
          `<button type="button" class="chip" data-code="${code}" aria-pressed="${selected().includes(code)}">${code}</button>`,
      )
      .join('');
  }
  function expand() {
    const rows = [];
    for (const code of selected()) {
      if (!Object.hasOwn(catalog, code))
        throw Error('Unknown Vellore slot: ' + code);
      for (const lesson of catalog[code]) {
        const label = [code, subject.value.trim()].filter(Boolean).join(' · ');
        rows.push({ ...lesson, label });
      }
    }
    return rows.sort(
      (a, b) =>
        days.indexOf(a.day) - days.indexOf(b.day) ||
        a.start.localeCompare(b.start),
    );
  }
  function showPreview() {
    showChoices();
    try {
      preview.textContent = expand()
        .map((l) => l.day + ' ' + l.start + '–' + l.end)
        .join('  ·  ');
    } catch (err) {
      preview.textContent = err.message;
    }
  }
  group.onchange = showChoices;
  choices.onclick = (ev) => {
    const code = ev.target.dataset.code;
    if (!code) return;
    const set = new Set(selected());
    if (set.has(code)) set.delete(code);
    else set.add(code);
    codes.value = [...set].join('+');
    showPreview();
  };
  codes.oninput = showPreview;
  picker.onsubmit = (ev) => {
    ev.preventDefault();
    try {
      const pending = expand();
      if (!pending.length) throw Error('Select or enter at least one slot.');
      const existing = readRows();
      if (existing.length + pending.length > 160)
        throw Error('Maximum 160 classes per week.');
      for (const l of pending) {
        const clash = existing.find(
          (other) =>
            other.day === l.day && other.start < l.end && other.end > l.start,
        );
        if (clash)
          throw Error(
            l.label +
              ' overlaps ' +
              (clash.label || 'a class') +
              ' on ' +
              l.day +
              ' at ' +
              clash.start +
              '. Change the slot or edit the existing class.',
          );
        existing.push(l);
      }
      pending.forEach(add);
      dirty();
      subject.value = codes.value = '';
      showChoices();
      preview.textContent =
        'Added ' +
        pending.length +
        ' periods. Review below and save your week.';
      subject.focus();
    } catch (err) {
      preview.textContent = err.message;
    }
  };
  showChoices();
  if (sessionStorage.getItem('manualEntry')) {
    sessionStorage.removeItem('manualEntry');
    codes.focus();
  }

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
    if (codes.value.trim() || subject.value.trim()) {
      form.querySelector('.error').textContent =
        'Add your pending slots to the week or clear the entry before saving.';
      return;
    }
    const rows = readRows();
    if (
      rows.some((l, i) =>
        rows
          .slice(0, i)
          .some((o) => o.day === l.day && l.start < o.end && o.start < l.end),
      ) &&
      !confirm('Some classes overlap. Save these times together?')
    )
      return;
    const fields = new FormData(form);
    const save = form.querySelector('button:not([type=button])');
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
