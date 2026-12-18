'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Administration } from './admin';
import { calendarFile, today, shiftDay, shiftMonth, period, holidays, displayDay, displayMonth,
  numericDay, displayInstant, viennaInstant, localDateTime } from '../lib/calendar.mjs';

let refreshing;
const modes = ['Tag', 'Woche', 'Monat', 'Jahr'];
const rsvp = { going: 'Ich komme', maybe: 'Vielleicht', declined: 'Komme nicht' };
const initialSettings = { club_name: 'Hypercane Kalender' };

function withSessionLock(task) {
  return navigator.locks?.request('hypercane-session', task) ?? task();
}

async function renewSession() {
  return withSessionLock(async () => {
    try {
      // Another tab may already have renewed the shared cookies.
      await api('account', null, null, false);
    } catch (problem) {
      if (problem.status !== 401) throw problem;
      await api('refresh', {}, null, false);
    }
  });
}

async function api(action, data, query, retry = true) {
  const request = await fetch('/api/' + action + (query ? '?' + new URLSearchParams(query) : ''), {
    ...(data instanceof FormData ? { method: 'POST', body: data } :
      data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    cache: 'no-store',
  });
  if (request.status === 401 && retry) {
    refreshing ||= renewSession().finally(() => { refreshing = null; });
    await refreshing;
    return api(action, data, query, false);
  }
  const result = await request.json().catch(() => ({ error: 'Der Server konnte die Anfrage nicht beantworten.' }));
  if (!request.ok) throw Object.assign(new Error(result.error), { status: request.status });
  return result;
}

function Brand({ settings }) {
  return <div className="brand">
    <img src="/header-logo.png" alt="DC Hypercane Logo" width="44" height="44" />
    <div><strong>{settings.club_name}</strong>{settings.subtitle && <span>{settings.subtitle}</span>}</div>
  </div>;
}

function Install() {
  const [prompt, setPrompt] = useState(null);
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const listener = event => { event.preventDefault(); setPrompt(event); };
    const done = () => { setPrompt(null); setInstalled(true); };
    setInstalled(matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
    window.addEventListener('beforeinstallprompt', listener);
    window.addEventListener('appinstalled', done);
    return () => {
      window.removeEventListener('beforeinstallprompt', listener);
      window.removeEventListener('appinstalled', done);
    };
  }, []);
  if (installed) return null;
  return <details className="install"><summary>App auf Handy installieren</summary>
    {prompt && <button className="primary" onClick={async () => {
      await prompt.prompt();
      setPrompt(null);
    }}>Jetzt installieren</button>}
    <ol><li><strong>iPhone:</strong> In Safari öffnen. Auf <strong>Teilen</strong> tippen und <strong>Zum Home-Bildschirm</strong> wählen. Mit <strong>Hinzufügen</strong> bestätigen.</li>
      <li><strong>Android:</strong> In Chrome öffnen. Im Menü <strong>App installieren</strong> oder <strong>Zum Startbildschirm hinzufügen</strong> wählen.</li></ol>
  </details>;
}

function PrivacyText({ settings }) {
  return <article className="privacy-text">{settings.privacy_notice || 'Der Verein hat den Datenschutzhinweis noch nicht hinterlegt.'}</article>;
}

function Login({ settings, onLogin }) {
  const [stage, setStage] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      if (!stage) {
        await api('login', { email: values.get('email'), phone: values.get('phone') }, null, false);
        setStage(true);
      } else {
        await api('verify', { code: String(values.get('code')).trim() }, null, false);
        await onLogin();
      }
    } catch (problem) { setError(problem.message); }
    finally { setBusy(false); }
  }
  return <section className="panel login">
    <h1>Beim Vereinskalender anmelden</h1>
    <p>{stage ? 'Wenn deine Angaben zu einem aktiven Vereinsprofil passen, erhältst du einen Einmalcode per E-Mail.' :
      'Melde dich mit deinen beim Verein hinterlegten Kontaktdaten an.'}</p>
    <form onSubmit={submit} key={String(stage)}>
      {stage ? <label>Einmalcode<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6,10}" autoFocus required /></label> :
        <><label>E-Mail-Adresse<input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
          <label>Österreichische Handynummer<input name="phone" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="0664 …" maxLength={64} required /></label>
          <p className="muted hint">Gib deine Nummer mit der führenden 0 ein.</p></>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Bitte warten …' : stage ? 'Anmelden' : 'Einmalcode anfordern'}</button>
      {stage && <button type="button" disabled={busy} onClick={() => { setStage(false); setError(''); }}>Daten ändern oder neuen Code anfordern</button>}
    </form>
    <details className="install"><summary>Datenschutzhinweis</summary><PrivacyText settings={settings} /></details>
    <Install />
  </section>;
}

function eventLastCalendarDay(event) {
  const endDate = eventEndDate(event);
  return endDate > event.event_date && /^00:00(?::00(?:\.0+)?)?$/.test(event.end_time)
    ? shiftDay(endDate, -1) : endDate;
}

function CalendarMarkers({ items, categoriesById }) {
  if (!items.length) return null;
  const rows = [items.slice(0, 3), items.slice(3, 5)].filter(row => row.length > 0);
  const extra = items.length - 5;

  return <span aria-hidden="true" style={{
    display: 'grid', gap: 2, margin: '3px auto 0', width: 'clamp(22px, 8vw, 40px)',
  }}>
    {rows.map((row, index) => <span key={index} style={{
      display: 'flex', alignItems: 'center', gap: 2, minHeight: 6,
    }}>
      {row.map(event => <span key={event.id} style={{
        flex: '1 1 0', minWidth: 0, height: 6, borderRadius: 2,
        backgroundColor: categoriesById.get(event.category_id)?.color || '#46596b',
        boxShadow: 'inset 0 0 0 1px rgba(22, 40, 58, 0.35)',
      }} />)}
      {index === 1 && extra > 0 && <span style={{
        fontSize: '0.625rem', lineHeight: 1, fontWeight: 700, whiteSpace: 'nowrap',
      }}>{extra > 99 ? '99+' : '+' + extra}</span>}
    </span>)}
  </span>;
}

