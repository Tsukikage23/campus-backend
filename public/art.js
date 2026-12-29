export function escapeHTML(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const paths = [
  'M3 4h18v17H3z M3 9h18 M8 2v4 M16 2v4',
  'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M17 4q6 3 0 6 M18 15q4 0 4 6',
  'M6 3h12v18l-6-4-6 4z',
  'M4 3h16v18H4z M8 9h8 M8 14h5',
  'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  'M20 10q0 5-8 12Q4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  'M12 21L3 12C-2 4 7 0 12 6 17 0 26 4 21 12Z',
  'M9 5L2 12l7 7 M15 5l7 7-7 7',
  'M9 18V5l11-2v13 M9 18a3 3 0 1 1-3-3h3 M20 16a3 3 0 1 1-3-3h3',
  'M4 3h16v4q0 9-8 9T4 7z M12 16v5 M7 21h10',
  'M3 4h8v16H3z M13 4h8v16h-8z',
  'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  'M5 5l14 14M19 5L5 19',
  'M3 12h18M12 3v18',
];
export const icon = (i, fill = 'none') =>
  '<svg width="17" height="17" viewBox="0 0 24 24" fill="' +
  fill +
  '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  paths[i] +
  '"/></svg>';
export const cats = [
  'All events',
  'Tech',
  'Music',
  'Sports',
  'Workshops',
  'Arts',
  'Other',
];
const repeat = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
export function poster(e) {
  let i = Math.max(0, cats.indexOf(e.category) - 1);
  let a = ['#221756', '#ff704e', '#12604c', '#ffcce6', '#101b48', '#ffcf4c'][i],
    b = ['#efebff', '#301134', '#edffac', '#ae145c', '#b2ceff', '#291d16'][i];
  let shape = [
    repeat(
      44,
      (k) =>
        '<ellipse cx="373" cy="157" rx="119" ry="53" transform="rotate(' +
        k * 4 +
        ' 373 157) translate(' +
        k * 0.92 +
        ' 0)" stroke="#aa91ff" stroke-width="1.6" fill="none"/>',
    ),
    '<g transform="translate(414 180) rotate(-24)"><circle r="161" fill="#29102e"/>' +
      repeat(
        23,
        (k) =>
          '<circle r="' + (70 + k * 3.8) + '" stroke="#663047" fill="none"/>',
      ) +
      '<circle r="64" fill="#ffb3c9"/><path d="M-48 0H48M0-48V48M-35-35L35 35M-35 35L35-35" stroke="#ff5637" stroke-width="12"/><circle r="9" fill="#271028"/></g>',
    '<path d="M220 320L450 -10 M110 300L520 217 M270 0L520 170" stroke="white" stroke-width="4" fill="none" opacity=".6"/><ellipse cx="390" cy="232" rx="124" ry="36" fill="#063b32" transform="rotate(-20 390 232)"/><g transform="translate(388 158) rotate(30)"><circle r="94" fill="url(#ball)"/><path d="M-83-44Q0 0-83 44M83-44Q0 0 83 44" fill="none" stroke="#fffde7" stroke-width="8"/></g>',
    repeat(
      12,
      (k) =>
        '<ellipse cx="395" cy="87" rx="32" ry="79" transform="rotate(' +
        30 * k +
        ' 395 150)" fill="#e54923"/>',
    ) + '<circle cx="395" cy="150" r="50" fill="#ffdb50"/>',
    repeat(
      85,
      (k) =>
        '<circle cx="' +
        ((k * 73) % 521) +
        '" cy="' +
        ((k * k * 31) % 300) +
        '" r="' +
        (1 + (k % 3) * 0.5) +
        '" fill="white"/>',
    ) +
      '<circle cx="390" cy="155" r="98" fill="#9fbaf9"/><circle cx="429" cy="125" r="89" fill="#101b48"/>',
    repeat(
      4,
      (k) =>
        '<g transform="rotate(-25 380 150)"><rect x="300" y="' +
        (k * 97 - 46) +
        '" width="180" height="89" fill="#282136"/><rect x="318" y="' +
        (k * 97 - 38) +
        '" width="144" height="73" fill="#eb572d"/></g>',
    ),
  ][i];
  const words = e.title.split(/\s+/);
  const t = [words.shift() || '', words.join(' ')].map((v) =>
    escapeHTML(v.length > 10 ? v.slice(0, 9) + '…' : v),
  );
  return (
    '<svg viewBox="0 0 520 300" aria-hidden="true"><defs><radialGradient id="ball" cx=".3" cy=".22" r=".9"><stop stop-color="#f9ff93"/><stop offset=".7" stop-color="#cfeb37"/><stop offset="1" stop-color="#83a322"/></radialGradient></defs><rect width="520" height="300" fill="' +
    a +
    '"/>' +
    shape +
    '<g fill="' +
    b +
    '" font-family="Helvetica Neue,Arial" font-weight="bold"><text x="29" y="43" font-size="13" letter-spacing="3">' +
    escapeHTML(e.category.toUpperCase()) +
    '</text><text x="25" y="142" font-size="' +
    Math.min(78, Math.floor(375 / Math.max(1, ...t.map((x) => x.length)))) +
    '" font-style="' +
    (i === 1 || i === 2 ? 'italic' : 'normal') +
    '" letter-spacing="-4">' +
    t[0] +
    '<tspan x="25" y="208">' +
    t[1] +
    '</tspan></text><text x="30" y="269" font-size="15" letter-spacing="2">' +
    new Date(e.startsAt)
      .toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
      .toUpperCase() +
    '</text></g></svg>'
  );
}
