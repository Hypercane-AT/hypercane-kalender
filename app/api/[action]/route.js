import { NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { adminClient, userClient, clientKey, cookieFlags, cookieNames, expire,
  hmac, matchesCode, open, required, saveSession, seal, sessionId } from '../../../lib/server.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const privateHeaders = { 'Cache-Control': 'private, no-store' };
const response = (data, status = 200) => NextResponse.json(data, { status, headers: privateHeaders });
const neutral = () => response({ ok: true });
const refused = () => response({ error: 'Der Vereinszugang ist abgelaufen. Bitte melde dich erneut an.' }, 401);
const badCode = () => response({ error: 'Der Code ist ungültig oder abgelaufen. Fordere bei Bedarf einen neuen Code an.' }, 400);
const badInput = () => response({ error: 'Bitte kontrolliere die eingegebenen Daten.' }, 400);
const fail = () => response({ error: 'Die Anfrage konnte gerade nicht verarbeitet werden. Bitte versuche es erneut.' }, 503);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const day = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const text = (value, limit, mandatory = false) => typeof value === 'string' && value.length <= limit &&
  (!mandatory || value.trim().length > 0) && !value.includes('\0');

function checked(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function profile(client) {
  return checked(await client.rpc('club_access_state')).at(0);
}

async function settings() {
  const result = await userClient().from('club_settings').select('club_name,subtitle,privacy_notice,logo_url').single();
  return checked(result);
}

async function requestCode(request, body) {
  if (!text(body.email, 254, true) || !text(body.phone, 64, true)) return badInput();
  const client = adminClient();
  const match = checked(await client.rpc('check_login_pair', {
    input_email: body.email, input_phone: body.phone, ip_key: clientKey(request),
  })).at(0);
  if (!match) return challengeResponse();
  const link = checked(await client.auth.admin.generateLink({ type: 'magiclink', email: match.email }));
  if (link.user?.id !== match.auth_user_id) return challengeResponse();
  const { email_otp: code, hashed_token: token } = link.properties;
  if (!/^\d{6,10}$/.test(code) || !token) throw new Error('Invalid Supabase OTP response');
  const sent = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + required('RESEND_API_KEY'), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: required('MAIL_FROM'), to: [match.email], subject: 'Dein Hypercane Anmeldecode',
      text: 'Dein Anmeldecode für den Hypercane Kalender lautet: ' + code +
        '\n\nGib den Code innerhalb von 10 Minuten in der App ein. Falls du keinen Code angefordert hast, kannst du diese Nachricht ignorieren.',
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!sent.ok) throw new Error('Email delivery failed');
  return challengeResponse({
    code, token, user: match.auth_user_id, revision: match.access_revision,
    expires: Date.now() + 600000, nonce: randomBytes(24).toString('hex'),
  });
}

function challengeResponse(payload = {}) {
  const size = Buffer.byteLength(JSON.stringify({ ...payload, padding: '' }));
  const boxed = { ...payload, padding: 'x'.repeat(Math.max(0, 900 - size)) };
  const result = neutral();
  result.cookies.set(cookieNames.challenge, seal(boxed), { ...cookieFlags, maxAge: 600 });
  return result;
}

async function verifyCode(request, body) {
  const raw = request.cookies.get(cookieNames.challenge)?.value;
  const challenge = open(raw);
  if (!challenge || !text(body.code, 10, true)) return badCode();
  const client = adminClient();
  const allowed = checked(await client.rpc('allow_login_verification', {
    ip_key: clientKey(request), challenge_key: hmac('verify', raw),
  }));
  if (!allowed || Date.now() >= challenge.expires || !matchesCode(body.code, challenge.code)) return badCode();
  const verified = await userClient().auth.verifyOtp({ type: 'magiclink', token_hash: challenge.token });
  const session = verified.data?.session;
  if (verified.error || !session || session.user.id !== challenge.user) return badCode();
  const approved = checked(await client.rpc('approve_club_session', {
    target_user: session.user.id, target_session: sessionId(session.access_token), expected_revision: challenge.revision,
  }));
  if (!approved) return expire(badCode(), cookieNames.challenge);
  return expire(saveSession(neutral(), session), cookieNames.challenge);
}

async function refresh(request) {
  const refresh_token = request.cookies.get(cookieNames.refresh)?.value;
  if (!refresh_token) return refused();
  const { data, error } = await userClient().auth.refreshSession({ refresh_token });
  if (error) {
    const ended = ['refresh_token_not_found', 'refresh_token_already_used', 'session_not_found',
      'session_expired', 'user_not_found', 'user_banned'].includes(error.code);
    if (ended || (error.status === 403 && error.message === 'Dieser Vereinszugang ist nicht verfügbar.')) {
      return expire(expire(refused(), cookieNames.access), cookieNames.refresh);
    }
    return fail();
  }
  if (!data.session) return fail();
  try {
    if (!await profile(userClient(data.session.access_token))) {
      return expire(expire(refused(), cookieNames.access), cookieNames.refresh);
    }
  } catch {
    // Supabase has already rotated the refresh token. Keep the new credentials
    // so a temporary failure during the membership check remains recoverable.
    return saveSession(fail(), data.session);
  }
  return saveSession(neutral(), data.session);
}

async function listEvents(client, endsAfter, beforeDate) {
  const events = [];
  for (let offset = 0; ; offset += 400) {
    let query = client.from('events').select('*').gt('ends_at', endsAfter);
    if (beforeDate) query = query.lt('event_date', beforeDate);
    const page = checked(await query.order('event_date').order('start_time').order('id').range(offset, offset + 399));
    events.push(...page);
    if (page.length < 400) return events;
  }
}

async function readEvents(client, start, end) {
  const low = Date.parse(start);
  const high = Date.parse(end);
  if (!day(start) || !day(end) || high <= low || high - low > 367 * 86400000) return badInput();
  const events = await listEvents(client, start + ' 00:00:00 Europe/Vienna', end);
  const pollRequests = [];
  const leagueCountRequests = [];
  for (let offset = 0; offset < events.length; offset += 400) {
    const page = events.slice(offset, offset + 400);
    pollRequests.push(client.rpc('calendar_polls', {
      target_events: page.map(event => event.id),
    }));
    const leagueIds = page.filter(event => event.team_id).map(event => event.id);
    if (leagueIds.length) {
      leagueCountRequests.push(client.rpc('league_calendar_counts', { target_events: leagueIds }));
    }
  }
  const [pollResults, leagueCountResults] = await Promise.all([
    Promise.all(pollRequests), Promise.all(leagueCountRequests),
  ]);
  const polls = new Map();
  for (const result of pollResults) {
    for (const row of checked(result)) {
      if (!polls.has(row.event_id)) {
        polls.set(row.event_id, {
          id: row.poll_id,
          question: row.question,
          closesAt: row.closes_at,
          isClosed: row.is_closed,
          options: [],
        });
      }
      polls.get(row.event_id).options.push({
        id: row.option_id,
        label: row.label,
        order: row.option_order,
        votes: row.votes,
        selected: row.selected,
      });
    }
  }
  const leagueCounts = new Map();
  for (const result of leagueCountResults) {
    for (const row of checked(result)) {
      leagueCounts.set(row.event_id, { yes: row.yes_count, no: row.no_count });
    }
  }
  return response(events.map(event => ({
    ...event,
    calendarPoll: polls.get(event.id) ?? null,
    leagueCounts: leagueCounts.get(event.id) ?? null,
  })));
}

async function eventDetail(client, auth, id) {
  const results = await Promise.all([
    client.from('events').select('*').eq('id', id).maybeSingle(),
    client.from('event_rsvps').select('member_id,response').eq('event_id', id),
    client.from('member_public_profiles').select('id,name').limit(1000),
  ]);
  const [event, attendees, users] = results.map(checked);
  if (!event) return response({ error: 'Dieser Termin ist nicht mehr verfügbar.' }, 404);
  const names = Object.fromEntries(users.map(user => [user.id, user.name]));
  const [content, leagueParticipation] = await Promise.all([
    dayContent(client, auth, 'event_id', id),
    readLeagueParticipation(client, auth, event),
  ]);
  return response({ event, attendees, names, leagueParticipation, ...content, comments: [] });
}

async function readLeagueParticipation(client, auth, event) {
  if (!event.team_id) return null;
  const [category, team, player] = (await Promise.all([
    client.from('categories').select('captain_editable').eq('id', event.category_id).maybeSingle(),
    client.from('teams').select('name,captain_id,deputy_captain_id').eq('id', event.team_id).maybeSingle(),
    client.from('team_members').select('member_id').eq('team_id', event.team_id)
      .eq('member_id', auth.member_id).maybeSingle(),
  ])).map(checked);
  if (!category?.captain_editable) return null;

  const start = Date.parse(event.starts_at);
  const end = event.league_rsvp_deadline ? Math.min(start, Date.parse(event.league_rsvp_deadline)) : start;
  return {
    teamName: team?.name ?? null,
    closesAt: new Date(end).toISOString(),
    yes: event.league_rsvp_yes,
    no: event.league_rsvp_no,
    mayRespond: Boolean(player || team?.captain_id === auth.member_id || team?.deputy_captain_id === auth.member_id),
  };
}

async function dayContent(client, auth, key, value) {
  const [polls, files] = (await Promise.all([
    client.from('polls').select('*,poll_options(id,label,position)').eq(key, value).order('created_at'),
    client.from('event_attachments').select('id,title,extension').eq(key, value).order('created_at'),
  ])).map(checked);
  const votes = polls.length ? checked(await client.from('poll_votes').select('poll_id,option_id')
    .eq('member_id', auth.member_id).in('poll_id', polls.map(poll => poll.id))) : [];
  const listed = await Promise.all(polls.map(async poll => ({
    ...poll, totals: checked(await client.rpc('poll_results', { requested_poll: poll.id })),
    selected: votes.filter(vote => vote.poll_id === poll.id).map(vote => vote.option_id),
  })));
  return { polls: listed, files };
}

async function asset(client, action, id) {
  let bucket;
  let path;
  let extension;
  if (action === 'logo') {
    const club = await settings();
    path = club.logo_url;
    if (!path || !/^logo\.(?:png|jpeg|webp)$/.test(path)) return new Response(null, { status: 404 });
    bucket = 'club-assets';
    extension = path.split('.').at(-1);
  } else {
    const file = checked(await client.from('event_attachments').select('object_path,extension').eq('id', id).maybeSingle());
    if (!file) return new Response(null, { status: 404, headers: privateHeaders });
    bucket = 'event-attachments';
    path = file.object_path;
    extension = file.extension;
  }
  const { data, error } = await adminClient().storage.from(bucket).download(path, {}, { cache: 'no-store' });
  if (error || !data) return new Response(null, { status: 404, headers: privateHeaders });
  return new Response(data.stream(), { headers: {
    ...privateHeaders, 'Content-Type': extension === 'pdf' ? 'application/pdf' : 'image/' + extension,
    'X-Content-Type-Options': 'nosniff',
    ...(extension === 'pdf' ? { 'Content-Disposition': 'attachment; filename="Vereinsplakat.pdf"' } : {}),
  } });
}

async function teamDirectory(client) {
  // The management roster may be restricted by RLS. Only this authenticated
  // read endpoint uses server access to the assignments.
  const roster = adminClient();
  const teams = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const page = checked(await roster.from('teams')
      .select('id,name,captain_id,deputy_captain_id,team_members(member_id)')
      .order('name').order('id').range(offset, offset + pageSize - 1));
    teams.push(...page);
    if (page.length < pageSize) break;
  }

  const memberIds = [...new Set(teams.flatMap(team => [
    team.captain_id, team.deputy_captain_id, ...team.team_members.map(player => player.member_id),
  ]).filter(Boolean))];
  const names = new Map();
  for (let offset = 0; offset < memberIds.length; offset += pageSize) {
    const profiles = checked(await client.from('member_public_profiles').select('id,name')
      .in('id', memberIds.slice(offset, offset + pageSize)));
    for (const profile of profiles) names.set(profile.id, profile.name);
  }

  const byName = new Intl.Collator('de-AT');
  return teams.sort((a, b) => byName.compare(a.name, b.name)).map(team => ({
    id: team.id,
    name: team.name,
    captain: names.get(team.captain_id) ?? null,
    deputy: names.get(team.deputy_captain_id) ?? null,
    players: team.team_members
      .map(player => ({ id: player.member_id, name: names.get(player.member_id) }))
      .filter(player => player.name)
      .sort((a, b) => byName.compare(a.name, b.name)),
  }));
}

