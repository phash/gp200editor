# Changelog

## 2026-12-29

### Feature
- **CTRL-Schalter und Quick Knobs im Controller-Bereich.** Der Editor zeigt jetzt, welche Blöcke CTRL 1–8 schalten und was die drei Quick Knobs steuern, und kann beides ändern. Die Belegung kommt aus dem geladenen Preset und steht auch in der heruntergeladenen Datei. Bei verbundenem GP-200 geht jede Änderung sofort ans Gerät. Am normalen GP-200 ist das noch nicht geprüft. Danke an fenderberg für die Protokoll-Hinweise und den Test am GP-200LT.

### Fix
- **EXP 1 Modus B und EXP 2 lassen sich zuweisen.** Der Editor schickte für diese beiden eine fehlerhafte Nachricht. Nur EXP 1 Modus A war richtig.
- **EXP-Belegung wird angezeigt.** Der Controller-Bereich begann immer leer, auch wenn das Preset schon eine Belegung hatte. „Nicht zugewiesen“ löscht die Belegung jetzt auch am Gerät.
- **Blöcke schalten im Editor nicht mehr von selbst um.** Patch-Lautstärke, Tempo oder eine Controller-Belegung am Gerät zu ändern, deutete der Editor als Ein- oder Ausschalten eines Blocks.
- **CTRL-Belegung bleibt erhalten,** wenn ein vom Gerät geladenes Preset als Datei gespeichert wird.
- **Verbinden klappt auch, wenn Nachrichten zerteilt oder zusammengefasst ankommen.** Das kann bei Apps passieren, die Web MIDI auf dem iPad nachrüsten. Bisher brach das Verbinden ab oder der Editor las abgeschnittene Presets. iPad bleibt nicht unterstützt und ist nicht getestet.
- **Diagnose bei Verbindungsfehlern.** Scheitert das Verbinden, zeigt der Editor auf Wunsch einen Text für die Fehlermeldung. Presetdaten stehen nicht darin.
- **Speichern wartet länger.** Nach dem Speichern sendet der Editor 600 statt 300 ms lang nichts, damit das Gerät nicht in den falschen Slot schreibt.

## 2026-12-22

### Feature
- **`/nam` kennt alle zehn SnapTone-Slots.** Zur Wahl stehen AMP SnapTone 1–5 und DST SnapTone 1–5 statt nur zwei Slots. Nach dem Senden fragt die Seite den Slot ab und sagt, ob das GP-200 den neuen Namen dort führt. Beides ist am Gerät noch nicht geprüft.

### Fix
- **`/nam` nennt jetzt auch Firefox.** Die Seite verlangte für das Senden per USB Chrome oder Edge. Firefox auf dem Desktop kann es ab Version 108 ebenfalls.
- **Style-Auswahl speichert nicht mehr auf dem Gerät.** Bei verbundenem GP-200 schickte die Style-Auswahl im Editor einen Speichern-Befehl für Slot 01-B und konnte das Preset dort überschreiben. Der Style bleibt jetzt in der App. Wer bei verbundenem Gerät einen Style gewählt hat, sollte Slot 01-B prüfen.
- **Lizenzangaben stimmen überein.** Preset Forge steht unter GPL-3.0. Die Seite „Rechtliches“ nannte MIT, und die Lizenzdatei enthielt einen fehlerhaften GPL-Text.

### Design
- **Neuer Backstage-Look.** Die Effektkette ist ein Pedalboard mit abgenutzten Bodengeräten, Drehreglern, Fußschaltern und Patchkabeln.
- **Galerie als Mini-Pedalboards.** Jede Karte zeigt die aktiven Blöcke des Presets als kleine, verkabelte Pedale. Startseite, Hilfe, Guides, Playlists, Profil, Anmeldung und Dialoge nutzen denselben Tourcase-Stil, ebenso die Vorschaubilder geteilter Presets.

## 2026-12-18

