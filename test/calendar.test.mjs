import test from 'node:test';
import assert from 'node:assert/strict';
import { holidays, period, today, calendarFile, viennaInstant } from '../lib/calendar.mjs';

test('Wiener Tagesgrenze, Wochenstart Montag und Schaltjahr', () => {
  assert.equal(today(new Date('2026-12-08T23:15:00Z')), '2026-12-09');
  assert.deepEqual(period('2026-12-06', 'Woche'), ['2026-11-30', '2026-12-07']);
  assert.deepEqual(period('2028-02-29', 'Monat'), ['2028-02-01', '2028-03-01']);
});

test('13 gesetzliche Feiertage mit beweglichen Daten 2026 und 2027', () => {
  const dates = holidays(2026);
  assert.equal(Object.keys(dates).length, 13);
  assert.equal(dates['2026-04-06'], 'Ostermontag');
  assert.equal(dates['2026-05-14'], 'Christi Himmelfahrt');
  assert.equal(dates['2026-05-25'], 'Pfingstmontag');
  assert.equal(dates['2026-06-04'], 'Fronleichnam');
  assert.equal(dates['2026-12-08'], 'Mariä Empfängnis');
  assert.equal(holidays(2027)['2027-03-29'], 'Ostermontag');
});

test('Wiener Sommerzeit und wiederholte Stunde im Herbst', () => {
  assert.throws(() => viennaInstant('2026-03-29T02:30'), /Zeitumstellung/);
  assert.equal(viennaInstant('2026-10-25T02:30'), '2026-10-25T01:30:00.000Z');
  assert.equal(viennaInstant('2026-07-01T22:30'), '2026-07-01T20:30:00.000Z');
});

test('ICS verwendet UTC, maskiert Feldinhalte und faltet nach UTF-8-Länge', () => {
  const value = calendarFile({
    id: 'test', title: 'Ä'.repeat(80) + ', Ort; Spiel', starts_at: '2026-12-08T18:00:00+01:00',
    ends_at: '2026-12-08T20:00:00+01:00', description: 'Erste Zeile\nSUMMARY: Zweite Zeile',
  }, new Date('2026-12-01T17:00:00Z'));
  assert.match(value, /DTSTART:20261208T170000Z/);
  assert.match(value, /DESCRIPTION:Erste Zeile\\nSUMMARY: Zweite Zeile/);
  assert.match(value, /\\, Ort\\; Spiel/);
  for (const line of value.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
});