export async function GET(request, { params }) {
  try {
    const { action } = await params;
    if (action === 'settings') return response(await settings());
    if (action === 'logo') return await asset(null, action);
    const token = request.cookies.get(cookieNames.access)?.value;
    if (!token) return refused();
    const client = userClient(token);
    const auth = await profile(client);
    if (!auth) return refused();
    if (action === 'account') return response(auth);
    if (!auth.privacy_accepted_at) return response({ error: 'Bitte bestätige zuerst den Datenschutzhinweis.' }, 403);
    const query = request.nextUrl.searchParams;
    if (action === 'event-team-options') {
      let teams = client.from('teams').select('id,name');
      if (auth.role !== 'super_admin' && auth.role !== 'co_admin') {
        if (!uuid(auth.member_id)) return response([]);
        teams = teams.or('captain_id.eq.' + auth.member_id + ',deputy_captain_id.eq.' + auth.member_id);
      }
      return response(checked(await teams.order('name').order('id')));
    }
    if (action === 'team-directory') return response(await teamDirectory(client));
    if (action === 'teams') {
      if (auth.role !== 'super_admin') {
        return response({ error: 'Nur der Hauptadmin darf Mannschaften verwalten.' }, 403);
      }
      return response(checked(await client.from('teams')
        .select('id,name,captain_id,deputy_captain_id,team_members(member_id)')
        .order('name').order('id')));
    }
    if (action === 'members' && auth.role === 'super_admin') {
      return response(checked(await client.from('members').select('id,name,email,phone,role,status').order('name')));
    }
    if (action === 'categories') return response(checked(await client.from('categories').select('*').order('name')));
    if (action === 'upcoming-events') return response(await listEvents(client, new Date().toISOString()));
    if (action === 'events') return await readEvents(client, query.get('start'), query.get('end'));
    if (action === 'detail' && uuid(query.get('id'))) return await eventDetail(client, auth, query.get('id'));
    if (action === 'day' && day(query.get('date'))) return response(await dayContent(client, auth, 'calendar_date', query.get('date')));
    if (action === 'attachment' && uuid(query.get('id'))) return await asset(client, action, query.get('id'));
    return response({ error: 'Unbekannte Anfrage' }, 404);
  } catch (error) {
    if (error?.code === 'PGRST301' || error?.code === 'PGRST303') return refused();
    return fail();
  }
}

