# Qwixx online 🎲

Multiplayer-Spielkarte für Qwixx: Lobby mit Code, Live-Karten für alle und eine animierte Endwertung („Die Abrechnung").
Läuft komplett auf einem **Cloudflare Worker** (Static Assets + Durable Objects für die Lobbys).

## Zwei Lobby-Arten
- **🎲 Spiel-Lobby**: Alles läuft online. Wer dran ist, würfelt in der App. Aktion 1 (weiße Summe für alle) und Aktion 2 (weiß + Farbe nur für den Würfler) werden geprüft. Fehlwürfe, Abschließen und Spielende passieren automatisch.
- **📝 Karten-Lobby**: Ihr würfelt mit echten Würfeln am Tisch. Jeder kreuzt auf seiner Online-Karte an. Es gibt einen ↶-Knopf zum Rückgängigmachen, Abschlüsse werden für alle synchronisiert, und der Host startet am Ende die Auswertung.

## Auf Cloudflare bringen (über GitHub)
1. Neues GitHub-Repo anlegen (z. B. `qwixx`) und **alle Dateien aus diesem Ordner** hochladen. Die Ordnerstruktur muss dabei erhalten bleiben (`src/`, `public/`, `test/`, `wrangler.jsonc`, `package.json`).
2. Im Cloudflare-Dashboard: **Workers & Pages → Erstellen → Repository importieren**, das Repo auswählen.
   - Build-Befehl: leer lassen
   - Deploy-Befehl: `npx wrangler deploy` (Standard)
3. Nach dem ersten Deploy unter **Einstellungen → Domains & Routen → Benutzerdefinierte Domain** z. B. `qwixx.mikaaaa.com` eintragen.
4. Jeder Push auf `main` deployt automatisch neu.

Die Durable Objects sind SQLite-basiert und funktionieren deshalb auch im kostenlosen Workers-Plan.

### Alternativ per Terminal
```bash
npm install
npx wrangler login
npx wrangler deploy
```

## Lokal testen
- `npm run dev`: echter Worker lokal (wrangler)
- `npm run local`: kleiner Node-Testserver ganz ohne Abhängigkeiten, läuft auf http://localhost:8787
- `npm test`: Regeltests

## Dateien
| Datei | Inhalt |
|---|---|
| `src/worker.js` | Worker + Durable Object `QwixxRoom` (WebSocket pro Lobby, mit Hibernation) |
| `src/room.js` | Lobby- und Spiellogik (beide Modi) |
| `public/game.js` | Qwixx-Regeln, die Server und Browser gemeinsam nutzen |
| `public/app.js` | Oberfläche: Start, Lobby, Karte, Würfel, Abrechnung |
| `public/fx.js` | Sounds (WebAudio, keine Dateien) + Konfetti |
| `public/avatar.js` | Avatar-Editor: Buchstabe, Emoji oder eigenes Foto (wird im Browser auf 160×160 verkleinert) |
| `public/qr.js` | QR-Code-Generator für den Beitreten-Link (ohne externe Dienste) |
| `public/style.css` | Design („Spieleabend am Holztisch"), siehe `DESIGN.md` |

Jeder kann sich auf der Startseite oder in der Lobby (Tippen auf den eigenen Avatar) einen Avatar machen: Anfangsbuchstabe auf einer Farbe, ein Emoji oder ein eigenes Foto zum Zuschneiden. Fotos werden getrennt vom Spielstand gespeichert und nur an die Leute in derselben Lobby geschickt.

**Handy aus? Kein Problem.** Wer die Seite schließt, das Handy sperrt oder kurz kein Netz hat, bleibt in der Lobby und behält seine Karte. Beim nächsten Öffnen der Seite ist man automatisch wieder drin, auch ohne Link. Der Host bleibt 2 Minuten lang Host, auch wenn er offline ist; erst danach übernimmt jemand anderes. In der Spiel-Lobby wird der Zug eines offline-Spielers nach 25 Sekunden ohne Fehlwurf übersprungen, damit die anderen nicht warten müssen.

Die Abrechnung hält den Gesamtstand verdeckt. Zuerst kommen die Punkte Reihe für Reihe, dann die Fehlwürfe. Danach werden die Plätze von hinten aufgedeckt, wobei ein Lichtkegel wie beim Glücksrad über die Spieler springt. Im Finale zählen die letzten beiden gleichzeitig hoch, und wer zuerst stehen bleibt, ist Zweiter.

In der Lobby gibt es einen QR-Code: mit der Handykamera scannen, Namen eingeben, fertig. Antippen zeigt ihn groß.

Lobbys ohne Aktivität werden nach 12 Stunden automatisch gelöscht. Pro Lobby sind bis zu 6 Spieler möglich. Wer die Seite neu lädt, landet über den gespeicherten Token wieder auf seiner Karte.