### Fix
- **Effekt-Parameter landen im richtigen Preset-Slot.** Bei 12 Effekten zeigte und schrieb der Editor 26 Regler auf der falschen Position, u. a. bei Ping Pong, Dual Echo, Slapback, Sweep Echo, Ring Echo, Lofi Echo, Vintage Rack, Pitch, Harmonizer 1/2, Black Bass und EV 51. Bei den Delays vertauschte das Time und Feedback. Die Zuordnung ist jetzt gegen die Parameter-Tabellen der GP-200-Firmware geprüft. Gespeicherte Presets bleiben unverändert und werden jetzt richtig angezeigt.
- **Slapback** hat keinen zusätzlichen, wirkungslosen „Sync“-Schalter mehr.
- **Empire OD Mode** schreibt die Werte 1–3 wie das Gerät, statt 0–2. Der Wert 0 entsprach am Gerät keinem gültigen Modus.
- **Tape Delay S** zeigt den Regler „Wow &“ statt „Wow &amp;amp;“.
- **Geteilte Effekte im richtigen Modul.** 16 Effekte bietet das GP-200 in mehreren Modulen an: die sieben Boosts sowie OD 9, Yellow OD, Super OD, Blues OD und Penesas in PRE und DST, Hammy in PRE und WAH, Auto Swell in PRE, MOD und NR, Hold und Freeze in PRE und MOD. Der Editor kannte für jeden Effekt nur ein Modul (PRE). Stand z. B. Penesas im DST-Block, zeigte der Slot das Badge „PRE“ und die PRE-Liste (COMP, Pitch …) statt der Verzerrer. Modul, Farbe und Auswahlliste richten sich jetzt nach dem Block: Die DST-Liste enthält OD 9, Yellow OD, Super OD, Blues OD und Penesas, die MOD-Liste Auto Swell, Hold und Freeze. Boosts im DST-Block, Hammy im WAH-Block und Auto Swell im NR-Block zeigt der Editor an, wenn ein Preset sie enthält, bietet sie aber noch nicht zur Auswahl an, bis sie am Gerät getestet sind. Ein Effekt, den das Gerät in einem Block gar nicht anbietet, bleibt als eigener Eintrag sichtbar.
- **Modul-Angaben auf Share-Seiten und in der Galerie** richten sich ebenfalls nach dem Block. OD 9 im DST-Block zählt jetzt als Drive (Signalkette, JSON-API `module`, Zusammenfassung, Galerie-Filter). Bestehende Galerie-Einträge sind nachgezogen (36 Presets). Wer in der Galerie z. B. unter DST „OD 9“ auswählt, sieht die Markierung jetzt nur noch an DST statt an PRE und DST. Der Effekt-Filter selbst sucht weiter nach dem Effekt, egal in welchem Block er steht.
- **EXP-Zuweisung trifft den richtigen Block und Regler.** Der Controller-Bereich adressierte Parameter über die Position in der Kette statt über den Block. Nach einem Umsortieren landete die EXP-Zuweisung im falschen Block. Außerdem schickte er die Bildschirm-Position des Reglers statt seines Geräte-Slots; bei den 12 Effekten mit abweichender Reihenfolge (z. B. Ping Pong, Dual Echo, Pitch) steuerte das Pedal so den falschen Regler.
- **HLX-Import** kann jetzt auch OD 9, Yellow OD, Super OD, Blues OD und Penesas für den DST-Block wählen. Unbekannte Modelle landen weiter beim Standard-Effekt des Moduls (Green OD, V-Wah).
- **„Auf Slot schreiben“ und Bank speichern sollen alle Parameter übertragen.** Beide nutzen jetzt dieselbe Abfolge wie das Live-Senden beim Laden, die am Gerät geprüft ist: 400 ms Pause nach jedem Effektwechsel, mindestens 40 ms zwischen zwei Parametern, zwei Durchgänge. Vorher schickte das Schreiben die Parameter so schnell, dass das GP-200 einen Teil verschluckte und der Slot die alten Werte behielt. Ein Slot braucht dadurch etwa 20 Sekunden. Der Fortschritt steht in der Gerätezeile, „An Gerät gesendet“ erscheint erst nach dem Speichern. Solange geschrieben wird, sind Editor, Laden, Speichern und „Auf Slot speichern“ gesperrt. Mit „Schreiben abbrechen“ oder beim Trennen des Geräts speichert das GP-200 nichts Halbfertiges, und der Editor meldet, welcher Slot sein altes Preset behalten hat. Das Schreiben auf einen Slot mit dieser Abfolge ist am Gerät noch nicht nachgeprüft.
- **HLX-Import erzeugt keine stummen Blöcke mehr.** Der Konverter schrieb die Werte in die falschen Parameter-Positionen: Beim CAB landete der High Cut bei 0 Hz, beim Guitar EQ und beim Kompressor die Lautstärke bei 0. Jeder Block startet jetzt mit den Standardwerten des Effekts. Die Helix-Werte werden über den Parameternamen zugeordnet und auf den erlaubten Bereich begrenzt. Der Level von Cab und EQ zählt immer als dB, so wird aus +1 dB keine volle Lautstärke mehr.
- **Erzeugte .prst-Dateien sehen aus wie vom Gerät.** Ohne Originaldatei (HLX-Import, vom Gerät geladenes Preset) stand die Parameteranzahl jedes Blocks an der falschen Stelle, und die Expression-Pedal-Belegung war leer. Jetzt steht die Anzahl wie beim Gerät. Ein vom Gerät geladenes Preset behält die EXP-Belegung, die das Gerät mitschickt. Ein HLX-Import bekommt die Werksbelegung: EXP 1 steuert die Lautstärke.
- **User IRs sollen User IRs bleiben.** Beim Senden ans Gerät ging die Kennung für „User IR“ verloren, und das Gerät bekam stattdessen eine Werks-Box. Jetzt wird die vollständige Effekt-Kennung gesendet. Das Format entspricht den USB-Mitschnitten des Valeton-Editors, ist am Gerät aber noch nicht nachgeprüft. Wählt man am Gerät eine User IR, erkennt der Editor sie ebenfalls richtig.