async function memberSave(client, body) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim().replace(/[\s/().-]/g, '') : '';
  if (!text(body.name, 120, true) || !text(email, 254, true) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^06(?:5[0-3579]|6[013-9]|[7-9][0-9])\d{7,9}$/.test(phone) ||
      !['super_admin', 'co_admin', 'member'].includes(body.role) || !['active', 'inactive'].includes(body.status)) return badInput();
  const values = { name: body.name.trim(), email, phone, role: body.role, status: body.status };
  if (!body.id) {
    if (body.role === 'super_admin') return badInput();
    const admin = adminClient();
    const profile = checked(await admin.auth.admin.createUser({ email, email_confirm: true })).user;
    const insert = await client.from('members').insert({ ...values, auth_user_id: profile.id });
    if (insert.error) {
      await admin.auth.admin.deleteUser(profile.id);
      throw insert.error;
    }
  } else {
    if (!uuid(body.id)) return badInput();
    const previous = checked(await client.from('members').select('auth_user_id,email,phone,role')
      .eq('id', body.id).single());
    if (previous.role === 'super_admin' && (values.phone !== previous.phone || values.email !== previous.email ||
      values.status !== 'active')) return response({ error: 'Ändere die eigenen Kontaktdaten im Supabase-Projekt.' }, 400);
    if (body.role === 'super_admin' && previous.role !== 'super_admin') return badInput();
    const admin = adminClient();
    const authUser = checked(await admin.auth.admin.getUserById(previous.auth_user_id)).user;
    const emailNeedsSync = authUser.email?.toLowerCase() !== email;
    if (emailNeedsSync) values.status = 'inactive';
    checked(await client.from('members').update(values).eq('id', body.id));
    if (emailNeedsSync) {
      const result = await admin.auth.admin.updateUserById(previous.auth_user_id, { email, email_confirm: true });
      if (result.error) return response({ error: 'Das Profil ist gesperrt. Die E-Mail im Anmeldekonto konnte nicht geändert werden. Prüfe, ob sie bereits verwendet wird.' }, 409);
    }
  }
  return neutral();
}