function CalendarPoll({ poll, pending, vote }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (poll.isClosed) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [poll.isClosed]);

  const closed = poll.isClosed || Date.parse(poll.closesAt) <= now;
  const options = [...poll.options].sort((a, b) => a.order - b.order);

  return <div className="subpanel">
    <strong>{poll.question}</strong>
    <p className="muted">{closed ? 'Abstimmung beendet' : 'Abstimmen bis ' + displayInstant(poll.closesAt)}</p>
    {closed ? <ul className="participants">
      {options.map(option => <li key={option.id}>{option.label} · {option.votes}
        {option.selected ? ' (deine Stimme)' : ''}</li>)}
    </ul> : <div className="buttons" role="group" aria-label="Antwort auswählen">
      {options.map(option => <button key={option.id} type="button" aria-pressed={option.selected}
        disabled={pending} onClick={() => vote(poll.id, option.selected ? [] : [option.id])}>{option.label} · {option.votes}</button>)}
    </div>}
  </div>;
}

function Calendar({ selected, setSelected, mode, setMode, events, categories, openEvent, account, pending, vote, perform, reload, revision, mayManage, loading }) {
  const current = today();
  const [start, end] = period(selected, mode);
  const annualHolidays = { ...holidays(Number(start.slice(0, 4))), ...holidays(Number(end.slice(0, 4))) };
  const categoriesById = new Map(categories.map(category => [category.id, category]));
  const lastDays = new Map(events.map(event => [event.id, eventLastCalendarDay(event)]));
  const eventsOn = day => events.filter(event => event.event_date <= day && lastDays.get(event.id) >= day);
  function step(direction) {
    if (mode === 'Tag' || mode === 'Woche') setSelected(shiftDay(selected, direction * (mode === 'Woche' ? 7 : 1)));
    else setSelected(shiftMonth(selected, direction * (mode === 'Jahr' ? 12 : 1)));
  }
  const title = mode === 'Tag' ? displayDay(selected) : mode === 'Woche'
    ? numericDay(start) + ' – ' + numericDay(shiftDay(end, -1)) : mode === 'Jahr' ? selected.slice(0, 4) : displayMonth(selected);
  const gridStart = mode === 'Monat' ? period(start, 'Woche')[0] : start;
  const gridDays = mode === 'Monat' ? Array.from({ length: 42 }, (_, index) => shiftDay(gridStart, index)) :
    mode === 'Woche' ? Array.from({ length: 7 }, (_, index) => shiftDay(start, index)) : [];
  const visibleEvents = eventsOn(selected);
  const canStepBack = Number(selected.slice(0, 4)) > 1 || selected > '0001-01-07';
  const canStepForward = Number(selected.slice(0, 4)) < 9998;
  return <>
    <section className="panel calendar"><h1>Kalender</h1>
      <div className="segmented" aria-label="Kalenderansicht">{modes.map(item => <button key={item} type="button"
        aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</button>)}</div>
      <div className="toolbar">
        <button onClick={() => step(-1)} disabled={!canStepBack} aria-label="Vorheriger Zeitraum">‹</button>
        <h2 aria-live="polite">{title}</h2>
        <button onClick={() => step(1)} disabled={!canStepForward} aria-label="Nächster Zeitraum">›</button>
        <button onClick={() => setSelected(current)}>Heute</button>
      </div>
      {gridDays.length > 0 && <div className="month-grid">
        {['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map(weekday => <div className="weekday" key={weekday}>{weekday}</div>)}
        {gridDays.map(day => {
          const items = day < start || day >= end ? [] : eventsOn(day);
          return <button type="button" key={day}
          className={annualHolidays[day] ? 'holiday' : ''}
          data-outside={day < start || day >= end}
          aria-pressed={day === selected} aria-current={day === current ? 'date' : undefined}
          aria-label={[displayDay(day), annualHolidays[day], items.length > 0 && (items.length === 1 ? '1 Termin' : items.length + ' Termine')].filter(Boolean).join(', ')}
          onClick={() => setSelected(day)}>
          <span>{Number(day.slice(-2))}</span>
          <CalendarMarkers items={items} categoriesById={categoriesById} />
        </button>;
        })}
      </div>}
      {mode === 'Jahr' && <div className="year-grid">{Array.from({ length: 12 }, (_, index) => {
        const month = shiftMonth(start, index);
        const nextMonth = shiftMonth(month, 1);
        const amount = events.filter(event => event.event_date < nextMonth && lastDays.get(event.id) >= month).length;
        return <button key={month} onClick={() => { setSelected(month); setMode('Monat'); }}>{displayMonth(month)} <small>{amount}</small></button>;
      })}</div>}
      {annualHolidays[selected] && <p className="holiday-name">{annualHolidays[selected]}</p>}
      {Object.entries(annualHolidays).some(([day]) => day >= start && day < end) &&
        <details className="install"><summary>Feiertage im Zeitraum</summary><ul className="holiday-list">
          {Object.entries(annualHolidays).filter(([day]) => day >= start && day < end).sort(([a], [b]) => a.localeCompare(b))
            .map(([day, name]) => <li key={day}>{numericDay(day)} · {name}</li>)}</ul></details>}
    </section>
    <section className="panel">
      <h2>{displayDay(selected)}</h2>
      {!loading && !visibleEvents.length && <p className="muted">Für diesen Tag sind keine Termine eingetragen.</p>}
      <ul className="event-list">{visibleEvents.map(event => <li key={event.id}>
        <InlineEvent event={event} category={categoriesById.get(event.category_id)} account={account}
          pending={pending} perform={perform} reload={reload} revision={revision} vote={vote}
          manage={mayManage(event) ? () => openEvent(event.id, event) : null} />
      </li>)}</ul>
    </section>
  </>;
}

function eventEndDate(event) {
  return event.end_date || (
    event.end_time < event.start_time ? shiftDay(event.event_date, 1) : event.event_date
  );
}

function EventForm({ event, day, categories, teams, onSave, onCancel, pending }) {
  const [categoryId, setCategoryId] = useState(event?.category_id ?? categories[0]?.id ?? '');
  const [teamId, setTeamId] = useState(event?.team_id ?? '');
  const league = categories.some(category => category.id === categoryId && category.captain_editable);
  const [startDate, setStartDate] = useState(event?.event_date || day);
  const [endDate, setEndDate] = useState(event ? eventEndDate(event) : day);
  const [error, setError] = useState('');
  return <form onSubmit={submit => {
    submit.preventDefault();
    const data = Object.fromEntries(new FormData(submit.currentTarget));
    if (data.end_date === data.event_date && data.end_time <= data.start_time) {
      setError('Die Endzeit muss nach dem Beginn liegen. Wähle bei einem Termin über Mitternacht den Folgetag als Bis-Datum.');
      return;
    }
    setError('');
    onSave({ ...data, id: event?.id, team_id: league ? teamId : null });
  }}>
    <label>Titel<input name="title" defaultValue={event?.title} maxLength={160} required autoFocus /></label>
    <label>Kategorie<select name="category_id" value={categoryId} required
      onChange={change => {
        setCategoryId(change.target.value);
        setError('');
      }}>
      <option value="" disabled>Kategorie auswählen</option>
      {categories.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}
    </select></label>
    {league && <label>Mannschaft<select name="team_id" value={teamId} required
      onChange={change => setTeamId(change.target.value)}>
      <option value="">Mannschaft auswählen</option>
      {teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}
    </select></label>}
    {league && !teams.length && <p className="muted hint">Für dein Konto ist derzeit keine Mannschaft für Ligaspiele verfügbar.</p>}
    <div className="columns">
      <label>Von-Datum<input name="event_date" type="date" value={startDate} required
        onChange={change => {
          const nextDate = change.target.value;
          if (endDate === startDate || (nextDate && endDate < nextDate)) setEndDate(nextDate);
          setStartDate(nextDate);
          setError('');
        }} /></label>
      <label>Bis-Datum<input name="end_date" type="date" value={endDate} min={startDate} required
        onChange={change => { setEndDate(change.target.value); setError(''); }} /></label>
    </div>
    <div className="columns"><label>Beginn<input name="start_time" type="time" defaultValue={event?.start_time.slice(0, 5) || '18:00'} required /></label>
      <label>Ende<input name="end_time" type="time" defaultValue={event?.end_time.slice(0, 5) || '20:00'} required /></label></div>
    {error && <p className="error" role="alert">{error}</p>}
    <label>Ort<input name="location" defaultValue={event?.location} maxLength={240} /></label>
    <label>Beschreibung<textarea name="description" rows={4} defaultValue={event?.description} maxLength={10000} /></label>
    <div className="buttons"><button className="primary" disabled={pending || !categories.length || (league && !teams.some(team => team.id === teamId))}>Termin speichern</button>
      <button type="button" onClick={onCancel}>Abbrechen</button></div>
  </form>;
}

function download(event) {
  const url = URL.createObjectURL(new Blob([calendarFile(event)], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'hypercane-termin.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PollForm({ poll, pending, submit, cancel }) {
  const existing = poll ? [...poll.poll_options].sort((a, b) => a.position - b.position) : [];
  const legacy = Boolean(poll && (poll.multiple_choice || existing.length !== 2));
  const hasVotes = poll?.totals.some(option => Number(option.votes) > 0) ?? false;
  const [options, setOptions] = useState(() => poll
    ? existing.map(item => item.label)
    : ['Ich bin dabei', 'Ich bin nicht dabei']);
  const [error, setError] = useState('');

  return <form onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const labels = options.map(option => option.trim());
    if (labels.some(label => !label) || new Set(labels.map(label => label.toLowerCase())).size !== labels.length) {
      setError('Bitte gib für jede Antwort einen eigenen Text ein.');
      return;
    }
    try {
      const closes = viennaInstant(data.get('closes'));
      setError('');
      submit({
        id: poll?.id,
        question: data.get('question'),
        multiple: legacy && poll.multiple_choice,
        closes,
        options: labels,
      });
    } catch (issue) { setError(issue.message); }
  }}>
    <label>Frage<input name="question" defaultValue={poll?.question} maxLength={500} required /></label>
    {options.map((option, index) => <label key={index}>Antwort {index + 1}
      <input required maxLength={240} value={option} readOnly={legacy || hasVotes}
        onChange={event => setOptions(previous => previous.map((other, idx) =>
          idx === index ? event.target.value : other))} />
    </label>)}
    {legacy ? <p className="muted hint">Diese bestehende Umfrage behält ihre bisherigen Antworten und ihren Auswahlmodus.</p>
      : hasVotes && <p className="muted hint">Es wurde bereits abgestimmt. Die Antworttexte bleiben daher fest.</p>}
    <label>Ablaufdatum und Uhrzeit (Wien)<input name="closes" type="datetime-local"
      defaultValue={poll ? localDateTime(poll.closes_at) : shiftDay(today(), 1) + 'T20:00'} required /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="buttons"><button className="primary" disabled={pending}>Umfrage speichern</button>
      <button type="button" onClick={cancel}>Abbrechen</button></div>
  </form>;
}

function Poll({ poll, admin, pending, perform, reload, edit, eventPoll }) {
  const [selected, setSelected] = useState(poll.selected);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const closed = poll.is_closed || Date.parse(poll.closes_at) <= now;
  const sorted = [...poll.poll_options].sort((a, b) => a.position - b.position);
  return <article className="subpanel"><h3>{poll.question}</h3>
    <p className="muted">{closed ? 'Abstimmung beendet am ' : 'Abstimmung bis '}{displayInstant(closed && poll.closed_at ? poll.closed_at : poll.closes_at)}</p>
    <form onSubmit={event => { event.preventDefault(); perform('vote', { id: poll.id, options: selected }, reload); }}>
      <fieldset disabled={closed || pending}><legend>{poll.multiple_choice ? 'Mehrere Antworten möglich' : 'Eine Antwort möglich'}</legend>
        {sorted.map(option => <label className="check" key={option.id}>
          <input type={poll.multiple_choice ? 'checkbox' : 'radio'} name={poll.id} checked={selected.includes(option.id)}
            onChange={event => setSelected(poll.multiple_choice ? event.target.checked
              ? [...selected, option.id] : selected.filter(id => id !== option.id) : [option.id])} />
          <span>{option.label} · {poll.totals.find(item => item.option_id === option.id)?.votes ?? 0}</span></label>)}
      </fieldset>
      {!closed && <div className="buttons"><button className="primary" disabled={pending || !selected.length}>Abstimmen</button>
        {poll.selected.length > 0 && <button type="button" disabled={pending} onClick={() => perform('vote', { id: poll.id, options: [] }, reload)}>Stimme zurückziehen</button>}</div>}
    </form>
    {admin && <div className="buttons">
      {eventPoll && (poll.show_on_calendar || (!poll.multiple_choice && sorted.length === 2)) &&
        <button type="button" disabled={pending} aria-pressed={Boolean(poll.show_on_calendar)}
          onClick={() => perform('poll-calendar', { id: poll.id, enabled: !poll.show_on_calendar }, reload)}>
          {poll.show_on_calendar ? 'Von der Startseite entfernen' : 'Auf der Startseite anzeigen'}
        </button>}
      {!closed && <><button disabled={pending} onClick={() => edit(poll)}>Umfrage bearbeiten</button>
        <button disabled={pending} onClick={() => perform('poll-close', { id: poll.id }, reload)}>Umfrage schließen</button></>}
      <button className="danger" disabled={pending} onClick={() => {
        if (confirm('Umfrage und alle Stimmen endgültig löschen?')) perform('poll-delete', { id: poll.id }, reload);
      }}>Umfrage löschen</button>
    </div>}
  </article>;
}

const posterMaxBytes = 600_000;

async function preparePoster(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) &&
      (file.type || !/\.(?:png|jpe?g|webp)$/i.test(file.name))) {
    throw new Error('Bitte wähle ein PNG-, JPEG- oder WebP-Bild.');
  }
  const original = URL.createObjectURL(file);
  const image = new Image();
  image.src = original;

  try {
    try { await image.decode(); } catch { throw new Error('Das Bild konnte nicht geöffnet werden.'); }
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (!longest) throw new Error('Das Bild konnte nicht geöffnet werden.');
    const header = new Uint8Array(await file.slice(0, 21).arrayBuffer());
    const magic = String.fromCharCode(...header.slice(8, 12));
    const animated = String.fromCharCode(...header.slice(12, 16)) === 'VP8X' && (header[20] & 2);
    if (magic === 'WEBP' && !animated && file.size <= posterMaxBytes && longest <= 2000) return file;

    let scale = Math.min(1, 2000 / longest);
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Die Bildumwandlung ist in diesem Browser nicht verfügbar.');
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.77, 0.68]) {
        const result = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (result?.type !== 'image/webp') {
          throw new Error('Dieser Browser kann keine WebP-Dateien erstellen. Wähle eine fertige WebP-Datei oder verwende einen anderen Browser.');
        }
        if (result.size <= posterMaxBytes) return result;
      }
      scale *= 0.8;
    }
    throw new Error('Das Bild lässt sich nicht auf 600 KB verkleinern. Bitte wähle ein kleineres Bild.');
  } finally {
    URL.revokeObjectURL(original);
  }
}