### Betrieb
- **Werkzeug für stumme HLX-Importe.** Ein Wartungsskript findet Presets, die der alte HLX-Konverter erzeugt hat, und kann ihnen hörbare Werte geben: Cab mit gültigem Low/High Cut und Lautstärke aus dem Helix-Level, EQ, Kompressor und Volume-Block nicht mehr auf Lautstärke 0, leere ausgeschaltete Blöcke mit den Standardwerten des Effekts. Reparierte Dateien bekommen wie jeder neue HLX-Import die Werksbelegung des Expression-Pedals (EXP 1 steuert die Lautstärke). Vom Gerät gespeicherte Presets erkennt es nicht als Treffer und lässt sie unverändert. Sechs öffentliche Galerie-Presets aus alten HLX-Importen sind damit repariert, die Originale gesichert. Private Presets werden nur auf Wunsch repariert.
- **Statistik zählt Galerie-Downloads und Spenden-Klicks.** Der Download-Button auf den Galerie-Karten wurde bisher nicht gezählt, nur der auf der Share-Seite. Jetzt melden beide Buttons und die Liste „Meine Presets“ einen anonymen Download-Zähler mit der Quelle (Galerie, Share-Seite, Liste). Klicks auf PayPal und „Buy me a guitar“ zählen jetzt getrennt nach Ort (Kopfzeile, Handy-Leiste, Footer, Startseite). Es bleibt cookielos und ohne personenbezogene Daten.

### Hinweis
- **SnapTone-Presets brauchen eigene Captures.** Editor und Share-Seite zeigen einen Hinweis, wenn ein Preset SnapTone-Blöcke nutzt. Diese spielen die Capture, die im jeweiligen Slot des eigenen GP-200 liegt. Ist der Slot leer, bleibt der Block womöglich stumm.

### Inhalte
- **Hilfe-Seite auf dem neuen Stand.** Sie erklärt jetzt, warum Modul und Auswahlliste eines Slots vom Block abhängen, dass das Schreiben auf einen Slot etwa 20 Sekunden dauert und abgebrochen werden kann, wie der HLX-Import Standardwerte und die EXP-Belegung setzt, und warum Presets mit SnapTone-Blöcken ohne eigene Capture stumm bleiben können (neue FAQ).

### Features
- **Hinweis auf Neuerungen.** Ein Hinweisfenster erklärt die Neuerungen, wie man sie mit dem GP-200 testet und wo man Feedback geben kann (Feedback-Formular, Discord, GitHub-Issues). Mit „Nicht wieder anzeigen“ bleibt es dauerhaft weg.
- **PayPal-Spendenbutton oben in der Navigation.** Neben „Buy me a guitar“ gibt es jetzt auf jeder Seite auch einen PayPal-Button in der Kopfzeile, auf großen Bildschirmen und auf dem Handy (dort neben dem Feedback-Button, ab Tablet-Breite auch mit dem 🎸-Button). Bisher war PayPal nur im Menü, im Footer und auf der Startseite zu finden. Zwischen 1280 und 1535 px Breite macht dafür das „FW 1.8.0“-Schild Platz. Screenreader sagen bei den Spenden-Links an, dass sie in einem neuen Tab öffnen.

## 2026-11-01

### Betrieb
- **Bessere Nutzungsstatistik.** Matomo zählt jetzt jeden Seitenwechsel innerhalb der App, nicht nur die erste Seite eines Besuchs, und misst die Verweildauer. Dazu kommen anonyme Zähler für Preset laden, herunterladen und veröffentlichen, die MIDI-Verbindung, das Senden ans Gerät, die Registrierung und Feedback. Es bleibt cookielos und respektiert „Do Not Track“.

## 2026-10-31

### Features
- **Feedback-Formular.** Unter `/feedback` können angemeldete Nutzer mit bestätigter E-Mail-Adresse Bugs melden, Features vorschlagen oder allgemeines Feedback geben. Der Button sitzt gut sichtbar in der Navigation und ist auf der Startseite sowie im Footer verlinkt. Bei Bug-Reports werden die Seite, von der man kommt, und die Browser-Version mitgeschickt.

### Betrieb
- **Health-Check.** `/api/health` meldet, ob App, Datenbank und Dateispeicher erreichbar sind. Docker und das Deploy-Skript nutzen ihn; ein Deploy, bei dem DB oder Speicher nicht erreichbar sind, wird zurückgerollt.

