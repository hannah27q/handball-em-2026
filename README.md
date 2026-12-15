# Handball-EM Frauen 2026

Persönliche Web-App zur Women's EHF EURO 2026 (3.–20. Dezember 2026).

## Seiten

- **Heute**: Spiele des Tages mit Ergebnis, nächster Spieltag, letzte Ergebnisse, Countdown zum nächsten Spiel des Lieblingsteams und News.
- **Spielplan**: alle Spiele nach Tagen sortiert, mit Anpfiff in deutscher Zeit und Endstand. Filter für Lieblingsteam, Runde und Team.
- **Tabellen**: Vorrunde und Hauptrunde, dazu für jede Hauptrundengruppe ein Szenario-Rechner („Was muss passieren?“).
- **Turnierbaum**: Vorrunde, Hauptrunde, Halbfinale, Finale sowie Spiele um Platz 3 und 5. Offene Plätze zeigen, wer dort gerade steht.
- **Statistiken**: Torschützinnen, meiste Tore in einem Spiel, 7m pro Team, Angriff/Abwehr, Zeitstrafen, höchste Siege, torreichste Spiele, Zuschauer.
- **Teamseiten** (Klick auf ein Team in den Tabellen): Spiele, Tabellen, Torschützinnen des Teams.
- **Spieldetails** (Klick auf ein Spiel): Halbzeit, 7m, Auszeiten, Halle, Zuschauer, alle Spielerinnen mit Toren und Zeitstrafen.

## Starten

Voraussetzung: [Node.js](https://nodejs.org) ab Version 22.

```bash
npm install
npm start
```

Danach http://localhost:5173 öffnen. Der Server lädt beim Start und dann alle 10 Minuten neue Daten. Der Knopf oben rechts („Stand …“) aktualisiert sofort.

Nur die Daten aktualisieren, ohne Server:

```bash
npm run update
```

Hinter einem Proxy (z. B. in einer Cloud-Umgebung) vorher `NODE_USE_ENV_PROXY=1` setzen.

## Daten

`scripts/update-data.mjs` liest die öffentlichen EHF-Seiten und schreibt `public/data/tournament.json`:

- Übersicht, Tabellen, Spielplan: https://history.eurohandball.com/ech/women/2026/
- Spieldetails: die Spielseiten darunter
- Torschützinnen: https://history.eurohandball.com/ech/women/2026/scorers
- News: https://old.eurohandball.com/2026/news/rss

Die EHF gibt Anpfiffzeiten in Ortszeit an. Das Skript rechnet sie anhand des Spielorts in UTC um (Polen, Tschechien, Slowakei UTC+1, Rumänien UTC+2, Türkei UTC+3), die App zeigt deutsche Zeit.

Tabellen-Regeln im Szenario-Rechner (wie EHF): Sieg 2 Punkte, Unentschieden 1. Bei Punktgleichheit zählt nach Abschluss aller Gruppenspiele der direkte Vergleich (Punkte, Differenz, Tore), vorher Tordifferenz und erzielte Tore.

## Online auf dem Handy (Netlify)

- `.github/workflows/update-data.yml` holt vom 3. bis 21. Dezember zwischen 9 und 24 Uhr alle 15 Minuten neue Daten und committet sie, wenn sich etwas geändert hat. Von Hand starten: GitHub → Actions → „Daten aktualisieren“ → „Run workflow“.
- `netlify.toml` lässt Netlify den Ordner `public/` ohne Build veröffentlichen. Jeder neue Daten-Commit wird automatisch online gestellt.
- Der Knopf „Stand …“ lädt online nur die neueste veröffentlichte Datei nach. Die App fragt außerdem alle 2 Minuten selbst nach.