function PosterUpload({ eventId, pending, perform, reload }) {
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState(null);
  const [preview, setPreview] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!photo) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  return <div className="subpanel">
    {saved && <p role="status">Plakat wurde hinzugefügt.</p>}
    {open ? <form onSubmit={submit => {
      submit.preventDefault();
      if (!photo || preparing || pending) return;
      const title = new FormData(submit.currentTarget).get('title');
      const data = new FormData();
      data.set('event_id', eventId);
      data.set('title', title);
      data.set('file', photo, 'plakat.webp');
      perform('poster-upload', data, async () => {
        setOpen(false);
        setPhoto(null);
        setSaved(true);
        await reload();
      });
    }}>
      <label>Plakattitel<input name="title" maxLength={160} required /></label>
      <label>Bild auswählen<input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
        disabled={pending || preparing} onChange={async event => {
          const file = event.target.files?.[0];
          setError('');
          setPhoto(null);
          if (!file) return;
          setPreparing(true);
          try { setPhoto(await preparePoster(file)); }
          catch (problem) { setError(problem.message); }
          finally { setPreparing(false); }
        }} /></label>
      <p className="muted hint">PNG, JPEG oder WebP. Gespeichert wird WebP mit höchstens 600 KB.</p>
      {preparing && <p role="status">Bild wird vorbereitet …</p>}
      {error && <p role="alert" className="error">{error}</p>}
      {photo && preview && <figure style={{ margin: 0 }}>
        <img src={preview} alt="Vorschau des Plakats" style={{ maxWidth: '100%', maxHeight: '18rem', objectFit: 'contain' }} />
        <figcaption>{Math.ceil(photo.size / 1000)} KB · WebP</figcaption>
      </figure>}
      <div className="buttons">
        <button className="primary" disabled={!photo || pending || preparing}>Plakat hochladen</button>
        <button type="button" disabled={pending || preparing} onClick={() => {
          setOpen(false); setPhoto(null); setError('');
        }}>Abbrechen</button>
      </div>
    </form> : <button type="button" disabled={pending} onClick={() => {
      setSaved(false); setOpen(true);
    }}>Plakat hinzufügen</button>}
  </div>;
}