async function mutate(client, auth, action, body) {
  if (['member-save', 'category-save', 'category-delete', 'settings-save', 'team-save'].includes(action) && auth.role !== 'super_admin') {
    return response({ error: 'Nur der Hauptadmin darf diese Daten verwalten.' }, 403);
  }
  if (action === 'team-save') {
    const { id = null, name, captain_id = null, deputy_captain_id = null, player_ids } = body;
    if ([id, captain_id, deputy_captain_id].some(value => value !== null && !uuid(value)) ||
      !text(name, 120, true) || !Array.isArray(player_ids) || !player_ids.every(uuid)) return badInput();
    if (captain_id && deputy_captain_id && captain_id.toLowerCase() === deputy_captain_id.toLowerCase()) {
      return response({ error: 'Kapitän und Stellvertreter müssen unterschiedliche Personen sein.' }, 400);
    }
    const result = await client.rpc('save_team', {
      target_team: id, team_name: name, captain_member: captain_id,
      deputy_member: deputy_captain_id, player_members: player_ids,
    });
    if (result.error?.code === '23505') {
      return response({ error: 'Eine Mannschaft mit diesem Namen gibt es bereits.' }, 409);
    }
    if (result.error?.code === '23503') {
      return response({ error: 'Ein ausgewähltes Mitglied ist nicht mehr verfügbar. Bitte lade die Verwaltung neu.' }, 409);
    }
    if (result.error?.code === 'P0001' && result.error.message === 'Die Mannschaft wurde nicht gefunden.') {
      return response({ error: result.error.message }, 404);
    }
    return response({ id: checked(result) });
  }
  if (action === 'member-save') return await memberSave(client, body);
  if (action === 'category-save') {
    if ((body.id && !uuid(body.id)) || !text(body.name, 80, true) || !/^#[0-9a-f]{6}$/i.test(body.color)) return badInput();
    const values = { name: body.name.trim(), color: body.color };
    checked(await (body.id ? client.from('categories').update(values).eq('id', body.id) : client.from('categories').insert(values)));
    return neutral();
  }
  if (action === 'category-delete' && uuid(body.id)) {
    const result = await client.from('categories').delete().eq('id', body.id);
    if (result.error?.code === '23503') return response({ error: 'Diese Kategorie ist noch einem Termin zugeordnet.' }, 409);
    checked(result);
    return neutral();
  }
  if (action === 'settings-save') {
    if (!text(body.club_name, 120, true) || !text(body.subtitle, 200) || !text(body.privacy_notice, 20000, true)) return badInput();
    checked(await client.from('club_settings').update({
      club_name: body.club_name.trim(), subtitle: body.subtitle.trim() || null, privacy_notice: body.privacy_notice.trim(),
    }).eq('singleton', true));
    return neutral();
  }
  if (action === 'event-save') {
    if ((body.id && !uuid(body.id)) || !text(body.title, 160, true) || !uuid(body.category_id) ||
      !day(body.event_date) || !time(body.start_time) || !time(body.end_time) ||
      !text(body.location, 240) || !text(body.description, 10000)) return badInput();

    if (body.end_date !== undefined &&
      (!day(body.end_date) || body.end_date < body.event_date)) {
      return response({ error: 'Das Enddatum muss am oder nach dem Startdatum liegen.' }, 400);
    }
    if (body.team_id !== undefined) {
      if (body.team_id !== null && !uuid(body.team_id)) return badInput();
      const category = checked(await client.from('categories').select('captain_editable')
        .eq('id', body.category_id).maybeSingle());
      if (!category) return response({ error: 'Diese Kategorie ist nicht verfügbar.' }, 400);
      if (category.captain_editable && !body.team_id) {
        return response({ error: 'Bitte wähle eine Mannschaft für das Ligaspiel.' }, 400);
      }
      if (!category.captain_editable && body.team_id) {
        return response({ error: 'Eine Mannschaft kann nur einem Ligaspiel zugeordnet werden.' }, 400);
      }
    }
    const values = {
      title: body.title.trim(), category_id: body.category_id, event_date: body.event_date,
      start_time: body.start_time, end_time: body.end_time, location: body.location.trim(), description: body.description,
      ...(body.end_date !== undefined ? { end_date: body.end_date } : {}),
      ...(body.team_id !== undefined ? { team_id: body.team_id } : {}),
    };
    const operation = body.id ? client.from('events').update(values).eq('id', body.id) : client.from('events').insert(values);
    const record = checked(await operation.select('id').maybeSingle());
    return record ? response(record) : response({ error: 'Du darfst diesen Termin nicht ändern.' }, 403);
  }
  if (action === 'event-delete' && uuid(body.id)) {
    const record = checked(await client.from('events').delete().eq('id', body.id).select('id').maybeSingle());
    return record ? neutral() : response({ error: 'Termin konnte nicht gelöscht werden.' }, 403);
  }
  if (action === 'league-rsvp-settings') {
    if (auth.role !== 'super_admin' && auth.role !== 'co_admin') {
      return response({ error: 'Nur Haupt- und Nebenadmins dürfen die Teilnahmeoptionen ändern.' }, 403);
    }
    const { id, yes, no, closesAt = null } = body;
    if (!uuid(id) || !text(yes, 80, true) || !text(no, 80, true) ||
      (closesAt !== null && (!text(closesAt, 40, true) || !Number.isFinite(Date.parse(closesAt))))) return badInput();
    if (yes.trim().toLowerCase() === no.trim().toLowerCase()) {
      return response({ error: 'Bitte gib für jede Antwort einen eigenen Text ein.' }, 400);
    }
    const saved = checked(await client.rpc('set_league_rsvp_settings', {
      target_event: id, yes_label: yes, no_label: no,
      closes_at: closesAt === null ? null : new Date(closesAt).toISOString(),
    }));
    return saved ? neutral() : response({
      error: 'Die Einstellungen konnten nicht gespeichert werden. Prüfe, ob die Frist offen und spätestens beim Spielbeginn ist.',
    }, 409);
  }
  if (action === 'rsvp' && uuid(body.id) && ['going', 'declined'].includes(body.value)) {
    const blocked = () => response({ error: 'Die Teilnahmefrist ist abgelaufen oder du bist dieser Mannschaft nicht zugeordnet.' }, 403);
    const existing = await client.from('event_rsvps').insert({ event_id: body.id, member_id: auth.member_id, response: body.value });
    if (existing.error?.code === '23505') {
      const updated = await client.from('event_rsvps').update({ response: body.value }).eq('event_id', body.id)
        .eq('member_id', auth.member_id).select('member_id').maybeSingle();
      if (updated.error?.code === '42501' || !checked(updated)) return blocked();
    } else {
      if (existing.error?.code === '42501') return blocked();
      checked(existing);
    }
    return neutral();
  }
  if (action === 'rsvp-withdraw') {
    if (!uuid(body.id)) return badInput();
    const result = await client.rpc('withdraw_league_rsvp', { target_event: body.id });
    if (result.error?.code === 'P0001') return response({ error: result.error.message }, 403);
    checked(result);
    return neutral();
  }
  if (action === 'poll-calendar') {
    if (auth.role !== 'super_admin' && auth.role !== 'co_admin') {
      return response({ error: 'Nur Haupt- und Nebenadmins dürfen die Startseiten-Umfrage ändern.' }, 403);
    }
    if (!uuid(body.id) || typeof body.enabled !== 'boolean') return badInput();
    const result = await client.rpc('set_calendar_poll', { target_poll: body.id, enabled: body.enabled });
    if (result.error?.code === 'P0001') return response({ error: result.error.message }, 400);
    checked(result);
    return neutral();
  }
  if (action === 'vote' && uuid(body.id) && Array.isArray(body.options) && body.options.length <= 6 && body.options.every(uuid)) {
    checked(await client.rpc('cast_votes', { poll_id: body.id, option_ids: body.options }));
    return neutral();
  }
  if (action === 'poll-save') {
    if ((body.id && !uuid(body.id)) || (body.event ? !uuid(body.event) : !day(body.date)) ||
      !text(body.question, 500, true) || typeof body.multiple !== 'boolean' ||
      !text(body.closes, 50, true) || !Number.isFinite(Date.parse(body.closes)) ||
      !Array.isArray(body.options) || body.options.length < 2 || body.options.length > 6 ||
      !body.options.every(option => text(option, 240, true))) return badInput();
    checked(await client.rpc('save_poll', {
      poll_id: body.id || null, event_id: body.event || null, calendar_date: body.event ? null : body.date,
      question: body.question.trim(), multiple_choice: body.multiple, closes_at: body.closes, options: body.options,
    }));
    return neutral();
  }
  if (action === 'poll-close' && uuid(body.id)) {
    checked(await client.rpc('close_poll', { poll_id: body.id }));
    return neutral();
  }
  if (action === 'poll-delete' && uuid(body.id)) {
    const row = checked(await client.from('polls').delete().eq('id', body.id).select('id').maybeSingle());
    return row ? neutral() : response({ error: 'Umfrage konnte nicht gelöscht werden.' }, 403);
  }
  return badInput();
}

const posterMaxBytes = 600_000;
const posterFormMaxBytes = posterMaxBytes + 8192;

function isPosterWebp(bytes) {
  if (bytes.length < 25 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) !== bytes.length - 8) return false;

  let offset = 12;
  let frames = 0;
  let canvas;
  let frame;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + size % 2;
    if (offset > bytes.length) return false;

    if (type === 'ANIM' || type === 'ANMF') return false;
    if (type === 'VP8X') {
      if (canvas || start !== 20 || size !== 10 || (bytes[start] & 2)) return false;
      canvas = [1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3)];
    }
    if (type === 'VP8 ') {
      if (size <= 10 || (bytes[start] & 1) || bytes.readUIntBE(start + 3, 3) !== 0x9d012a) return false;
      frames++;
      frame = [bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff];
    }
    if (type === 'VP8L') {
      if (size <= 5 || bytes[start] !== 0x2f || bytes[start + 4] >> 5 !== 0) return false;
      const dimensions = bytes.readUInt32LE(start + 1);
      frames++;
      frame = [1 + (dimensions & 0x3fff), 1 + ((dimensions >>> 14) & 0x3fff)];
    }
  }

  return offset === bytes.length && frames === 1 &&
    frame.every((side, index) => side >= 1 && side <= 2000 && (!canvas || canvas[index] === side));
}

