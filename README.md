# Hypercane Kalender

Mobile Vereinskalender-PWA für DC Hypercane. Dieses Paket ist der erste Frontend-Stand für die bereits eingerichtete Supabase-Datenbank aus Schritt 1.

## 1. Vercel-Projekt anlegen

1. Stelle sicher, dass alle Dateien dieses Pakets im Hauptverzeichnis von `Hypercane-AT/hypercane-kalender` liegen. In GitHub siehst du dort unter anderem `package.json`, `app` und `public`.
2. Öffne [Vercel](https://vercel.com/new), importiere das Repository und wähle **Next.js**. Root Directory bleibt der Hauptordner. Node.js **24.x** ist in `package.json` festgelegt.
3. Verwende den Projekt-Namen **hypercane-kalender**, sofern die gewünschte Adresse verfügbar ist. Prüfe, ob euer Vereinsbetrieb unter die Bedingungen des Hobby-Plans fällt und ob der Repo-Import über deinen persönlichen Vercel-Account mit der GitHub-Organisation möglich ist. Im Zweifel zuerst den Import prüfen. Einen kostenpflichtigen Tarif nur nach deiner Entscheidung aktivieren.

**Privates Repository einer GitHub-Organisation:** Vercel Hobby unterstützt dafür keinen direkten Git-Import. Lass das Repository privat, wenn es privat bleiben soll. Als 0-€-Alternative kannst du eine lokale Kopie ohne `.git` über die [Vercel CLI](https://vercel.com/docs/cli/deploy) bereitstellen und das Repository weiterhin getrennt für den Code verwenden. Für diesen Weg legst du in Vercel ein Projekt an, setzt die Variablen aus Abschnitt 2 und verknüpfst danach die lokale Kopie mit `npx vercel link`. Mit `npx vercel --prod` veröffentlichst du sie. Ein weiteres mögliches Modell ist ein privates Repository unter einem persönlichen GitHub-Konto. Die Hobby-Nutzungsbedingungen gelten auch beim CLI-Deployment.

## 2. Sechs Umgebungsvariablen setzen

Trage die Werte in Vercel unter **Settings → Environment Variables** ein. Bei der ersten Einrichtung für die Umgebung **Production** setzen. Die Datei `.env.example` enthält nur Namen. Die echten Werte bleiben in Vercel.

| Name | Wert |
|---|---|
| `SUPABASE_URL` | Projekt-URL deines Supabase-Projekts |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable Key, alternativ der bestehende `anon`-Schlüssel |
| `SUPABASE_SERVER_KEY` | Supabase Secret Key, alternativ der bestehende `service_role`-Schlüssel |
| `APP_SESSION_SECRET` | 64 zufällige Hex-Zeichen, einmal erzeugt |
| `RESEND_API_KEY` | Schlüssel zum Versenden über Resend |
| `MAIL_FROM` | Vollständige Absenderadresse unter einer in Resend verifizierten Domain |

Supabase zeigt die Projekt-URL über **Connect** und die Schlüssel unter **Settings → API Keys**. Für das Sitzungsgeheimnis kannst du unter Linux im Terminal `openssl rand -hex 32` ausführen. Kopiere die Ausgabe ausschließlich in das Vercel-Feld. **SUPABASE_SERVER_KEY**, **APP_SESSION_SECRET** und **RESEND_API_KEY** gehören weder in GitHub noch in den Chat.

[Supabase API Keys](https://supabase.com/docs/guides/api/api-keys) · [Resend Absenderdomain](https://resend.com/docs/dashboard/domains/introduction)

## 3. Veröffentlichen und mit deinem Hauptadmin testen

1. Starte den Deploy. Prüfe anschließend die echte App-Adresse und trage sie bei Bedarf in Supabase unter **Authentication → URL Configuration → Site URL** ein.
2. Prüfe unter **Authentication → Hooks**, dass **Send Email** auf `block_native_auth_email` und **Custom Access Token** auf `club_access_token_hook` eingestellt sind.
3. Öffne die App und fordere mit der hinterlegten E-Mail-Adresse und österreichischen Mobilnummer einen Code an. Prüfe Spam-Ordner, Resend-Versandprotokoll und Supabase-Auth-Protokoll, falls keine Mail ankommt. Die Login-Seite zeigt aus Sicherheitsgründen dieselbe Meldung auch bei unbekannten Angaben. Bitte keine Codes, Schlüssel oder vollständigen Mitgliederdaten in Screenshots teilen.
4. Gib den Code aus der E-Mail ein und bestätige die Kenntnisnahme des Datenschutzhinweises.
5. Lege einen Testtermin an, sage zu, schreibe einen Testkommentar und lade die Kalenderdatei. Prüfe danach auf dem Handy „App auf Handy installieren“. Mit einem zweiten Testkonto prüfst du, ob ein Mitglied fremde Termine nur ansehen kann.

## Was bereits enthalten ist

- E-Mail-Code mit serverseitigem E-Mail-/Telefonabgleich, verschlüsselter kurzlebiger Challenge und der Sitzungsfreigabe aus Schritt 1
- Österreichischer Kalender mit Tag, Woche, Monat, Jahr und Feiertagen nach § 7 Arbeitsruhegesetz
- Termine, Zu-/Absagen, Kommentare, .ics-Export und Umfragen zu Tagen und Terminen
- Anzeigen bereits hinterlegter privater Plakate bei gültiger Sitzung
- Mitgliederverwaltung, Kategorien sowie Text-Einstellungen für den Hauptadmin
- Installationshinweise für iPhone und Android, App-Symbol und eine Offline-Meldung. Der Service Worker speichert keine privaten Kalenderdaten.

Die technische Datumsauswahl umfasst die darstellbaren vierstelligen Kalenderjahre. Das App-Icon ist das mitgelieferte Dart-Symbol. Logo-Upload mit Live-Vorschau, dynamische App-Icons, Plakat-Upload und Web-Push mit Cron-Versand einschließlich Benachrichtigungsansicht folgen als eigene Schritte. Vor einem Einladen echter Vereinsmitglieder Datenschutztext, Löschablauf und gehosteten Login prüfen.

Lokal prüfen mit `npm ci`, `npm test` und `npm run build`. Für `npm run dev` dürfen echte lokale Zugangsdaten ausschließlich in der ignorierten Datei `.env.local` stehen.
