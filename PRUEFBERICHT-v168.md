# Prüfbericht v168 (24.12.2026) – nur geprüft, nichts an der App geändert
Nur Chromium mit Software-Rendering, kein iPad. Werkzeuge: `test/mess/mess.py`, `test/mess/dpr2.py` (doppelte Auflösung), `test/mess/varianten.py` (Code-Varianten im Vergleich, Median aus 3 × 10 s).

## Leistung
- v158 → v168: keine nachweisbare Verlangsamung (Start 4× gedrosselt 1166 → 1211 ms bedienbar, Mitlaufen gleich). „Üben“-Leuchten: kein nachweisbarer Unterschied.
- `mess.py` misst einfache Auflösung, das iPad hat doppelte: dort ist das Zeichnen der Engpass, nicht das Rechnen.
- Anteil beim Mitlaufen (ausgeblendet, ohne Drossel, von 296 ms/s): Taktkreise −94, Pegel −77, Editor −52, Wellenformen −19; Schatten/Texturen ohne Gewinn.
- Variante `DPR()` auf 1,5 begrenzt (nur Profil neu), 4× gedrosselt: 894 → 727 ms/s, 30 → 42 Bilder/s, Bilder > 50 ms 7,9 → 2,1 %.
- Variante `blitCache` ohne 2-s-Ablauf: kein klarer Gewinn (897 ms/s) → nicht nötig.

## Fehler
1. **Bestätigt:** Mikrofon bleibt nach „● Idee summen“ (songwriting.js recStop) und „● Aufnehmen“ (mitsingen.js recStop) offen, auch nach Seitenwechsel. Vorbild: powerchords-live.js (`S.opened` → `closeInput()`), nur schließen, wenn selbst geöffnet. Nur gelesen, gleiches Muster: solo.js, singen.js, lied.js:410–417.
2. looper.js: `busy` doppelt im Looper-Objekt (4202/4316, zweiter gewinnt); i18n-en2.js:607 doppelter Schlüssel; lied.js:613 `P.v = P.v`.
3. Skriptfehler/fehlende Dateien: keine (19 Seiten × 3 Größen), nichts ragt über den Rand.

## Optik
- Looper: Leuchten von „Tonart“ links abgeschnitten. Übezeit: Feld „Notiz“ ohne App-Stil. Improvisation: Knöpfe rechts oben gestapelt, links Leerraum.
- Telefon 390: Taktkreise winzig, „Pegel“-Regler ohne Bahn und ineinander.
- Knöpfe unter 36 px Höhe: Jammen 31, CAGED 19, Technik 17, Training 17, Improvisation 16, Mitsingen 13.

## Umgesetzt in v169 (Bilder/s, 4× gedrosselt, doppelte Auflösung, je 3 × 10 s, derselbe Lauf je Zeile)
- Vor den neuen Pegeln: Fein 25, Schnell 27. Mit neuen Pegeln: Fein 34, Schnell 50, Altes iPad 59. Bilder > 50 ms: Fein 12,9 → 5,6 %, Schnell 11,8 → 1,4 %.
- Die Werte schwanken zwischen den Läufen (v168 am selben Tag früher 30); auf dem iPad ungeprüft.