async function readPosterForm(request, contentType) {
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > posterFormMaxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return await new Response(Buffer.concat(chunks, size), {
      headers: { 'Content-Type': contentType },
    }).formData();
  } finally {
    reader.releaseLock();
  }
}

async function uploadEventPoster(request, contentType) {
  const token = request.cookies.get(cookieNames.access)?.value;
  if (!token) return refused();
  const client = userClient(token);
  const auth = await profile(client);
  if (!auth) return refused();
  if (auth.role !== 'super_admin' || !auth.privacy_accepted_at) {
    return response({ error: 'Nur der Hauptadmin darf Plakate hochladen.' }, 403);
  }

  const sizeError = () => response({ error: 'Das Plakat darf höchstens 600 KB groß sein.' }, 413);
  if (Number(request.headers.get('content-length')) > posterFormMaxBytes) return sizeError();
  let form;
  try {
    form = await readPosterForm(request, contentType);
  } catch {
    return badInput();
  }
  if (!form) return sizeError();
  const title = form.get('title');
  const eventId = form.get('event_id');
  const file = form.get('file');
  if (!uuid(eventId) || !text(title, 160, true) || !(file instanceof File) || !file.size) return badInput();
  if (file.size > posterMaxBytes) return sizeError();
  const bytes = Buffer.from(await file.arrayBuffer());
  if (!isPosterWebp(bytes)) {
    return response({ error: 'Das Plakat muss ein einzelnes WebP-Bild mit höchstens 2.000 Pixeln pro Seite sein.' }, 415);
  }

  const privileged = adminClient();
  const bucket = privileged.storage.from('event-attachments');
  const record = checked(await client.from('event_attachments')
    .insert({ event_id: eventId, title: title.trim(), extension: 'webp' })
    .select('id,object_path').single());
  try {
    checked(await bucket.upload(record.object_path, bytes, {
      contentType: 'image/webp', cacheControl: '0', upsert: false,
    }));
  } catch (problem) {
    const removed = await bucket.remove([record.object_path]);
    if (!removed.error) {
      checked(await privileged.from('event_attachments').delete()
        .eq('id', record.id).eq('object_path', record.object_path));
    }
    throw problem;
  }

  return response({ id: record.id }, 201);
}

