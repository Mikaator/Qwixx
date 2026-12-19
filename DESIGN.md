# Design-Konzept: „Spieleabend am Holztisch"

**Idee:** Die Seite fühlt sich an wie der echte Spieleabend: Ihr sitzt um einen warmen Holztisch, jeder hat seinen Block-Zettel vor sich, in der Mitte liegt eine Filzschale mit Würfeln. Auf dem Bildschirm sieht nichts nach App-Dashboard aus. Alles sieht aus wie Gegenstände auf dem Tisch.

## Bühne
- **Holztisch** als Hintergrund: warmes Walnuss-Braun mit feiner Maserung und dunklem Rand (Vignette), wie unter einer Hängelampe.
- **Spielzettel** = helles, leicht graues Papier mit weichem Schatten und minimal gedreht (−0,6°). Er sieht aus wie der echte Block: vier Farbreihen, weiße Kästchen, Schloss rechts, Wertungstabelle und Fehlwurf-Kästchen.
- **Filzschale** für die Würfel: dunkelgrüner Filz mit eingelassenem Rand. Weiße und farbige Würfel mit runden Ecken, Augen statt Zahlen.

## Farben
| Rolle | Wert |
|---|---|
| Rot | `#D42A3C` |
| Gelb (Fläche / Zahl) | `#F3C22B` / `#C99500` |
| Grün | `#1E9A4C` |
| Blau | `#283F8F` |
| Papier | `#ECEBE6` |
| Kuli-Blau (Kreuze, Handschrift) | `#1F3A9E` |
| Tinte (Druck) | `#1F2026` |
| Holz | `#5A3418` → `#A4652E` |
| Filz | `#1D4A37` |
| Gold (Sieger) | `#F5C542` |

Die vier Spielfarben kommen nur dort vor, wo sie etwas bedeuten (Reihen, Würfel, Wertung). Alles drumherum bleibt Holz, Papier und Tinte.

## Das eine besondere Element: der Block-Zettel
- Links eine abgerissene **Perforationskante** wie beim echten Block.
- Alles Handgeschriebene (Kreuze, Namen, Punkte, Hinweise) ist in **Kugelschreiber-Blau** `#1F3A9E` gesetzt, das Gedruckte in den Spielfarben. Man sieht sofort, was „von dir" kommt.
- Übersprungene Felder sind schraffiert, so wie man sie am Tisch durchstreicht.
- Auf der Startseite ist das Logo ein kleiner, angekreuzter Spielblock.

## Orientierung im Spiel
- **Sitzreihe** oben: alle Spieler als runde Avatare. Wer dran ist, hat einen goldenen Rand und einen 🎲. Darunter steht der Status (überlegt / hat gekreuzt / passt / offline).
- In der Würfelschale zeigen zwei Schritte, welche Aktion gerade läuft: 1 Weiß für alle, 2 Weiß + Farbe.
- Die Karten der anderen lassen sich im Hochformat seitlich wischen. Der Verlauf ist eingeklappt und zeigt nur die letzte Meldung.

## Schrift
- **Barlow Condensed** (fett, schmal) für Zahlen und Überschriften. Sie kommt den gedruckten Ziffern auf dem Block am nächsten. Überall Satzschreibung, keine Versal-Labels.
- **Caveat** (Handschrift) für Namen und alles, was man „selbst schreibt", z. B. die Punkte in der Endwertung.

## Bewegung
- **Kreuze werden gezeichnet**: zwei Kugelschreiberstriche nacheinander (SVG-Strich-Animation) mit leisem Kritzel-Geräusch.
- **Würfeln**: Die Würfel kullern und wackeln kurz, die Augen wechseln schnell, dann liegen sie still. Klapper-Sound.
- **Schloss**: Beim Abschließen springt das Schloss zu, die Reihe wird leicht grau, und alle bekommen eine Meldung.
- **Erlaubte Felder** pulsieren sanft. Ausgewählte Felder bekommen einen Tintenrahmen.

## Endwertung („Die Abrechnung")
1. Der Raum wird dunkel, ein Lichtkegel fällt auf den Tisch.
2. Reihe für Reihe (Rot → Gelb → Grün → Blau) wachsen bei allen gleichzeitig farbige Balken. Die Punkte zählen hoch, mit Tick-Geräuschen.
3. Fehlwürfe: Ein dunkler Radierer frisst die Balken zurück, die Lane wackelt, „−5" fliegt hoch.
4. Trommelwirbel. Die Lanes sortieren sich nach Rang, die Platzierungen erscheinen von hinten nach vorne.
5. Gewinner: goldene Lane, Krone, Konfetti in den vier Spielfarben, Fanfare.
6. Auszeichnungen: „Beste Reihe", „Schlossknacker", „Pechvogel".

## Zwei Lobby-Arten
- **Spiel-Lobby**: Alles online. Der aktive Spieler würfelt, die Regeln werden geprüft (Aktion 1 für alle, Aktion 2 nur für den Würfler, Fehlwurf automatisch).
- **Karten-Lobby**: Ihr würfelt mit echten Würfeln, die Seite ersetzt nur den Block. Ankreuzen per Tippen, Rückgängig-Knopf, Abschlüsse werden für alle synchronisiert. Wer im selben Wurf auch abschließt, hat dafür 20 Sekunden Zeit.