function PosterViewer({ file, close }) {
  const dialog = useRef(null);
  const viewport = useRef(null);
  const pointers = useRef(new Map());
  const anchor = useRef(null);
  const scale = useRef(1);
  const imageSize = useRef(null);
  const [fittedSize, setFittedSize] = useState(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, []);

  function fitImage() {
    const surface = viewport.current;
    const natural = imageSize.current;
    if (!natural || !surface.clientWidth || !surface.clientHeight) return;
    const ratio = Math.min(surface.clientWidth / natural.width, surface.clientHeight / natural.height);
    setFittedSize({ width: natural.width * ratio, height: natural.height * ratio });
  }

  useEffect(() => {
    const surface = viewport.current;
    const observer = new ResizeObserver(fitImage);
    observer.observe(surface);
    return () => observer.disconnect();
  }, []);

  function changeZoom(factor, clientX, clientY) {
    const surface = viewport.current;
    const rect = surface.getBoundingClientRect();
    const x = clientX === undefined ? rect.width / 2 : clientX - rect.left;
    const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    const previous = scale.current;
    const next = Math.max(1, Math.min(4, previous * factor));
    if (next === previous) return;
    const natural = imageSize.current;
    if (!natural) return;
    const fit = Math.min(surface.clientWidth / natural.width, surface.clientHeight / natural.height);
    const origin = (viewportSide, imageSide, zoomLevel) => Math.max(0, (viewportSide - imageSide * fit * zoomLevel) / 2);
    function scrollAfter(scroll, point, viewportSide, imageSide) {
      return (scroll + point - origin(viewportSide, imageSide, previous)) * next / previous
        + origin(viewportSide, imageSide, next) - point;
    }
    anchor.current = {
      left: scrollAfter(surface.scrollLeft, x, surface.clientWidth, natural.width),
      top: scrollAfter(surface.scrollTop, y, surface.clientHeight, natural.height),
    };
    scale.current = next;
    setZoom(next);
  }

  useLayoutEffect(() => {
    if (anchor.current) {
      viewport.current.scrollTo(anchor.current);
      anchor.current = null;
    }
  }, [zoom]);

  useEffect(() => {
    const surface = viewport.current;
    function wheel(event) {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 80 : 1);
      changeZoom(Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.003), event.clientX, event.clientY);
    }
    surface.addEventListener('wheel', wheel, { passive: false });
    return () => surface.removeEventListener('wheel', wheel);
  }, []);

  function removePointer(event) {
    pointers.current.delete(event.pointerId);
  }

  return <dialog ref={dialog} onClose={close} aria-label={file.title} style={{
    width: 'min(96vw, 75rem)', maxWidth: 'none', height: '92dvh', maxHeight: 'none',
    padding: '0.65rem', border: '1px solid #c9d6db', borderRadius: '0.75rem',
  }}>
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: '0.5rem' }}>
      <div className="buttons">
        <button type="button" autoFocus onClick={close}>Schließen</button>
        <button type="button" aria-label="Verkleinern" disabled={zoom <= 1} onClick={() => changeZoom(1 / 1.4)}>−</button>
        <button type="button" aria-label="Vergrößern" disabled={zoom >= 4} onClick={() => changeZoom(1.4)}>＋</button>
        <button type="button" aria-label="Zoom zurücksetzen" disabled={zoom === 1} onClick={() => changeZoom(0)}>{Math.round(zoom * 100)} %</button>
      </div>
      <div ref={viewport} style={{
        overflow: 'auto', minHeight: 0, flex: 1, touchAction: 'none', overscrollBehavior: 'contain', background: '#182b3b',
        cursor: zoom > 1 ? 'grab' : 'default',
      }} onPointerDown={event => {
        if (event.button !== 0 || pointers.current.size >= 2) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      }} onPointerMove={event => {
        const current = pointers.current;
        const previous = current.get(event.pointerId);
        if (!previous) return;
        const next = { x: event.clientX, y: event.clientY };
        current.set(event.pointerId, next);
        if (current.size === 2) {
          const other = [...current.entries()].find(([id]) => id !== event.pointerId)[1];
          const distanceBefore = Math.hypot(previous.x - other.x, previous.y - other.y);
          const distanceAfter = Math.hypot(next.x - other.x, next.y - other.y);
          if (distanceBefore > 0) changeZoom(distanceAfter / distanceBefore, (next.x + other.x) / 2, (next.y + other.y) / 2);
        } else if (scale.current > 1) {
          event.currentTarget.scrollBy(previous.x - next.x, previous.y - next.y);
        }
      }} onPointerUp={removePointer} onPointerCancel={removePointer} onLostPointerCapture={removePointer}>
        <div style={{
          display: 'grid', placeItems: 'center', minWidth: '100%', minHeight: '100%',
          width: fittedSize ? fittedSize.width * zoom : '100%',
          height: fittedSize ? fittedSize.height * zoom : '100%',
        }}>
          <img src={'/api/attachment?id=' + file.id} alt={file.title} draggable={false} onLoad={event => {
            const image = event.currentTarget;
            imageSize.current = { width: image.naturalWidth, height: image.naturalHeight };
            fitImage();
          }} style={{
            display: 'block', maxWidth: 'none', userSelect: 'none', objectFit: 'contain',
            width: fittedSize ? fittedSize.width * zoom : '100%',
            height: fittedSize ? fittedSize.height * zoom : '100%',
          }} />
        </div>
      </div>
    </div>
  </dialog>;
}

