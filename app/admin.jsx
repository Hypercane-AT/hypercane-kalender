'use client';

import { useEffect, useState } from 'react';

function formData(event) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function MemberForm({ member, save, cancel, busy }) {
  const isPrimary = member?.role === 'super_admin';
  return <form onSubmit={event => save({
    ...formData(event), id: member?.id, ...(isPrimary ? {
      email: member.email, phone: member.phone, role: 'super_admin', status: 'active',
    } : {}),
  })}>
    <label>Name<input name="name" defaultValue={member?.name} maxLength={120} required /></label>
    <label>E-Mail<input type="email" name="email" defaultValue={member?.email} maxLength={254} required disabled={isPrimary} /></label>
    <label>Handynummer<input type="tel" name="phone" defaultValue={member?.phone} maxLength={64} required disabled={isPrimary} /></label>
    {!isPrimary && <><label>Rolle<select name="role" defaultValue={member?.role || 'member'}>
      <option value="member">Mitglied</option><option value="co_admin">Nebenadmin</option></select></label>
      <label>Zugang<select name="status" defaultValue={member?.status || 'active'}>
        <option value="active">Aktiv</option><option value="inactive">Gesperrt</option></select></label>
      {member && <p className="muted hint">Bei einer neuen E-Mail-Adresse oder Handynummer wird der Zugang gesperrt. Prüfe die Änderung und gib das Konto danach wieder frei.</p>}</>}
    <div className="buttons"><button className="primary" disabled={busy}>Mitglied speichern</button>
      <button type="button" onClick={cancel}>Abbrechen</button></div>
  </form>;
}

function TeamForm({ team, members, busy, save, cancel }) {
  const [captain, setCaptain] = useState(team.captain_id ?? '');
  const [deputy, setDeputy] = useState(team.deputy_captain_id ?? '');
  const [players, setPlayers] = useState(() => (team.team_members ?? []).map(item => item.member_id));
  const [search, setSearch] = useState('');
  const matching = members.filter(member =>
    member.id !== captain && member.id !== deputy &&
    member.name.toLocaleLowerCase('de-AT').includes(search.trim().toLocaleLowerCase('de-AT'))
  );
  const playerCount = players.filter(id => id !== captain && id !== deputy).length;
  const memberLabel = member => member.name + (member.status === 'active' ? '' : ' (gesperrt)');

  return <form onSubmit={event => {
    const data = formData(event);
    save({
      id: team.id ?? null,
      name: data.name,
      captain_id: captain || null,
      deputy_captain_id: deputy || null,
      player_ids: players.filter(id => id !== captain && id !== deputy),
    });
  }}>
    <label>Mannschaftsname<input name="name" defaultValue={team.name} maxLength={120} required /></label>
    <div className="columns">
      <label>Kapitän<select value={captain} onChange={event => setCaptain(event.target.value)}>
        <option value="">Noch nicht zugeteilt</option>
        {members.map(member => <option key={member.id} value={member.id} disabled={member.id === deputy}>
          {memberLabel(member)}
        </option>)}
      </select></label>
      <label>Stellvertreter<select value={deputy} onChange={event => setDeputy(event.target.value)}>
        <option value="">Noch nicht zugeteilt</option>
        {members.map(member => <option key={member.id} value={member.id} disabled={member.id === captain}>
          {memberLabel(member)}
        </option>)}
      </select></label>
    </div>
    <fieldset>
      <legend>Weitere Spieler ({playerCount} ausgewählt)</legend>
      <label>Mitglied suchen<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      {matching.length === 0 && <p className="muted">Keine passenden Mitglieder gefunden.</p>}
      {matching.map(member => <label className="check" key={member.id}>
        <input type="checkbox" checked={players.includes(member.id)} onChange={event => {
          const selected = event.target.checked;
          setPlayers(previous => selected ? [...previous, member.id] : previous.filter(id => id !== member.id));
        }} />
        {memberLabel(member)}
      </label>)}
    </fieldset>
    <div className="buttons">
      <button className="primary" disabled={busy}>Mannschaft speichern</button>
      <button type="button" disabled={busy} onClick={cancel}>Abbrechen</button>
    </div>
  </form>;
}