export async function POST(request, { params }) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return response({ error: 'Anfrage abgelehnt' }, 403);
  try {
    const { action } = await params;
    const contentType = request.headers.get('content-type') || '';
    if (action === 'poster-upload') {
      if (!contentType.startsWith('multipart/form-data;')) return badInput();
      return await uploadEventPoster(request, contentType);
    }
    if (!contentType.startsWith('application/json')) return response({ error: 'Anfrage abgelehnt' }, 403);
    const content = await request.text();
    if (content.length > 20000) return badInput();
    const body = JSON.parse(content);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return badInput();
    if (action === 'login') {
      // Supabase and the mail API are capped by timeout. Keep public responses uniform.
      const fixedDelay = new Promise(resolve => setTimeout(resolve, 1200));
      let result;
      try { result = await requestCode(request, body); } catch { result = challengeResponse(); }
      await fixedDelay;
      return result;
    }
    if (action === 'verify') return await verifyCode(request, body);
    if (action === 'refresh') return await refresh(request);
    const token = request.cookies.get(cookieNames.access)?.value;
    if (action === 'logout') {
      const refreshToken = request.cookies.get(cookieNames.refresh)?.value;
      let logoutToken = token;
      if (!logoutToken && refreshToken) {
        const { data } = await userClient().auth.refreshSession({ refresh_token: refreshToken });
        logoutToken = data.session?.access_token;
      }
      if (logoutToken) await userClient().auth.admin.signOut(logoutToken, 'local');
      return Object.values(cookieNames).reduce((result, name) => expire(result, name), neutral());
    }
    if (!token) return refused();
    const client = userClient(token);
    const auth = await profile(client);
    if (!auth) return refused();
    if (action === 'privacy') {
      checked(await client.rpc('accept_privacy'));
      return neutral();
    }
    if (!auth.privacy_accepted_at) return response({ error: 'Bitte bestätige zuerst den Datenschutzhinweis.' }, 403);
    return await mutate(client, auth, action, body);
  } catch (error) {
    if (error instanceof SyntaxError) return badInput();
    if (error?.code === 'PGRST301' || error?.code === 'PGRST303') return refused();
    if (error?.code === '42501') return response({ error: 'Für diese Aktion fehlen dir die Rechte.' }, 403);
    const message = error?.message || '';
    if (error?.code === 'P0001' && /^(Maximal 2 Nebenadmins erlaubt|Abstimmung beendet|Zu viele Änderungen|Der Ablaufzeitpunkt|Antworten und Auswahlmodus|Adminrechte|Ungültige Auswahl|Nur eine Antwort|Bitte 2 bis 6|Datenschutzhinweis)/.test(message)) {
      return response({ error: message }, 400);
    }
    if (error?.code === '23514') return response({ error: 'Bitte prüfe Datum, Uhrzeit und die eingegebenen Werte.' }, 400);
    if (error?.code === '23505') return response({ error: 'Eine dieser Angaben ist bereits vorhanden.' }, 400);
    return fail();
  }
}