function Extras({ content, account, pending, perform, reload, event, date, readOnly = false }) {
  const [editing, setEditing] = useState(null);
  const [poster, setPoster] = useState(null);
  const admin = !readOnly && isAdmin(account);
  if (!admin && !content.polls.length && !content.files.length) return null;
  return <section className="panel" aria-label="Umfragen und Plakate">
    {!content.polls.length && !content.files.length && <p className="muted">Für diese Auswahl gibt es keine Umfragen oder Plakate.</p>}
    {content.files.length > 0 && <ul className="files">{content.files.map(file => {
      const href = '/api/attachment?id=' + file.id;
      return <li key={file.id}>{file.extension === 'pdf'
        ? <a href={href} target="_blank" rel="noreferrer">PDF laden · {file.title}</a>
        : <button type="button" onClick={() => setPoster(file)}
          aria-label={'Plakat öffnen: ' + file.title}
          style={{
            display: 'inline-flex', verticalAlign: 'top', maxWidth: '100%', padding: 0,
            border: 0, background: 'transparent', cursor: 'zoom-in',
          }}>
          <img src={href} alt="" loading="lazy" style={{
            width: 'auto', height: 'auto', borderRadius: 'inherit',
            boxShadow: 'inset 0 0 0 1px #c9d6db, 0 0 0 1px #c9d6db',
          }} />
        </button>}</li>;
    })}</ul>}
    {poster && <PosterViewer file={poster} close={() => setPoster(null)} />}
    {!readOnly && event && account.role === 'super_admin' && <PosterUpload eventId={event} pending={pending}
      perform={perform} reload={reload} />}
    {content.polls.map(poll => <Poll key={poll.id + ':' + poll.selected.join(',')} poll={poll} admin={admin} pending={pending}
      perform={perform} reload={reload} edit={setEditing} eventPoll={Boolean(event)} />)}
    {admin && (editing ? <PollForm key={editing.id || 'new'} poll={editing.id ? editing : null} pending={pending}
      cancel={() => setEditing(null)} submit={values => perform('poll-save', { ...values, event, date }, async () => {
        setEditing(null); await reload();
      })} /> : <button disabled={pending} onClick={() => setEditing({})}>Umfrage erstellen</button>)}
  </section>;
}