### Fix
- **E-Mails kommen in der richtigen Sprache.** Die Registrierung hat die gewählte Sprache nicht gespeichert, deshalb gingen Bestätigungs- und Erinnerungsmails immer auf Englisch raus.
- **Navigation läuft auf schmalen Bildschirmen nicht mehr über.** Unter 1280 px Breite gibt es jetzt das Hamburger-Menü statt einer abgeschnittenen Linkzeile.
- **Eigene Share-Seite lädt wieder.** Wer die Share-Seite des eigenen Presets aufrief, bekam seit Einführung der Audio-Schnipsel eine Fehlerseite.
- **Login- und Registrierungsdaten landen nicht mehr in der URL.** Wer das Formular abschickte, bevor die Seite fertig geladen war, schickte die Eingaben als URL-Parameter. Der Button ist jetzt bis dahin gesperrt.

## 2026-10-22

### Security
- **Next.js 15.5.28.** Schließt u. a. eine kritische Remote-Code-Execution-Lücke in der Bildoptimierung (SVG/AVIF), DoS/SSRF über Server Actions und Cache-Poisoning bei SSG/ISR-Seiten.
- **sharp 0.35.5.** Aktualisiert libvips, libheif und librsvg — relevant, weil hochgeladene Avatare mit sharp verarbeitet werden.
- **music-metadata 11.16.1.** Behebt mehrere Parser-DoS-Lücken, die über präparierte Audio-Schnipsel erreichbar waren.
- **nodemailer 10.** Behebt Header-Injection, DoS im Adress-Parser und einen prozessweiten TLS-Servername-Cache.

### Inhalte
- **Firefox wird als unterstützter Browser genannt.** Hilfe, FAQ und Guides sagten noch, Live-MIDI laufe nur in Chrome/Edge. Firefox 108+ funktioniert: Beim ersten Verbinden bietet Firefox ein einmaliges MIDI-Add-on an, danach fragt es die MIDI-Berechtigung ab.
- **Hilfe-Seite erklärt aktuelle Funktionen.** Neu: Live-Übertragung beim Preset-Laden, EXP-/Controller-Zuweisungen, Umsortieren per Tastatur, Audio-Schnipsel, Kommentare und Bewertungen, Guides. Der veraltete Mini-Changelog auf der Hilfe-Seite verweist jetzt auf diese Seite.

### Datenschutz
- **Fehlerprotokoll mit Löschfrist.** Einträge im Fehlerprotokoll enthalten IP-Adresse und ggf. Benutzer-ID. Sie werden jetzt 30 Tage nach dem letzten Auftreten automatisch gelöscht; ältere IP-Adressen werden nicht mehr in neue Einträge übernommen.
- **Datenschutzerklärung ergänzt** um Fehlerprotokoll, Sprach-Cookie, Audio-Schnipsel sowie öffentliche Kommentare und Bewertungen. Die Aussage „verschlüsselt gespeichert“ wurde entfernt, weil sie technisch nicht zutraf.

## 2026-10-17

### Features
- **Guides in EN, DE, ES und PT-BR.** Ausführliche Anleitungen zum GP-200-Editor und zum `.prst`-Format unter `/guides`.

### SEO
- **`/en/…` leitet dauerhaft (308) auf die englische URL ohne Präfix um.** Galerie-Karten verlinken direkt die Share-Seite. Share- und Amp-Seiten haben kürzere, aussagekräftigere Titel und Beschreibungen in allen 7 Sprachen.

## 2026-08-31

### Fix
- **Admin-Nutzerliste** zeigt die echte Preset-Anzahl und markiert unbestätigte E-Mail-Adressen.

## 2026-08-05

### Features
- **Unterstützen-Button** ist in Navigation und Footer deutlicher sichtbar.

## 2026-07-31

### SEO
- **Englisch läuft ohne Sprachpräfix** (`/help` statt `/en/help`). Canonicals zeigen jetzt auf echte Seiten statt auf Weiterleitungen; die Sitemap enthält nur noch Seiten mit eigenem Inhalt.

### Fix
- **Fehlender Upload-Button-Text** auf der Startseite in allen 7 Sprachen ergänzt.

## 2026-07-04