function TeamsAdministration({ members, busy, perform, api }) {
  const [teams, setTeams] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const names = new Map(members.map(member => [member.id, member.name]));

  async function loadTeams() {
    try {
      setTeams(await api('teams'));
      setError('');
    } catch (problem) {
      setError(problem.message);
    }
  }

  useEffect(() => { loadTeams(); }, [api]);

  return <section className="panel">
    <h2>Mannschaften</h2>
    {error && <div>
      <p className="error" role="alert">{error}</p>
      <button type="button" onClick={loadTeams}>Mannschaften erneut laden</button>
    </div>}
    {!teams && !error && <p role="status">Mannschaften werden geladen …</p>}
    {teams && (editing ? <TeamForm key={editing.id || 'new'} team={editing} members={members} busy={busy}
      cancel={() => setEditing(null)} save={data => perform('team-save', data, async () => {
        setEditing(null);
        await loadTeams();
      })} /> :
      <>
        <button type="button" disabled={busy} onClick={() => setEditing({})}>Mannschaft anlegen</button>
        {!teams.length && <p className="muted">Es gibt noch keine Mannschaften.</p>}
        <ul className="event-list">{teams.map(team => <li key={team.id}>
          <button type="button" className="event-card" disabled={busy} onClick={() => setEditing(team)}>
            <span><strong>{team.name}</strong>
              <span>Kapitän: {names.get(team.captain_id) || 'offen'}</span>
              <span>Stellvertreter: {names.get(team.deputy_captain_id) || 'offen'}</span>
              <span>Weitere Spieler: {team.team_members.length}</span>
            </span>
            <span>Bearbeiten</span>
          </button>
        </li>)}</ul>
      </>)}
  </section>;
}

export function Administration({ account, settings, categories, busy, perform, api, newEvent, reload }) {
  const primary = account.role === 'super_admin';
  const [members, setMembers] = useState(null);
  const [membersError, setMembersError] = useState('');
  const [editing, setEditing] = useState(null);
  const [category, setCategory] = useState(null);
  const loadMembers = async () => {
    try { setMembers(await api('members')); setMembersError(''); }
    catch (error) { setMembersError(error.message); }
  };
  useEffect(() => { if (primary) loadMembers(); }, [primary]);
  return <>
    <section className="panel"><h1>Verwaltung</h1>
      <p>Kommentare und Umfragen kannst du direkt beim jeweiligen Termin oder Kalendertag verwalten.</p>
      <button className="primary" onClick={newEvent}>Termin erstellen</button>
    </section>
    {primary && <>
      <section className="panel"><h2>Mitglieder</h2>
        {membersError && <p className="error" role="alert">{membersError}</p>}
        {editing ? <MemberForm key={editing.id || 'new'} member={editing.id ? editing : null} busy={busy}
          cancel={() => setEditing(null)} save={data => perform('member-save', data, async () => {
            setEditing(null); await loadMembers();
          })} /> :
          <><button onClick={() => setEditing({})}>Mitglied hinzufügen</button>
            <ul className="event-list">{(members ?? []).map(member => <li key={member.id}>
              <button className="event-card" onClick={() => setEditing(member)}>
                <span><strong>{member.name}</strong><span>{member.role === 'super_admin' ? 'Hauptadmin' :
                  member.role === 'co_admin' ? 'Nebenadmin' : 'Mitglied'} · {member.status === 'active' ? 'Aktiv' : 'Gesperrt'}</span></span>
                <span>Bearbeiten</span>
              </button></li>)}</ul></>}
      </section>
      {members && <TeamsAdministration members={members} busy={busy} perform={perform} api={api} />}
      <section className="panel"><h2>Kategorien</h2>
        {category ? <form key={category.id || 'new'} onSubmit={event => {
          perform('category-save', { ...formData(event), id: category.id }, async () => { setCategory(null); await reload(); });
        }}>
          <label>Name<input name="name" defaultValue={category.name} maxLength={80} required /></label>
          <label>Farbe<input name="color" type="color" defaultValue={category.color || '#006955'} /></label>
          <div className="buttons"><button className="primary" disabled={busy}>Kategorie speichern</button>
            <button type="button" onClick={() => setCategory(null)}>Abbrechen</button>
            {category.id && <button type="button" disabled={busy} className="danger" onClick={() => {
              if (confirm('Kategorie endgültig löschen?')) perform('category-delete', { id: category.id }, async () => {
                setCategory(null); await reload();
              });
            }}>Kategorie löschen</button>}</div>
        </form> : <><button onClick={() => setCategory({})}>Kategorie hinzufügen</button>
          <ul className="event-list">{categories.map(item => <li key={item.id}>
            <button className="event-card" onClick={() => setCategory(item)}><span><span className="dot" style={{ background: item.color }} /> {item.name}</span>Bearbeiten</button>
          </li>)}</ul></>}
      </section>
      <section className="panel"><h2>Vereinseinstellungen</h2>
        <form onSubmit={event => perform('settings-save', formData(event), reload)}>
          <label>Vereinsname<input name="club_name" defaultValue={settings.club_name} maxLength={120} required /></label>
          <label>Untertitel<input name="subtitle" defaultValue={settings.subtitle || ''} maxLength={200} /></label>
          <label>Datenschutzhinweis<textarea name="privacy_notice" defaultValue={settings.privacy_notice || ''}
            rows={7} maxLength={20000} required /></label>
          <button className="primary" disabled={busy}>Einstellungen speichern</button>
        </form>
      </section>
    </>}
  </>;
}