function ParticipationList({ labels, attendees, names }) {
  return <ul className="participants">{Object.entries(labels).map(([key, label]) => {
    const group = attendees.filter(person => person.response === key);
    return <li key={key}><strong>{label} ({group.length})</strong>
      {group.length > 0 && <div>{group.map(person => names[person.member_id] || 'Vereinsmitglied').join(', ')}</div>}
    </li>;
  })}</ul>;
}

function LeagueParticipation({ league, event, account, admin, pending, attendees, names, perform, reload }) {
  const [now, setNow] = useState(Date.now);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const open = now < Date.parse(league.closesAt);
  const answer = attendees.find(person => person.member_id === account.member_id)?.response;
  const labels = { going: league.yes, declined: league.no };
  const displayLabels = attendees.some(person => person.response === 'maybe')
    ? { ...labels, maybe: rsvp.maybe } : labels;

  return <section className="panel">
    <h2>Teilnahme am Ligaspiel</h2>
    {league.teamName && <p><strong>Mannschaft</strong> {league.teamName}</p>}
    <p>{open ? 'Antwort möglich bis ' : 'Teilnahmefrist beendet am '}{displayInstant(league.closesAt)}</p>
    {open && league.mayRespond && <div className="buttons">
      {Object.entries(labels).map(([key, label]) => <button key={key} type="button"
        aria-pressed={answer === key} disabled={pending}
        onClick={() => answer === key
          ? perform('rsvp-withdraw', { id: event.id }, reload)
          : perform('rsvp', { id: event.id, value: key }, reload)}>{label}</button>)}
    </div>}
    {open && !league.mayRespond && <p className="muted">Antworten können die Mitglieder der zugeordneten Mannschaft.</p>}
    {answer && <p className="muted">Deine Auswahl: {displayLabels[answer]}</p>}
    <ParticipationList labels={displayLabels} attendees={attendees} names={names} />
    {admin && open && <div className="subpanel">
      {editing ? <form onSubmit={submit => {
        submit.preventDefault();
        const data = new FormData(submit.currentTarget);
        try {
          const closesAt = data.get('closes') ? viennaInstant(data.get('closes')) : null;
          setError('');
          perform('league-rsvp-settings', { id: event.id, yes: data.get('yes'), no: data.get('no'), closesAt }, async () => {
            setEditing(false);
            await reload();
          });
        } catch (problem) { setError(problem.message); }
      }}>
        <label>Text für Zusage<input name="yes" defaultValue={league.yes} maxLength={80} required /></label>
        <label>Text für Absage<input name="no" defaultValue={league.no} maxLength={80} required /></label>
        <label>Frühere Teilnahmefrist (Wien)<input name="closes" type="datetime-local"
          defaultValue={event.league_rsvp_deadline ? localDateTime(event.league_rsvp_deadline) : ''}
          max={localDateTime(event.starts_at)} /></label>
        <p className="muted hint">Lass das Feld leer, wenn die Frist bis zum Spielbeginn laufen soll.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="buttons"><button className="primary" disabled={pending}>Teilnahmeoptionen speichern</button>
          <button type="button" disabled={pending} onClick={() => { setEditing(false); setError(''); }}>Abbrechen</button></div>
      </form> : <button type="button" disabled={pending} onClick={() => setEditing(true)}>Teilnahmeoptionen bearbeiten</button>}
    </div>}
  </section>;
}

function isAdmin(account) {
  return account?.role === 'super_admin' || account?.role === 'co_admin';
}

function useCalendarContent(action, eventId, revision) {
  const [result, setResult] = useState({ data: null, error: '' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setResult(previous => ({ ...previous, error: '' }));
    api(action, undefined, eventId ? { id: eventId } : undefined)
      .then(data => { if (active) setResult({ data, error: '' }); })
      .catch(error => { if (active) setResult(previous => ({ ...previous, error: error.message })); });
    return () => { active = false; };
  }, [action, eventId, revision, attempt]);
  return { ...result, retry: () => setAttempt(value => value + 1) };
}

function InlineEvent({ event, category, account, pending, perform, reload, revision, vote, manage }) {
  const { data, error, retry } = useCalendarContent('detail', event.id, revision);
  return <article className="subpanel">
    <EventSummary event={event} heading="h3" />
    {category && <p className="category"><span className="dot" style={{ background: category.color }} />{category.name}</p>}
    {event.calendarPoll && <CalendarPoll key={event.calendarPoll.id} poll={event.calendarPoll} pending={pending} vote={vote} />}
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={retry}>Erneut laden</button></div>
      : !data && <p className="muted" role="status">Weitere Termininfos werden geladen …</p>}
    {data && <>
      {data.leagueParticipation
        ? <LeagueParticipation league={data.leagueParticipation} event={data.event} account={account} admin={false}
          pending={pending} attendees={data.attendees} names={data.names} perform={perform} reload={reload} />
        : data.attendees.length > 0 && <section><h4>Bisherige Teilnahme</h4>
          <ParticipationList labels={rsvp} attendees={data.attendees} names={data.names} />
        </section>}
      <Extras content={{ ...data, polls: data.polls.filter(poll => poll.id !== event.calendarPoll?.id) }}
        account={account} pending={pending} perform={perform} reload={reload} event={event.id} readOnly />
    </>}
    {manage && <button type="button" onClick={manage}>Termin verwalten</button>}
  </article>;
}

function TeamDirectory({ revision, goBack }) {
  const { data: teams, error, retry } = useCalendarContent('team-directory', null, revision);
  return <>
    <button type="button" className="back" onClick={goBack}>‹ Zurück zum Kalender</button>
    <section className="panel" aria-labelledby="team-directory-title">
      <h1 id="team-directory-title">Mannschaften</h1>
      {error ? <div role="alert">
        <p>Die Mannschaften konnten nicht geladen werden.</p>
        <button type="button" onClick={retry}>Erneut laden</button>
      </div> : !teams ? <p role="status">Mannschaften werden geladen …</p>
        : teams.length === 0 && <p>Es sind noch keine Mannschaften eingetragen.</p>}
      {teams?.map(team => <article key={team.id} className="subpanel">
        <h2>{team.name}</h2>
        <p><strong>Kapitän</strong> · {team.captain ?? 'Nicht besetzt'}</p>
        <p><strong>Stellvertretung</strong> · {team.deputy ?? 'Nicht besetzt'}</p>
        <h3>Spieler ({team.players.length})</h3>
        {team.players.length > 0
          ? <ul>{team.players.map(player => <li key={player.id}>{player.name}</li>)}</ul>
          : <p className="muted">Noch keine Spieler zugeordnet.</p>}
      </article>)}
    </section>
  </>;
}