### Fix
- **Umsortierte Presets landen korrekt auf dem Gerät (#90).** Live-Push und Save-to-Slot adressierten Blöcke nach Listenposition statt nach fester Block-Identität (PRE…VOL). Bei umsortierten Presets landeten Effekte, Parameter und An/Aus-Zustand deshalb auf dem falschen Block. Die Reihenfolge wird jetzt separat ans Gerät gesendet.
- **Routing-Reihenfolge geht beim Laden nicht mehr verloren.** Ein einzelnes ungültiges Routing-Byte setzte bisher die ganze Kette auf Standard-Reihenfolge zurück. Gültige Einträge bleiben jetzt erhalten, fehlende werden angehängt.

## 2026-06-28

### Fix
- **Preset-Laden überträgt alle Parameter zuverlässig (#80).** Beim Laden einer `.prst`-Datei mit verbundenem Gerät wird das Preset jetzt tatsächlich gesendet. Nach jedem Effektwechsel wartet der Editor, bis das Gerät umgeschaltet hat. Parameter gehen mit 40 ms Abstand und in zwei Durchgängen raus, weil das Gerät schnelle Bursts teilweise verwirft.

### Features
- **Fortschrittsanzeige beim Übertragen.** Die Übertragung blockiert die Oberfläche nicht mehr. Wer währenddessen ein anderes Preset lädt, bricht die laufende Übertragung ab.

## 2026-06-18

### Fix
- **Preset-Laden überträgt jetzt den Effekt-Typ ans Gerät (#80).** Beim Laden einer `.prst`-Datei – und beim Speichern in einen Slot – sendete der Editor nur Toggle, Parameter und Author per USB-MIDI, aber nie den Effekt-*Typ* selbst (SysEx `sub=0x14`). Das Gerät behielt dadurch seinen zuvor geladenen Algorithmus pro Block, sodass Parameter und An/Aus-Zustand auf dem falschen Effekt landeten (die App zeigte z. B. „UK 800", während das Gerät noch „Tweedy" hatte und keine Werte übernahm). Beide Sync-Pfade senden jetzt pro Block in der Reihenfolge Effektwechsel → Parameter → Toggle, mit kurzer Settling-Pause, damit das Gerät den Algorithmus umschalten kann, bevor die Parameter ankommen.

## 2026-05-19

### Security
- **Admin-Flag wird auf allen öffentlichen Read-Paths enforced.** Gallery, `/api/share/[token]`, `/share/[token]/download`, `/share/[token]/json` und Sitemap filtern jetzt zusätzlich auf `flagged: false`. Bis hierher konnte ein admin-geflaggtes Preset weiter ausgeliefert und von Googlebot gecrawlt werden — Moderation entzieht Inhalte jetzt tatsächlich.
- **`fast-xml-builder` HIGH-Advisory geschlossen** (GHSA-5wm8-gmm8-39j9, CVSS 6.1) durch `npm update @aws-sdk/client-s3`. Erreichte prod via `@aws-sdk/xml-builder`.
- **Admin-PATCH-User akzeptiert keine Email-Änderung mehr.** Bisher konnte ein kompromittierter Admin-Account Victim-Emails überschreiben und sofort einen Password-Reset triggern → Account-Takeover. Email-Änderungen brauchen jetzt einen Out-of-Band-Weg.
- **Avatar-Upload gehärtet:** Magic-Byte-Probe (JPEG/PNG/WebP Signaturen), `limitInputPixels: 25 M` und try/catch um `sharp()` — eine PNG-Bombe oder umbenannte Binärdatei erzeugt jetzt 400 statt 500 mit CPU-/RAM-Spike.
- **Avatar-Cache `immutable` entfernt** (`Cache-Control: public, max-age=3600`). Eine Admin-User-Löschung wirkt jetzt innerhalb einer Stunde an jedem Cache-Layer.

### Fix
- **Middleware-Auth-Guard erkennt `pt-BR`.** Die Regex `(de|en|es|fr|it|pt)` war beim Locale-Add nicht mitgezogen worden, sodass `/pt-BR/profile` & `/pt-BR/admin` den Cookie-Presence-Check der Middleware übersprangen. Page-Level-`validateSession` hat es abgefangen — kein Datenleck —, aber Defense-in-Depth weg. Regex wird jetzt aus `LOCALES` generiert; Test stellt sicher, dass jeder Eintrag der LOCALES-Tuple gematcht wird.
- **`/api/admin/comments` nutzt `withAdminAuth`-Wrapper** statt manuellem `try/catch(requireAdmin)` — konsistent zu allen anderen `/api/admin/*` Routen.

## 2026-05-19

### Features
- **30 s Audio-Schnipsel pro Preset.** Owner können beim Save-to-Gallery oder nachträglich auf `/share/[token]` ein MP3- oder M4A/AAC-File (max 30 s, max 2 MB) anhängen. Player erscheint auf der Share-Page (voll), im Homepage-Featured-Block und auf jeder Gallery-Card (Icon). Nur ein Player spielt gleichzeitig — Klick auf einen Card-Play pausiert alle anderen.
- **Admin-Audit für fremdes Audio.** Wenn ein Admin Audio eines fremden Presets ersetzt oder löscht, wird die Aktion mit Reason (bei Delete) im AdminAction-Log auditiert.

### Storage / Validation
- Neuer Garage S3-Bucket `gp200editor-audio`. Server prüft Mime + Magic Bytes + Größe (≤ 2 MB) + Dauer (≤ 30.5 s via `music-metadata`) vor jedem S3 PUT.

### Schema
- Drei neue nullable Felder auf `Preset`: `audioKey`, `audioMimeType`, `audioDurationMs`.

## 2026-05-19

### Features
- **Brasilianisches Portugiesisch (pt-BR) als 7. Locale.** Vorher war `pt.json` faktisch brasilianisch übersetzt (Salvar/Senha/usuário/arquivo); der Inhalt wandert nach `pt-BR.json` und steht jetzt brasilianischen Nutzern als eigenes Locale mit 🇧🇷-Flag im Switcher zur Verfügung. `pt.json` wurde mit ~175 gezielten Substitutionen auf echtes europäisches Portugiesisch konvertiert (Guardar/Palavra-passe/utilizador/ficheiro/Iniciar sessão/A guardar/A carregar/Ligar/Registo/Rastreio).

### i18n-Polish (Sprach-Review aller 7 Locales)
- **DE/IT:** 4 Admin-Buttons (`Unpublish/Republish/Flag/Unflag`) waren noch englisch — jetzt übersetzt.
- **DE:** `home.featured.title` hatte den „Featured ·"-Präfix verloren — wieder dran.
- **IT:** `home.featured.title` hatte „Top Rated" englisch — jetzt „Più votati".
- **FR:** tu/vous-Inkonsistenz behoben — drei FAQ-Antworten + zwei Tooltips + die Verify-Confirm-Seite waren in `vous`, während die App sonst `tu` nutzt. E-Mail-Templates bleiben bewusst in `vous` (formaler Kontext).
- **PT-BR:** Ein EU-PT-Slip in `gallery.rate.ownPresetTooltip` korrigiert.

### Fix
- **Übersetzungs-Skript-Bug korrigiert.** Beim BR→EU-Sweep der `legal.privacyOverviewText` wurde „salvo quando exigido por lei" (im Sinne von „außer wenn") fälschlich zu „guardado quando exigido por lei" umgeschrieben. Zurückgedreht.

## 2026-05-19

### Security
- **Comments leak after un-publish — fixed.** `GET /api/presets/[id]/comments` now refuses to return the thread when the preset has been made non-public or flagged. POST top-level + Reply gained the same gate (Reply previously checked neither). Anyone who had the preset id from a previous public link can no longer continue reading a thread the author tried to retract.
- **Featured-Preset Sybil-Dampening verstärkt.** Bayes-Konstante `m` von 5 auf 10 — eine einzelne 5★-Bewertung von einem Accomplice-Account scoret jetzt nur noch ~4.09 (statt 4.17) und schiebt sich nicht mehr vor etablierte Presets mit echtem Rating-Verlauf.

### Bugfixes
- **Inline-Rating Optimistic-UI ohne Rollback** — bei fehlgeschlagenem POST blieb die UI bei der Phantom-Bewertung. Snapshot+Restore + `errorTooltip`-Toast.
- **Comment-Textarea verlor Inhalt bei 429/Auth-Fail** — `CommentForm` clear jetzt nur bei Success; bei Fehler steht der Text zum Retry da.
- **CommentSection swallowed 401/5xx silently** — separate Toasts für Rate-Limit, Session-Expired und generischen Fehler.
- **Gallery-Rating Page 2+ zeigte falschen Count** — bereits-bewertete Presets jenseits der ersten SSR-Page bekamen `existingRating=0`, was bei Re-Rating zu Phantom-Counts führte. Session-Lookup zog ans `/api/gallery`-Endpoint, jede Card trägt jetzt korrekte Rating-Context.
- **AdminCommentsTab hatte keine Pagination-UI** — alle Comments jenseits der ersten 50 waren unerreichbar. Load-More-Button + In-Flight-Guard.

### UI / i18n
- **Confirm-Dialog vor User-Soft-Delete.** Klick auf „Delete" beim eigenen Kommentar öffnet jetzt einen Bestätigungsdialog (Soft-Delete ist nicht reversibel — `body` wird genullt). Admin-Hard-Delete behält seinen separaten Reason-Dialog.
- **Drei hardcoded englische Strings korrigiert** (`Comments` Header, `Email verification required`, Admin-`Cancel`-Button) — jetzt in allen 6 Locales übersetzt.
- **Toter i18n-Key entfernt** (`comments.adminDeleteReasonLabel` — Admin-Tab nutzt `admin.comments.hardDeleteReasonLabel`).

### Schema / Performance
- **Index `Comment(createdAt DESC)`** — die Admin-Moderation-Liste sortiert ohne `presetId`-Filter; der bisherige Compound-Index half nicht. Cheap forward-looking change.
- **Shared `commentSerializer`** — Avatar-Mapping (`avatarKey → /api/avatar/<key>`) lebt jetzt in `src/lib/commentSerializer.ts`; PATCH gab bisher den Raw-`avatarKey` zurück, alle anderen Routes serialisierten zu `avatarUrl`. Inkonsistenz behoben.

## 2026-05-18

### Features
- **Inline-Rating in der Gallery** — Bewertungen können direkt auf der Gallery-Liste abgegeben werden. Anonyme Klicks zeigen einen Tooltip mit Login-Link; eigene Presets sind erwartungsgemäß nicht bewertbar.
- **Kommentare auf Share-Pages** — Plaintext-Kommentare mit 1-Level-Threading (Top-Level + Reply), max 1000 Zeichen, URLs werden automatisch verlinkt (`rel=nofollow`). Verifizierte User können kommentieren, jederzeit editieren und soft-löschen. Soft-Delete zeigt einen Platzhalter, Replies bleiben sichtbar.
- **Admin-Moderation für Kommentare** — Neuer Tab im Admin-Dashboard: Liste der letzten 50 Kommentare. Hard-Delete erfordert einen Grund (5–200 Zeichen) und wird im AdminAction-Log auditiert; kaskadiert auf Replies.
- **Featured Preset auf der Startseite** — Bayes-Average (m=5, C=globaler Durchschnitt) über alle Presets mit Ratings der letzten 30 Tage. Hero-Block mit Signal-Chain-Grafik (Amp/Cab-Realnamen), Sternebewertung, Beschreibung und den 3 neuesten Kommentaren. Fallback auf All-Time-Best wenn das 30-Tage-Fenster leer ist.
- **FX-Loop SEND/RETURN editor** — neuer Insertion-Point-Editor analog zum offiziellen Valeton GP-200 Editor. Pfeile (`↗` SEND, `↘` RETURN) lassen sich per Drag & Drop oder Tastatur (←/→) zwischen den 11 Effekt-Slots (PRE…VOL) verschieben. Bypass-Anzeige wenn SEND === RETURN. ARIA-konform (`role="slider"`, vollständige Screenreader-Labels in allen 6 Sprachen).
- **Live MIDI für FX-Loop** — SEND/RETURN-Bewegungen werden bei verbundenem Gerät sofort als SysEx `sub=0x20` ans Pedal geschickt. Push-Constraint (`SEND ≤ RETURN`) feuert bei Bedarf zwei Messages, um beide Pfeile synchron zu halten.
- **`.prst` Codec für FX-Loop** — SEND/RETURN werden an Bytes `0x92`/`0x93` (innerhalb des Routing-Section-Headers) gelesen und geschrieben. Round-Trip-stabil, inkl. `rawSource`-basierter Presets.

### Schema
- **Neue Tabelle `Comment`** mit Self-FK für 1-Level-Threading (`parentId` nullable), Soft-Delete-Marker (`deletedAt`/`deletedBy`), Cascade-Delete bei Preset/User/Parent-Removal.

### Protocol
- **`sub=0x20` Reorder vs. FX-Loop Move differenziert** — `decoded[14]`/`[15]` halten SEND/RETURN (vorher fälschlich als Konstanten markiert); `decoded[27]` ist ein Diskriminator: `0x08` = SEND verschoben, `0xBA` = RETURN verschoben, `0x44` = reine Routing-Umordnung. Reverse-engineered aus zwei USB-MIDI-Captures (2026-05-18), byte-für-byte verifiziert.

## 2026-04-11

### Features
- **PRST Library + JSON API** — 145 curated Valeton GP-200 presets ingested from guitarpatches.com, each served with real-world amp/cab names (e.g. "Marshall® JCM800", "Fender® '65 Twin Reverb"). New `/api/share/[token]/json` endpoint serves a round-trip JSON document with signal chain, highlights, and raw preset data.
- **SEO-crawlable signal chain on share pages** — every share page now renders the full effect chain as semantic HTML with both Valeton fake names and real-world brand names. Google rich results supported via schema.org/Product markup per preset.
- **Amp category landing pages** — 64 new pages at `/[locale]/amp/[slug]` (e.g. `/en/amp/marshall-jcm800`, `/en/amp/mesa-boogie-dual-rectifier-modern-mode`), each listing all presets using that amp. Pre-rendered for both locales.
- **hreflang + canonical + JSON-LD** — every share page gets `<link rel="alternate" hreflang>` for de/en/x-default, `<link rel="canonical">`, schema.org/Product JSON-LD with auto-extracted brand, Open Graph + Twitter Card metadata.
- **Dynamic Open Graph images** — 1200×630 PNG per share page generated on demand via Next.js 15 `ImageResponse`, showing preset name + amp + cab real names with Preset Forge branding.
- **Ingest pipeline** — new `scripts/ingest-presets.ts` CLI with four source adapters: guitarpatches.com (polite 10s crawl delay), GitHub Code Search, Valeton factory folder, and a manual curated-URL list. Automatic validation (TSRP magic + checksum), dedup by source URL + sha256 content hash, auto-generated descriptions + tags.
- **Sitemap coverage** — 586 URLs including 128 amp category pages, 450 preset URLs (de/en/json), and 8 static pages. Force-dynamic so newly-ingested presets become indexable without redeploying.

### Bugfixes
- **Decoder NaN handling** — real .prst files from guitarpatches.com carry NaN bytes in unused effect params; the decoder now substitutes 0 so validation doesn't drop ~10% of the library.
- **Factory-size checksum** — 1176-byte factory presets no longer trip the out-of-bounds read at offset 0x4C6.
- **Description generator** — `generateDescription` no longer produces "cabinet cabinet" when the real name already contains the module label.
- **metadataBase** — Open Graph image URLs now resolve to `https://preset-forge.com/...` instead of `http://localhost:3000/...`.

### Local CI
- **GitHub Actions removed** — replaced with `scripts/local-ci.sh` running lint + typecheck + vitest + next build locally. New `npm run ci` entry point.

### Performance + Security (pre-library)
- Paginated `GET /api/presets` and `/presets` SSR page (default 100, max 500) — previously unbounded.
- Capped `sitemap.xml` query at 10 000 rows with `orderBy: updatedAt desc`.
- Memoized `getEffectParams` lookup in `EffectParams`.
- Middleware regex compilation moved to module scope (single pattern instead of three per request).
- `next-intl` upgraded to 4.9.1 (GHSA-8f24-v5vv-gm5j open redirect).
- `DELETE /api/admin/users/[id]` refuses to delete admins — forces an auditable PATCH demotion first.
- Per-IP rate limit on `/api/auth/forgot-password` alongside the existing per-email limit, closing the account enumeration side-channel.

## 2026-03-24

### Features
- **Live param updates from hardware** — When the user turns knobs on the GP-200 (Volume, Gain, Presence, Bass, Middle, Treble), sliders update in real-time in the webapp. New sub=0x10 D→H knob notification parsing with discriminator (bytes[29:37]=all zeros = knob, otherwise = toggle).
- **AMP Head Panel** — New `AmpHeadPanel` component showing the AMP block's main knobs (Gain/Presence/Volume + Bass/Middle/Treble) prominently at the top of the editor. Auto-detects AMP model from preset.
- **Collapsible head sections** — AMP Head, Preset Info + Patch Settings, and Controller sections can be independently toggled via a button bar at the top of the editor.
- **Auto-load preset names** — After device connect, all 256 preset names load automatically in the background. Previously required opening the slot browser first.

### Bugfixes
- **Correct initial slot detection** — State dump decoded[8:10] LE16 contains the active slot. Previously always returned slot 0. Verified via captures 084047 (slot 13/04-B) and 084156 (slot 0/01-A).
- **Bank switching on device slot change** — When device changes to a slot in a different bank, editor now pulls the entire new bank and switches tab. Previously loaded wrong preset into wrong tab.
- **MIDI operation serialization** — Background `loadPresetNames` no longer conflicts with `pullPreset`/`pushPreset`. Added `pauseNameLoading()` that aborts name loader before any pull/push/write operation.
- **Nibble-encode slot for slots > 127** — SysEx data bytes must be 0-127. Slot 252 (64-A) was sent as raw 0xFC (invalid). Now nibble-encoded at [25:26] in `buildPresetChange` and decoded in `onMidiMessage`.
- **Status bar shows editor preset name** — `currentPresetName` from editor takes priority over stale cached `presetNames`.
- **ControllerPanel visible when disconnected** — Shows at 50% opacity instead of hidden.
- **Cache-Control no-store in dev mode** — Prevents browser from serving stale JS after code changes.

### Protocol
- **State dump header decoded** — decoded[0:10]: constants + active slot at [8:10] LE16. Verified via captures 084047 (slot 13/04-B) and 084156 (slot 0/01-A).
- **D→H Knob notification (sub=0x10)** — byte[22]=block, byte[24]=param, [29:37]=zeros discriminator, [37:45]=nibble float32 value. AMP block=3: param 0=Gain, 1=Presence, 2=Volume, 3=Bass, 4=Middle, 5=Treble.

## 2026-03-23

### Features
- **EXP controller assignments** — Hardware-verified EXP1/EXP2 parameter selection + min/max via SysEx (sub=0x14 + sub=0x18).
- **NAM upload analysis** — Captured IR upload protocol (sub=0x1C, multi-chunk).
- **Patch Settings** — VOL/PAN/Tempo live editing via sub=0x10.

### Protocol
- **Save-to-Slot sub-slot index** — decoded[4] = A(0)/B(1)/C(2)/D(3). Without this, save always wrote to slot A.
- **Effekt-Change-Response (sub=0x0C)** — Block index, effect ID decoded from D→H notification.
- **EXP/Controller Assignment** — Navigation (sub=0x18) + Min/Max write (sub=0x14), hardware-verified.
