const zone = 'Europe/Vienna';
const viennaDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
const longDate = new Intl.DateTimeFormat('de-AT', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthDate = new Intl.DateTimeFormat('de-AT', { timeZone: 'UTC', month: 'long', year: 'numeric' });

export const today = (now = new Date()) => viennaDay.format(now);
export const dateOf = (day) => new Date(day + 'T12:00:00Z');
export const isoDay = (date) => date.toISOString().slice(0, 10);
export const displayDay = (day) => longDate.format(dateOf(day));
export const displayMonth = (day) => monthDate.format(dateOf(day));
export const numericDay = (day) => day.split('-').reverse().join('.');
export const displayInstant = (value) => new Intl.DateTimeFormat('de-AT', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: zone,
}).format(new Date(value));

export function shiftDay(day, by) {
  const date = dateOf(day);
  date.setUTCDate(date.getUTCDate() + by);
  return isoDay(date);
}

export function shiftMonth(day, by) {
  const date = dateOf(day);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + by);
  return isoDay(date);
}

export function period(day, mode) {
  if (mode === 'Tag') return [day, shiftDay(day, 1)];
  if (mode === 'Woche') {
    const monday = shiftDay(day, -((dateOf(day).getUTCDay() + 6) % 7));
    return [monday, shiftDay(monday, 7)];
  }
  if (mode === 'Jahr') {
    const start = day.slice(0, 4) + '-01-01';
    return [start, shiftMonth(start, 12)];
  }
  const start = shiftMonth(day, 0);
  return [start, shiftMonth(start, 1)];
}

function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const value = h + l - 7 * m + 114;
  return String(year).padStart(4, '0') + '-' +
    String(Math.floor(value / 31)).padStart(2, '0') + '-' + String(value % 31 + 1).padStart(2, '0');
}

export function holidays(year) {
  const fixed = {
    '01-01': 'Neujahr', '01-06': 'Heilige Drei Könige', '05-01': 'Staatsfeiertag',
    '08-15': 'Mariä Himmelfahrt', '10-26': 'Nationalfeiertag', '11-01': 'Allerheiligen',
    '12-08': 'Mariä Empfängnis', '12-25': 'Weihnachten', '12-26': 'Stephanstag',
  };
  const names = Object.fromEntries(Object.entries(fixed).map(([day, name]) =>
    [String(year).padStart(4, '0') + '-' + day, name]));
  const sunday = easter(year);
  for (const [days, name] of [[1, 'Ostermontag'], [39, 'Christi Himmelfahrt'],
    [50, 'Pfingstmontag'], [60, 'Fronleichnam']]) names[shiftDay(sunday, days)] = name;
  return names;
}

function icalText(value = '') {
  return String(value).replaceAll('\\', '\\\\').replace(/\r\n|\n|\r/g, '\\n')
    .replaceAll(';', '\\;').replaceAll(',', '\\,');
}

function utcStamp(value) {
  return new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, '');
}

function fold(line) {
  const encoder = new TextEncoder();
  const segments = [];
  let part = '';
  let size = 0;
  for (const letter of line) {
    const bytes = encoder.encode(letter).length;
    if (size + bytes > 75) {
      segments.push(part);
      part = ' ';
      size = 1;
    }
    part += letter;
    size += bytes;
  }
  return [...segments, part].join('\r\n');
}

export function calendarFile(event, now = new Date()) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DC Hypercane//Vereinskalender//DE',
    'BEGIN:VEVENT', 'UID:' + event.id + '@hypercane-kalender.vercel.app',
    'DTSTAMP:' + utcStamp(now), 'DTSTART:' + utcStamp(event.starts_at), 'DTEND:' + utcStamp(event.ends_at),
    'SUMMARY:' + icalText(event.title), 'LOCATION:' + icalText(event.location),
    'DESCRIPTION:' + icalText(event.description), 'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join('\r\n');
}

export function viennaInstant(localTime) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(localTime)) throw new Error('Ungültige Uhrzeit');
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const matches = [2, 1].map(offset => new Date(Date.parse(localTime + 'Z') - offset * 3600000))
    .filter(date => formatter.format(date).replace(' ', 'T') === localTime);
  if (!matches.length) throw new Error('Diese Ortszeit existiert wegen der Zeitumstellung nicht.');
  return matches.at(-1).toISOString();
}

export function localDateTime(value) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(new Date(value)).replace(' ', 'T');
}