function UpcomingEvents({ revision, openEvent }) {
  const { data, error, retry } = useCalendarContent('upcoming-events', null, revision);
  return <section className="panel"><h1>Kommende Termine</h1>
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={retry}>Erneut laden</button></div>
      : !data && <p role="status">Termine werden geladen …</p>}
    {data?.length === 0 && <p className="muted">Es sind keine kommenden Termine eingetragen.</p>}
    {data?.length > 0 && <ul className="event-list">{data.map(event => <li key={event.id}>
      <button type="button" className="event-card" onClick={() => openEvent(event.id, event)}>
        <span><strong>{event.title}</strong><span>{numericDay(event.event_date)} · {event.start_time.slice(0, 5)} Uhr
          {eventEndDate(event) !== event.event_date && ' bis ' + numericDay(eventEndDate(event))}
          {event.location && ' · ' + event.location}</span></span>
      </button>
    </li>)}</ul>}
  </section>;
}

function EventSummary({ event, heading: Heading = 'h1' }) {
  return <>
      <Heading>{event.title}</Heading>
      <p>{displayDay(event.event_date)} · {event.start_time.slice(0, 5)}{eventEndDate(event) === event.event_date
        ? '–' + event.end_time.slice(0, 5) + ' Uhr'
        : ' Uhr bis ' + numericDay(eventEndDate(event)) + ' · ' + event.end_time.slice(0, 5) + ' Uhr'}</p>
      {event.location && <p><strong>Ort</strong> {event.location}</p>}
      {event.description && <p className="prose">{event.description}</p>}
  </>;
}

function Detail({ detail, account, mayEditLeague, pending, perform, reload, edit, goBack, fromUpcoming }) {
  const { event, attendees, names, leagueParticipation } = detail;
  const admin = account.role !== 'member';
  const mayEdit = admin || mayEditLeague;
  const mayDelete = admin || (mayEditLeague && event.created_by === account.member_id);
  return <>
    <button className="back" onClick={goBack}>{fromUpcoming ? '‹ Zurück zu den Terminen' : '‹ Zurück zum Kalender'}</button>
    <section className="panel">
      <EventSummary event={event} />
      <div className="buttons"><button onClick={() => download(event)}>Für meinen Kalender herunterladen</button>
        {mayEdit && <button onClick={() => edit(event)}>Termin bearbeiten</button>}
        {mayDelete && <button disabled={pending} className="danger" onClick={() => {
          if (confirm('Diesen Termin endgültig löschen?')) perform('event-delete', { id: event.id }, goBack);
        }}>Termin löschen</button>}</div>
    </section>
    {leagueParticipation
      ? <LeagueParticipation league={leagueParticipation} event={event} account={account} admin={admin}
        pending={pending} attendees={attendees} names={names} perform={perform} reload={reload} />
      : attendees.length > 0 && <section className="panel"><h2>Bisherige Teilnahme</h2>
        <ParticipationList labels={rsvp} attendees={attendees} names={names} />
      </section>}
    <Extras content={detail} account={account} pending={pending} perform={perform} reload={reload} event={event.id} />
  </>;
}

export function ClubApp() {
  const [settings, setSettings] = useState(initialSettings);
  const [account, setAccount] = useState(undefined);
  const [tab, setTab] = useState('Kalender');
  const [selected, setSelected] = useState(today);
  const [mode, setMode] = useState('Monat');
  const [start, end] = period(selected, mode);
  const [events, setEvents] = useState([]);
  const [categories, setCategories] = useState([]);
  const [teams, setTeams] = useState([]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState(null);
  const [openingEvent, setOpeningEvent] = useState(null);
  const [form, setForm] = useState(null);
  const [daily, setDaily] = useState(null);
  const [revision, setRevision] = useState(0);
  const [accountError, setAccountError] = useState(false);
  const mainRef = useRef(null);
  const detailRequest = useRef(0);
  const previousEventRange = useRef(null);

  const updateAccount = async () => setAccount(await api('account'));
  function handleError(problem) {
    if (problem.status === 401) {
      detailRequest.current++;
      setAccount(null); setEvents([]); setDetail(null); setOpeningEvent(null); setForm(null); setDaily(null);
    }
    setError(problem.message);
  }

  async function checkInitialAccount() {
    setAccountError(false);
    try {
      await updateAccount();
    } catch (problem) {
      if (problem.status === 401) setAccount(null);
      else setAccountError(true);
    }
  }

  useEffect(() => {
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
    api('settings').then(setSettings).catch(handleError);
    checkInitialAccount();
  }, []);

  useEffect(() => {
    let current = true;
    async function recheck() {
      if (document.visibilityState !== 'visible') return;
      if (account === undefined && accountError) {
        await checkInitialAccount();
      } else if (account) {
        try {
          const latest = await api('account');
          if (!current) return;
          setAccount(latest);
          if (latest.privacy_accepted_at) {
            const updatedTeams = await api('event-team-options');
            if (current) setTeams(updatedTeams);
          }
        } catch (problem) {
          if (current) handleError(problem);
        }
      }
    }
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('online', recheck);
    return () => {
      current = false;
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('online', recheck);
    };
  }, [account?.member_id, accountError, account === undefined]);

  const member = account?.member_id;
  const privacy = account?.privacy_accepted_at;

  useEffect(() => {
    if (!member || !privacy) return;
    let active = true;
    api('categories').then(data => { if (active) setCategories(data); }).catch(problem => { if (active) handleError(problem); });
    api('event-team-options').then(data => { if (active) setTeams(data); }).catch(problem => { if (active) handleError(problem); });
    return () => { active = false; };
  }, [member, privacy, revision]);

  useEffect(() => {
    if (!member || !privacy) return;
    let active = true;
    setLoading(true);
    const range = JSON.stringify([member, start, end]);
    if (previousEventRange.current !== range) setEvents([]);
    previousEventRange.current = range;
    api('events', undefined, { start, end }).then(data => { if (active) setEvents(data); })
      .catch(problem => { if (active) handleError(problem); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [member, privacy, start, end, revision]);

  useEffect(() => {
    if (!member || !privacy || tab !== 'Kalender') return;
    let active = true;
    setDaily(null);
    api('day', undefined, { date: selected }).then(data => { if (active) setDaily(data); })
      .catch(problem => { if (active) handleError(problem); });
    return () => { active = false; };
  }, [member, privacy, tab, selected, revision]);

  function back() {
    detailRequest.current++;
    setDetail(null); setOpeningEvent(null); setForm(null);
    setRevision(value => value + 1);
    mainRef.current?.focus();
  }

  async function openEvent(id, preview) {
    const request = ++detailRequest.current;
    if (preview) {
      setError('');
      setOpeningEvent(preview);
      mainRef.current?.focus();
    }
    try {
      const result = await api('detail', undefined, { id });
      if (request !== detailRequest.current) return;
      setDetail(result);
      setOpeningEvent(null);
      setForm(null);
      if (!preview) mainRef.current?.focus();
    } catch (problem) {
      if (request !== detailRequest.current) return;
      setOpeningEvent(null);
      handleError(problem);
    }
  }

  async function perform(action, data, then) {
    if (pending) return;
    setPending(true);
    setError('');
    try {
      if (action === 'logout') await withSessionLock(() => api(action, data, null, false));
      else await api(action, data);
      if (then) await then();
    }
    catch (problem) { handleError(problem); }
    finally { setPending(false); }
  }

  const admin = isAdmin(account);
  const nav = ['Kalender', 'Termine', ...(admin ? ['Verwaltung'] : [])];
  const eventCategories = admin ? categories : categories.filter(category => category.captain_editable);
  const canCreate = admin || (teams.length > 0 && eventCategories.length > 0);
  const canEditLeague = event => teams.some(team => team.id === event.team_id) &&
    categories.some(category => category.id === event.category_id && category.captain_editable);
  const mayEditLeague = Boolean(detail && canEditLeague(detail.event));
  const reload = () => setRevision(value => value + 1);
  return <>
    <a className="skip" href="#main">Zum Inhalt</a>
    <header><div className="header-inner"><Brand settings={settings} />
      {account && <button className="sign-out" disabled={pending} onClick={() => perform('logout', {}, () => {
        back(); setAccount(null); setEvents([]); setDaily(null); setTeams([]); setTab('Kalender');
      })}>Abmelden</button>}</div></header>
    <main id="main" ref={mainRef} tabIndex={-1}>
      {error && <p className="error" role="alert">{error}</p>}
      {account === undefined ? (accountError ? <section className="panel">
        <p role="alert">Die Anmeldung konnte gerade nicht geprüft werden.</p>
        <button type="button" onClick={checkInitialAccount}>Erneut versuchen</button>
      </section> : <p role="status">Vereinskalender wird geladen …</p>) :
        account === null ? <Login settings={settings} onLogin={async () => { setError(''); await updateAccount(); }} /> :
        !privacy ? <section className="panel"><h1>Datenschutzhinweis</h1><PrivacyText settings={settings} />
          <button className="primary" disabled={pending || !settings.privacy_notice}
            onClick={() => perform('privacy', {}, updateAccount)}>Ich habe den Datenschutzhinweis zur Kenntnis genommen</button></section> :
        <>
          {form ? <section className="panel"><h1>{form.id ? 'Termin bearbeiten' : 'Termin erstellen'}</h1>
            <EventForm event={form.id ? form : null} day={selected} categories={eventCategories} teams={teams} pending={pending}
              onCancel={() => setForm(null)} onSave={values => perform('event-save', values, async () => {
                setSelected(values.event_date); setRevision(value => value + 1); setForm(null);
                if (values.id) await openEvent(values.id);
              })} /></section> :
          openingEvent ? <>
            <button type="button" className="back" onClick={back}>{tab === 'Termine' ? '‹ Zurück zu den Terminen' : '‹ Zurück zum Kalender'}</button>
            <section className="panel"><EventSummary event={openingEvent} /></section>
            <p className="muted" role="status">Termindetails werden geladen …</p>
          </> :
          detail ? <Detail key={detail.event.id} detail={detail} account={account} mayEditLeague={mayEditLeague} pending={pending} perform={perform}
            reload={() => openEvent(detail.event.id)} edit={setForm} goBack={back} fromUpcoming={tab === 'Termine'} /> :
          tab === 'Verwaltung' && admin ? <Administration account={account} settings={settings} categories={categories}
            busy={pending} perform={perform} api={api} newEvent={() => setForm({})} reload={async () => {
              setSettings(await api('settings')); setRevision(value => value + 1);
            }} /> :
          tab === 'Termine' ? <UpcomingEvents revision={revision} openEvent={openEvent} /> :
          tab === 'Mannschaften' ? <TeamDirectory revision={revision} goBack={() => {
            back(); setTab('Kalender'); setError('');
          }} /> :
          <>
            <div className="top-actions">
              <button type="button" onClick={() => { back(); setTab('Mannschaften'); setError(''); }}>Mannschaften</button>
              {canCreate && <button className="primary" onClick={() => {
              setError(''); setForm({});
            }}>{admin ? '+ Termin erstellen' : '+ Ligaspiel erstellen'}</button>}<Install /></div>
            {loading && <p className="muted" role="status">Termine werden geladen …</p>}
            <Calendar selected={selected} setSelected={setSelected} mode={mode} setMode={setMode} events={events}
              categories={categories} openEvent={openEvent} account={account} pending={pending || loading} loading={loading}
              mayManage={event => admin || canEditLeague(event)} perform={perform} reload={reload} revision={revision}
              vote={(id, options) => perform('vote', { id, options }, reload)} />
            {tab === 'Kalender' && daily && <Extras key={selected} content={daily} account={account} pending={pending}
              perform={perform} reload={() => setRevision(value => value + 1)} date={selected} />}
          </>}
        </>}
    </main>
    {privacy && <nav aria-label="Hauptnavigation">{nav.map(item => <button key={item} aria-current={tab === item ? 'page' : undefined}
      onClick={() => { back(); setTab(item); setError(''); }}>{item}</button>)}</nav>}
  </>;
}
