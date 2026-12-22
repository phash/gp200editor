# SnapTone-Captures (VTSI) — Format, Upload und Signalmodell des GP-200

Stand 2026-12-20 · Firmware-Bezug: GP-200 FW 1.8.2 · Status: Interop-Spezifikation, am Gerät noch nicht gegengeprüft

Diese Datei beschreibt, was man braucht, um mit dem GP-200 zusammenzuarbeiten: das Containerformat einer
SnapTone-Capture (VTSI), den Upload per USB-MIDI und **was das Gerät mit den Feldern macht** (Signalmodell).
Sie beschreibt **nicht**, wie man die Felder aus einer Aufnahme oder einem NAM-Modell berechnet — das ist Sache eines
eigenen Fits.

Herkunft der Aussagen (je Abschnitt markiert):

- **[FW]** aus der Analyse der Geräte-Firmware (SnapTone-Effektmodul und Systemcode), hier in eigenen Worten und Formeln.
- **[Datei]** beobachtet an zwei echten VTSI-Dateien („Datei 1“, „Datei 2“, unten §3.4).
- **[Capture]** aus mitgeschnittenen USB-Übertragungen.
- **[Indiz]** Schluss aus FW-Konstanten, nicht direkt belegt.

Byte-Reihenfolge: alles **little-endian**, außer der CRC (big-endian). `f32` = IEEE-754 single, `f64` = IEEE-754
double, `u32` = vorzeichenlos 32 Bit. Die SnapTone-Engine rechnet **durchgehend in Gleitkomma**: Signal f32, BQ_pre und
BQ_post in f64, die drei EQ-Biquads in f32 (§4.1) — es gibt kein Festkommaformat.

---

## 1. Container (8192 Byte)

| Offset | Typ | Name | Inhalt | Von der Engine gelesen? |
|---|---|---|---|---|
| +0x00 | 4 B | `magic` | ASCII `VTSI` | nein |
| +0x04 | u32 | `used` | `0x1288` = Länge des belegten Bereichs | nein |
| +0x08 | u16 **BE** | `crc` | CRC-16/MODBUS über die Bytes `[0x0C, used)` | nein (§5) |
| +0x0A | u16 | — | 0 | nein |
| +0x0C | 6 B | — | 0 | nein |
| +0x12 | u8 | `reserved_12` | **muss 0 sein** | ja [FW] |
| +0x13 | u8 | `reserved_13` | **muss 0 sein** | ja [FW] |
| +0x14 | u32 | `data_len` | `0x1200` = `used − 0x88` (Länge Datenblock) | nein |
| +0x18 … +0x87 | — | Parameterkopf | §3.1 | ja |
| +0x88 … +0x1287 | f32[1152] | Datenblock | IR A und IR B, §3.2 | ja |
| +0x1288 … +0x1FFF | — | Rest | 0 | nein |

**CRC-16/MODBUS:** Polynom 0x8005 reflektiert (0xA001), Initialwert 0xFFFF, keine Endinvertierung; Ergebnis
big-endian bei +0x08 ablegen. Prüfwert: die zwei echten Dateien haben die CRC `b07c` bzw. `0d4a` und rechnen nach.

Writer-Regeln: Alle als „0“ angegebenen Bytes auf 0 setzen, `used = 0x1288`, `data_len = 0x1200`, CRC immer korrekt
schreiben (auch wenn das Gerät sie heute vermutlich nicht prüft, §5).

**Achtung +0x12/+0x13 [FW]:** Ist eines der beiden Bytes ≠ 0, lädt die Engine Filter, Kennlinie und IRs **nicht**,
schaltet sich aber trotzdem ein — sie rechnet dann mit dem, was vorher im Speicher stand. Bedeutung der Bytes
unbekannt (§6).

---

## 2. Upload-Stream und Chunks [Capture]

Der Upload läuft über den GP-200-SysEx-Kanal (siehe `docs/sysex-protocol.md`) mit `sub = 0x1C`, Art `0x40`.
Diese Bytefolge ist byte-gleich zu zwei mitgeschnittenen Uploads des Valeton-Editors, **wurde aber von uns noch nie an
ein Gerät gesendet**.

### 2.1 Stream (8220 Byte)

| Offset | Typ | Inhalt |
|---|---|---|
| 0 | 4 B | Kennung `13 10 18 20` |
| 4 | u32 | Ziel-Slot 0–9 (§2.3). Alle Mitschnitte zeigen `0`; die Slots 1–9 sind beim Upload nicht am Gerät geprüft |
| 8 | u32 | Bytesumme aller 8192 VTSI-Bytes (vorzeichenlos, modulo 2³²) |
| 12 | 16 B | Name, ASCII. Belegt [Capture]: beide Mitschnitte enthalten 16 Zeichen ohne NUL (abgeschnittene längere Namen) — alle 16 Zeichen nutzbar, kein Abschluss-NUL. Annahme: kürzere Namen mit NUL auffüllen (in keinem Mitschnitt gesehen) |
| 28 | 8192 B | VTSI-Container (§1) |

### 2.2 Chunks

Der Stream wird in Stücke zu **183 Byte** geteilt (das letzte ist kürzer: 8220 = 44·183 + 168 → 45 Chunks). Jedes
Stück wird zu einer SysEx-Nachricht:

```
F0 21 25 7E 47 50 2D 32 12 1C   Kopf (10 Byte)
40                              Art
off & 0x7F                      Offset des Stücks im Stream, untere 7 Bit
off >> 7                        Offset, obere Bits
h0 l0 h1 l1 …                   jedes Byte als zwei Nibbles: erst oberes (b >> 4), dann unteres (b & 0x0F)
F7
```

`off` ist der Byte-Offset im 8220-Byte-Stream (0, 183, 366, …). Im Mitschnitt lagen zwischen zwei Chunks im Median
~11 ms. Eine Antwort des Geräts auf den Upload ist nicht dokumentiert (§6).

### 2.3 Slots und Slot-Abfrage

Das Gerät hat 10 SnapTone-Slots. 0–4 = AMP SnapTone 1–5, 5–9 = DST SnapTone 1–5. Belege: die Effekt-IDs
`0x0F000000`–`0x0F000009` (0–4 im AMP-, 5–9 im DST-Block) und dieselbe Zuordnung im Projekt
[Live Studio](https://github.com/copperchain-labs/Live-Studio) (GPL-3.0). Beim Upload ist sie nicht am Gerät geprüft.

Abfrage eines Slots: Record `0x1012`, 24 Byte Daten, als `CMD 0x11` gesendet, Antwort als `CMD 0x12`
[Capture 20260319-114632, alle 10 Slots]:

| Offset | Typ | Inhalt |
|---|---|---|
| 0 | u16 | Slot 0–9 |
| 2 | u16 | Anfrage: `1`. Antwort: `1` = leer [Capture], `0` = belegt [Live Studio] |
| 4 | 4 B | unbekannt |
| 8 | 16 B | Name [Live Studio; unsere Mitschnitte enthalten nur leere Slots] |

Eine eigene Quittung für den Upload ist nicht bekannt. `/nam` fragt den Ziel-Slot deshalb vor dem Senden einmal und
danach bis zu 5 s lang ab. Taucht der neue Name auf, meldet die Seite das. Es belegt den Namen, nicht den Klang.
Stand der Name schon vorher dort oder bleibt die Antwort aus, sagt die Seite, dass sie es nicht bestätigen kann.

---

## 3. Datenblock-Layout

### 3.1 Parameterkopf (+0x18 … +0x87) [FW]

Die Engine kopiert diese 0x70 Byte beim Laden 1:1.

| Offset | Typ | Name | Bedeutung |
|---|---|---|---|
| +0x18 | f64 | `pre_b0` | Biquad 1 (vor IR A), Zähler b0 |
| +0x20 | f64 | `pre_b1` | Biquad 1, b1 |
| +0x28 | f64 | `pre_b2` | Biquad 1, b2 |
| +0x30 | f64 | `pre_a1` | Biquad 1, Nenner a1 |
| +0x38 | f64 | `pre_a2` | Biquad 1, Nenner a2 |
| +0x40 | f64 | `post_b0` | Biquad 2 (nach der Kennlinie), b0 |
| +0x48 | f64 | `post_b1` | Biquad 2, b1 |
| +0x50 | f64 | `post_b2` | Biquad 2, b2 |
| +0x58 | f64 | `post_a1` | Biquad 2, a1 |
| +0x60 | f64 | `post_a2` | Biquad 2, a2 |
| +0x68 | f32 | `nl_pos_limit` | Kennlinie, Grenzwert positive Halbwelle (K₊) |
| +0x6C | f32 | `nl_neg_limit` | Kennlinie, Grenzwert negative Halbwelle (K₋) |
| +0x70 | f32 | `nl_pos_rate` | Kennlinie, Steilheit positive Halbwelle (r₊) |
| +0x74 | f32 | `nl_neg_rate` | Kennlinie, Steilheit negative Halbwelle (r₋) |
| +0x78 | u32 | `ir_a_start` | Index des ersten IR-A-Samples, in f32-Elementen ab +0x88 |
| +0x7C | u32 | `ir_a_len` | Länge IR A in Samples; **0 = Capture leer** |
| +0x80 | u32 | `ir_b_start` | Index des ersten IR-B-Samples, in f32-Elementen ab +0x88 |
| +0x84 | u32 | `ir_b_len` | Länge IR B in Samples; **0 = Capture leer**; Werte > 1024 werden als 1024 behandelt |

Die drei Werte `0x80 / 0x80 / 0x400` an +0x7C/+0x80/+0x84 der echten Dateien bedeuten also: IR A hat 128 Samples,
IR B beginnt bei Element 128 und hat 1024 Samples (`ir_a_start` = 0).

### 3.2 Datenblock (+0x88 … +0x1287)

Standardbelegung (so in beiden echten Dateien, und so sollen Writer schreiben):

| Offset | Typ | Name | Inhalt |
|---|---|---|---|
| +0x88 | f32[128] | `ir_a` | Impulsantwort A, h_A[0..127] |
| +0x288 | f32[1024] | `ir_b` | Impulsantwort B, h_B[0..1023] |

Abtastrate beider IRs = Geräterate, **44 100 Hz** [Indiz] (§4.1). Die Engine resampelt nicht.

Längenverhalten [FW]: Die Faltung arbeitet in Partitionen zu 64 Samples; die Partitionszahl ist
`P = ceil(len / 64)` (Aufrunden, Gleitkomma-Umwandlung mit Rundung Richtung +∞). Die letzte Partition enthält nur die
restlichen `len − 64·(P−1)` Samples, der Rest wird mit Nullen aufgefüllt — gefaltet wird also genau mit
h[0 … len−1], auch wenn `len` kein Vielfaches von 64 ist (auch 0 < len < 64 ergibt P = 1).

- IR B: `len` > 1024 wird als 1024 behandelt (P ≤ 16). Der gesamte Faltungsspeicher für 16 Partitionen wird beim
  Laden gelöscht.
- IR A: keine Obergrenze im Code. Beim Laden wird der Eingangsverlauf aber nur für **2 Partitionen** gelöscht. Bei
  P = 3 … 16 mischen sich deshalb in den ersten P Blöcken nach dem Laden Reste der vorher geladenen Capture in den
  Ausgang (kurzer Übergangsfehler); bei P > 16 schreibt die Engine über ihren eigenen Speicher hinaus — Verhalten
  undefiniert.
- `len` = 0 bei IR A oder IR B: Engine gibt Stille aus (§4.9).

**Writer-Regel** (aus [FW] abgeleitet, unsere Festlegung): `ir_a_len` ≤ 128 (P ≤ 2), `ir_b_len` ≤ 1024, beide > 0;
Standard 128 / 1024 wie in §3.2.

### 3.3 Wertebereiche der Firmware

Die Firmware prüft keinen der Werte (keine Bereichs-, NaN- oder Stabilitätsprüfung). Writer müssen selbst
sicherstellen: alle Werte endlich, Biquad-Pole im Einheitskreis (|Pol| < 1), K₊, K₋, r₊, r₋ > 0.

### 3.4 Formatbefunde an zwei echten Dateien [Datei]

Zwei echte VTSI-Dateien („Datei 1“, „Datei 2“) bestätigen die Formatregeln; konkrete Feldwerte werden hier bewusst
nicht festgehalten:

- Biquad-Koeffizienten sind als f64 gespeichert, die Werte sind aber exakt als f32 darstellbar.
- Alle Felder sind endlich; die Pole beider Biquads liegen im Einheitskreis (stabil); K₊, K₋, r₊, r₋ > 0.
- IR-Lage und -Länge entsprechen dem Standard-Layout aus §3.2 (`ir_a_start`/`ir_a_len`/`ir_b_start`/`ir_b_len`
  = 0 / 128 / 128 / 1024).
- Bytes `+0x0C…+0x13` und alle Bytes ab `+0x1288` sind 0.

---

## 4. Signalfluss der Engine [FW]

### 4.1 Rahmen

- **Abtastrate 44 100 Hz** [Indiz]: Die Engine enthält keine Ratenkonstante, aber ihre drei Klangregler-Filter
  (§4.8) haben bei 44,1 kHz exakt 125 Hz, 800 Hz und 1600 Hz mit Q = 1/√2 bzw. Shelf-Steilheit S = 1; bei 48 kHz
  ergäben sich krumme Werte (136, 871, 1742 Hz).
- **Mono:** Die Engine liest aus dem stereo-verschränkten I/O-Puffer nur den linken (geraden) Kanal. Der rechte
  Eingangskanal geht nicht in das Effektsignal ein; er wird nur im Mix (§4.9) als trockenes Signal seines eigenen
  Kanals verwendet. Das Effektsignal wird auf beide Kanäle geschrieben.
- **Blockweise:** Das System ruft die Engine mit Blöcken von n Frames auf (n vom System vorgegeben, nicht untersucht).
  Der Capture-Kern (§4.2–4.6) läuft nur, wenn n ein Vielfaches von 64 und > 0 ist. Ist n kein Vielfaches von 64, wird
  der Capture-Kern für diesen Block **übersprungen**: das Effektsignal ist dann g_in·x, nur durch EQ und g_out
  geführt. Bei Vielfachen von 64 tragen alle Stufen ihren Zustand über Blockgrenzen; das Ergebnis ist identisch zur
  sample-weisen Verarbeitung.
- **Gleitkomma:** Signal f32. BQ_pre und BQ_post (§4.3) rechnen Zustände und Summen in **f64**; die drei EQ-Biquads
  (§4.8) rechnen in **f32**; Faltung über f32-FFT.
- **Anfangszustände beim Laden** einer gültigen Capture (alle aus [FW]): Zustände von BQ_pre, BQ_post und der drei
  EQ-Biquads = 0; alle Allpass-Zustände und Verzögerungsglieder des Oversamplings = 0; Eingangsverlauf und
  Spektren-Kette der IR-B-Faltung = 0 (alle 16 Partitionen); IR-A-Faltung = 0 für 2 Partitionen (siehe §3.2);
  Arbeitspuffer = 0. Ein Simulator startet also mit allen Zuständen 0. Wird die Capture nicht geladen (§1, +0x12/+0x13),
  bleiben diese Zustände unverändert.

### 4.2 Stufenfolge

```
x_L ─► ×g_in ─► BQ_pre ─► IR A ─► [↑4 ─► NL ─► ↓4] ─► BQ_post ─► IR B ─► EQ Bass ─► EQ Mid ─► EQ Treble ─► ×g_out ═► y_eq ─► Mix ─► Ausgang L, R
        (§4.8)  (§4.3)    (§4.4)   (§4.6)  (§4.5)       (§4.3)    (§4.4)   (§4.8)                                  (§4.8)          (§4.9)
```

Der in der VTSI beschriebene Teil ist `BQ_pre → IR A → ↑4 → NL → ↓4 → BQ_post → IR B` („Capture-Kern“). Die übrigen
Stufen gehören zu den Reglern des Effektmoduls; in Neutralstellung (alle Regler 50, Mix an) sind sie Durchleitung.

### 4.3 Biquads

Direktform II, Nenner mit a0 = 1 normiert, **Pluszeichen-Konvention**:

```
H(z) = (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)

w[n] = x[n] − a1·w[n−1] − a2·w[n−2]
y[n] = b0·w[n] + b1·w[n−1] + b2·w[n−2]
```

Zustände `w` in f64, anfangs 0. (Die Firmware skaliert intern den Eingang mit 1000 und den Ausgang mit 1/1000; das
kürzt sich heraus und ist für einen Simulator ohne Bedeutung.) Ein Biquad mit (1, 0, 0, 0, 0) ist Durchleitung.

### 4.4 IR-Faltung (IR A und IR B)

Mathematisch eine gewöhnliche kausale lineare Faltung **ohne zusätzliche Verzögerung und ohne Skalierung**:

```
y[n] = Σ_{k=0}^{L−1} h[k] · x[n−k]        (L = len, §3.2; die Engine füllt intern auf 64·ceil(len/64) mit Nullen auf)
```

Umsetzung im Gerät (für Simulatoren nicht nötig, nur zum Verständnis): uniform partitionierte Overlap-Save-Faltung.
Blocklänge 64, FFT-Länge 128 (komplex, Vorwärts unskaliert, Rückwärts mit 1/128), je IR-Partition ein vorberechnetes
Spektrum (64 IR-Samples + 64 Nullen), Frequenzbereichs-Verzögerungskette über die letzten P Eingangsblöcke. Ausgabe
sind die letzten 64 Samples des Rücktransformierten Rahmens `[vorheriger Block, aktueller Block]`.
IR A: 128 Samples → 2 Partitionen; IR B: 1024 → 16 Partitionen.

### 4.5 Kennlinie (statische Nichtlinearität)

Asymmetrische Exponential-Sättigung, je Sample (auf der 4-fach überabgetasteten Rate, §4.6):

```
         ⎧  K₊ · (1 − exp(−r₊ · x))     für x > 0
f(x) =   ⎨
         ⎩ −K₋ · (1 − exp( r₋ · x))     für x ≤ 0
```

mit K₊ = `nl_pos_limit`, K₋ = `nl_neg_limit`, r₊ = `nl_pos_rate`, r₋ = `nl_neg_rate`. Eigenschaften:
f(0) = 0; stetig; Steigung bei 0: K₊·r₊ (rechts) bzw. K₋·r₋ (links); Grenzwerte +K₊ für x → +∞ und −K₋ für x → −∞.
Das Gerät rechnet f32 mit `expf`.

Eine exakt lineare Einstellung gibt es nicht. Quasi-linear (für Tests „Durchleitung“): K₊ = K₋ = K, r₊ = r₋ = 1/K
mit großem K (z. B. 10⁴); dann f(x) ≈ x − x²/(2K) für x > 0 (in f64 rechnen, in f32 löscht `1 − exp(…)` Stellen aus).

### 4.6 Oversampling um die Kennlinie

Die Kennlinie läuft mit **4-facher Rate** (176,4 kHz): zweimal 2×-Hochtasten → Kennlinie → zweimal 2×-Heruntertasten.
Alle vier Stufen sind **Polyphasen-Halbbandfilter aus zwei Allpass-Ketten** (IIR, nicht linearphasig). Ihre
Koeffizienten entsprechen exakt (Abweichung nur f32-Rundung) dem bekannten elliptischen Halbband-Entwurf, wie ihn
z. B. die freie Bibliothek HIIR von Laurent de Soras berechnet, mit diesen Entwurfsparametern:

| Stufe | Koeffizienten n | Übergangsbreite tbw |
|---|---|---|
| ↑ 1× → 2× | 7 | 0,05 |
| ↑ 2× → 4× | 5 | 0,10 |
| ↓ 4× → 2× | 4 | 0,12 |
| ↓ 2× → 1× | 6 | 0,06 |

(tbw relativ zur höheren der beiden Raten, Halbband-Grenze bei 0,25 dieser Rate.)

**Koeffizienten berechnen** (n Koeffizienten c₀ … c_{n−1}, aufsteigend sortiert):

```
k  = tan((1 − 2·tbw) · π/4)²
s  = (1 − k²)^(1/4)
e  = ½ · (1 − s) / (1 + s)
q  = e · (1 + e⁴ · (2 + e⁴ · (15 + 150·e⁴)))
N  = 2n + 1
für i = 0 … n−1, m = i + 1:
    num = q^(1/4) · Σ_{j≥0} (−1)^j · q^(j(j+1)) · sin((2j+1)·m·π/N)
    den = ½ + Σ_{j≥1} (−1)^j · q^(j²)  · cos(2j·m·π/N)
    w   = num / den
    x   = √((1 − w²·k) · (1 − w²/k)) / (1 + w²)
    c_i = (1 − x) / (1 + x)
(Reihen abbrechen, wenn der Summand betragsmäßig < 1e−100 ist; in f64 rechnen, dann auf f32 runden.)
```

**Allpass-Abschnitt** mit Koeffizient a (läuft auf der *niedrigeren* Rate der Stufe), Zustand s (anfangs 0):

```
y = a·x + s
s = x − a·y            ⇔  A_a(z) = (a + z⁻¹) / (1 + a·z⁻¹)
```

**Pfade:** Pfad 0 = Kette der Koeffizienten mit geradem Index (c₀, c₂, c₄ …), Pfad 1 = ungerader Index
(c₁, c₃, …); innerhalb eines Pfades nacheinander in aufsteigender Reihenfolge (bei 7 Koeffizienten: Pfad 0 hat 4,
Pfad 1 hat 3).

**2×-Hochtasten:** pro Eingangssample x[k] zwei Ausgangssamples

```
u[2k]   = P0(x)[k]
u[2k+1] = P1(x)[k]
```

**2×-Heruntertasten:** pro zwei Eingangssamples ein Ausgangssample

```
y[k] = ½ · ( P0(u_gerade)[k] + P1(u_ungerade)[k−1] )
       mit u_gerade[k] = u[2k], u_ungerade[k] = u[2k+1], P1(…)[−1] = 0
```

Kontrollwerte (aus eigener Nachrechnung): Gleichanteil-Verstärkung jeder Stufe 1; Durchlass bis 20 kHz flach
(< 0,03 dB); Sperrdämpfung der 1×→2×-Stufe ≈ 93 dB, der 2×→1×-Stufe ≈ 85 dB ab 0,3 der hohen Rate. Die
Gesamtkette (mit f = Identität) hat eine Gruppenlaufzeit von ≈ 4,4 Samples bei 44,1 kHz unter 1 kHz und ≈ 5,4 Samples
bei 10 kHz — diese Laufzeit gehört zum Gerät und muss ein Simulator mitbringen.

### 4.7 Capture-Kern als Gleichung

```
a = h_A ∗ BQ_pre(x)
b = ↓4( f( ↑4(a) ) )
y = h_B ∗ BQ_post(b)
```

### 4.8 Regler des Effektmoduls (Pegel und Klang)

Das Modul hat fünf Regler, Wertebereich 0 … 100, Schritt 1, Vorgabe 50: **Gain, Volume, Bass, Middle, Treble**.

| Regler | Wirkung |
|---|---|
| Gain p | Eingangsverstärkung vor BQ_pre: g_in = 10^(0,024·(p − 50)) → −24 dB … +24 dB, 50 = 1,0 |
| Volume p | Ausgangsverstärkung nach dem EQ: g_out = 10^(0,024·(p − 50)) |
| Bass p | Peaking-EQ 125 Hz, Q = 1/√2, Gewinn G = 0,12·p − 6 dB (±6 dB) |
| Middle p | Peaking-EQ 800 Hz, Q = 1/√2, G = 0,12·p − 6 dB |
| Treble p | High-Shelf 1600 Hz, Steilheit S = 1, G = 0,12·p − 6 dB |

Die EQ-Filter sind die Standardformen aus dem „Audio EQ Cookbook“ (R. Bristow-Johnson) mit A = 10^(G/40),
ω = 2π·f₀/44100, für Peaking α = sin ω / (2Q), für das Shelf α = sin ω / 2 · √2; Koeffizienten durch a0 geteilt,
Direktform II in f32, Nenner-Konvention wie §4.3. Bei G = 0 dB sind alle drei exakt Durchleitung.

ω mit 44 100 Hz gerechnet heißt hier nur: die Firmware enthält die fertigen Werte cos ω und α; die Frequenzen ergeben
sich daraus bei 44,1 kHz [Indiz, §4.1].

Glättung bei Reglerbewegung (für statische Simulation unwichtig): Pro Engine-Aufruf (ein Block von n Frames, n vom
System vorgegeben, §4.1) gehen g_in und g_out linear um höchstens 0,05 auf ihren Zielwert zu; der so erreichte Wert
gilt für den ganzen Block. Die EQ-Gewinne gehen pro Aufruf um höchstens 0,1 dB weiter, die Koeffizienten werden dann
neu berechnet (nur wenn die Abweichung > 0,01 dB ist). Beim Laden stehen alle sofort auf dem Zielwert.

### 4.9 Mix und leere Capture

y_eq = Effektsignal **nach** EQ und **nach** g_out (Diagramm §4.2). Für jeden Frame und jeden Kanal c ∈ {L, R}:

```
Ausgang_c = d_c + (y_eq − d_c) · m
```

d_c = Eingangssignal des Kanals c im I/O-Puffer (trocken, ohne g_in). m = Mischwert: beim Laden **1** (nur Effekt)
[FW]; danach läuft m pro Frame in Schritten von 0,01 auf einen Zielwert zu, den das System bei jedem Aufruf als
Byte übergibt (Wert 0 … 255 als Zahl). Was das System dort übergibt, ist nicht untersucht (vermutlich 1 = Effekt an,
0 = aus, §6).

Ist `ir_a_len` = 0 oder `ir_b_len` = 0, setzt die Engine das Effektsignal auf 0 (bei m = 1: Stille).

### 4.10 Simulator in Neutralstellung

Für den Vergleich mit einem NAM-Modell genügt (Regler alle 50, m = 1):

```
y = h_B ∗ BQ_post( ↓4( f( ↑4( h_A ∗ BQ_pre(x) ) ) ) )      bei 44 100 Hz
```

Testfall „Durchleitung“: BQ_pre = BQ_post = (1, 0, 0, 0, 0), h_A = δ (h_A[0] = 1, sonst 0, Länge 128),
h_B = δ (Länge 1024), Kennlinie quasi-linear (§4.5) → y ≈ x, um ≈ 4,4 Samples verzögert und im Phasengang durch das
Oversampling leicht verbogen (§4.6). Wie Preset Forge das simuliert: §7.

---

## 5. Prüft das Gerät die CRC beim Laden?

**Unbekannt, wahrscheinlich nein.** [FW]

- Die SnapTone-Engine liest weder Magic, `used`, `data_len` noch CRC; sie wertet nur +0x12/+0x13 und die Felder ab
  +0x18 aus (§1, §3.1).
- In der gesamten Firmware 1.8.2 (System- und Modulcode) findet sich keine CRC-16/MODBUS-Routine: weder das Polynom
  als Konstante im Code noch eine CRC-16-Tabelle; ebenso kein Vergleich auf die Kennung `VTSI`.
- Nicht untersucht: der Upload-Empfang (`sub = 0x1C`) selbst und ob er die Bytesumme aus dem Stream-Kopf (§2.1) prüft.
- **Nicht ausgeschlossen:** eine CRC-Berechnung durch eine Hardware-Einheit des Prozessors. Der Prozessortyp wurde
  nicht bestimmt und die Firmware nicht nach Zugriffen auf solche Peripherie durchsucht. Der Algorithmus würde dann
  nicht als Code oder Tabelle auftauchen.

Folge für Writer: CRC und Bytesumme trotzdem immer korrekt setzen — kostet nichts und schützt vor späteren
Firmware-Versionen. Ein Fehler in Kopf-Feldern wird vom Gerät vermutlich **nicht** abgefangen; deshalb Werte vor dem
Senden selbst prüfen (§3.3). Fundstellen stehen in der privaten Arbeitsnotiz.

---

## 6. Offene Punkte

| # | Punkt | Auswirkung |
|---|---|---|
| 1 | Abtastrate 44,1 kHz nur aus den EQ-Konstanten geschlossen, nicht aus einer Ratenkonstante. | Falsche Rate → alle IRs und Filter verstimmt. Gering: Indiz ist eindeutig (drei runde Frequenzen). Am Gerät mit einem Sinus durch eine Test-VTSI bestätigen. |
| 2 | Pegelbezug (siehe §7.4): welchem Spannungspegel am Instrumenteneingang der Wert 1,0 im Engine-Puffer entspricht, und was vor dem Modul in der Kette passiert (PRE/WAH-Slots, Eingangsstufe). | Bestimmt, wie stark die Kennlinie bei echtem Spiel angefahren wird. Der Fit muss mit einem angenommenen Eingangspegel arbeiten; Abgleich über Gain-Regler möglich (±24 dB). Am Gerät messen. |
| 3 | CRC- und Bytesummen-Prüfung beim Upload (§5). | Gering, solange Writer beides korrekt schreiben. |
| 4 | Reaktion des Geräts auf den Upload (Quittung, Flusskontrolle, nötige Pausen); bekanntes Problem „Upload antwortet nicht“ in `docs/sysex-protocol.md`. | Upload kann hängen; Abbruch/Timeout im Client nötig. Am Gerät klären. Stand Client (`src/core/snapToneUpload.ts`): Abbruch/Timeout hinterlässt einen Teil-Stream auf dem Gerät (kein Rollback, keine Abbruch-Nachricht bekannt); `timeoutMs` begrenzt nur die Sendeschleife. Eine Quittung ist nicht bekannt; ersatzweise wird der Slot abgefragt (§2.3). |
| 5 | Bedeutung von +0x12/+0x13 und der übrigen Nullbytes. | Keine, solange 0 geschrieben wird. |
| 6 | Zuordnung der Upload-Slots 0–9 zu den Effektmodulen: siehe §2.3, am Gerät noch zu prüfen (die Firmware hat Module „SnapTone 1“ … „SnapTone 5“ in den Slots DST und AMP, alle mit derselben Engine). Welcher Code den gespeicherten Container an die Engine übergibt, ist nicht verfolgt. | Nur UI-Beschriftung; Signalmodell ist für alle Module gleich. |
| 7 | ~~Rundung der Partitionszahl~~ geklärt: Aufrunden (§3.2). Offen nur: ob das Übergangsverhalten bei IR A mit 3 … 16 Partitionen hörbar ist. | Keine, wenn Writer die Regel aus §3.2 einhalten. |
| 8 | Bedeutung des Mischwert-Ziels (§4.9) und welche Blocklänge n das System verwendet (§4.1; ist sie kein Vielfaches von 64, liefe der Capture-Kern nie). | Keine für den Simulator (§7). Plausibel ist n = 64 oder ein Vielfaches; am Gerät nicht prüfbar ohne Debugzugang. |
| 9 | Das Signalmodell ist aus der Firmware gelesen, nicht am Gerät gemessen. | Simulator = Gerät erst nach einem Hörtest/Messung am Gerät bestätigt. |

---

## 7. Simulator-Konventionen (Preset Forge)

Dieser Abschnitt ist **unsere Festlegung** für den Engine-Simulator und die VTSI-Writer in Preset Forge, keine
Geräte-Tatsache. Er schließt Lücken, die §1–§6 bewusst offen lassen.

### 7.1 Rechengenauigkeit

Der Simulator rechnet durchgehend in **f64** (auch Kennlinie, EQ und Faltung). Die Oversampling-Koeffizienten
(§4.6) werden wie im Gerät auf f32 gerundet und dann in f64 verwendet. Er ist damit nicht bit-gleich zum
Gerät (f32); die Abweichung liegt in der Größenordnung der f32-Rundung und ist für den ESR-Vergleich ohne Bedeutung.

Durchleitungstest (§4.10) in f64: K₊ = K₋ = K = 10⁴, r₊ = r₋ = 1/K, Eingang |x| ≤ 10⁻³. Erwarteter Fehler der Kennlinie
f(x) − x ≈ −x²/(2K) für x > 0 und +x²/(2K) für x < 0 (also ≤ 5·10⁻¹¹ absolut). Vor dem Vergleich den Ausgang um die
Oversampling-Laufzeit (≈ 4,4 Samples, frequenzabhängig, §4.6) ausrichten oder gegen das Ergebnis derselben
Oversampling-Kette mit f(x) = x vergleichen; ein direkter Vergleich mit dem unverzögerten Eingang erreicht keinen
kleinen ESR.

### 7.2 Schnittstelle

- `render(params, input, input_gain)`: `input` **mono**, nur **44 100 Hz** (andere Raten: Aufrufer resampelt
  vorher); `input_gain` linear, Vorgabe 1,0, eigenes Argument und **nicht** Teil von `params` (§7.4).
- Trockensignal im Mix: d = Wert im Engine-Puffer **nach** `input_gain`, **vor** g_in (Mono, d = input_gain·x).
- Mischwert: m = übergebenes Byte direkt als Zahl (wie die Firmware, §4.9), also Byte 1 → m = 1,0; jedes Byte
  0 … 255 ist zulässig, keine Division durch 255. Rechnung in f64 nach §4.9 (Ausgang = d + (y_eq − d)·m).
- Ausgangslänge = Eingangslänge. Intern wird das Ende mit Nullen auf ein Vielfaches von 64 aufgefüllt, verarbeitet
  und wieder abgeschnitten.
- Alle Zustände starten bei 0 (§4.1).
- Statisch: Regler und Mix bleiben auf ihren gespeicherten bzw. übergebenen Werten, keine Automation, keine Glättung.
  Standard: alle Regler 50, m = 1 — dann ist die Kette §4.10.

### 7.3 Zulässige VTSI (Reader und Writer)

`from_vtsi` akzeptiert nur das Standard-Layout, alles andere ist ein Fehler:

- Magic `VTSI`, `used` = 0x1288, `data_len` = 0x1200, CRC stimmt;
- `reserved_12` = `reserved_13` = 0;
- 0 < `ir_a_len` ≤ 128 (≤ 2 Partitionen), 0 < `ir_b_len` ≤ 1024 (≤ 16 Partitionen);
- `start + len` ≤ 1152 für beide IRs (innerhalb des Datenblocks);
- alle Gleitkommawerte endlich.

Writer halten dieselben Regeln ein und schreiben das Layout aus §3.2 (`ir_a_start` = 0, `ir_a_len` = 128,
`ir_b_start` = 128, `ir_b_len` = 1024) sowie die Regeln aus §1 und §3.3.

### 7.4 Eingangspegel

Wie der Gerätepegel auf Engine-Werte abgebildet wird, ist unbekannt (§6 #2). Der Simulator hat deshalb einen
expliziten Parameter `input_gain` (linear, Vorgabe 1,0 = Vollaussteuerung des NAM-Eingangs = 1,0 im Engine-Puffer),
der vor g_in wirkt.

Kalibrierung (späterer Task): ein einziger Skalar `input_gain`, der den ESR zwischen Simulator(Valeton-VTSI) und dem
zugehörigen NAM-Modell über die private Testsammlung minimiert. Das ist eine Black-Box-Messung an Dateien, kein
Wissen aus dem Valeton-Editor. Bis zum Gerätetest bleibt der Pegelbezug offen.

## 8. NAM → SnapTone-Fit (Teil 2)

Der Fit (`wasm/snaptone/src/fit`) erzeugt aus der Antwort eines NAM-Modells auf einen festen Stimulus eine VTSI nach §3/§7.3 durch direkte Optimierung aller Blockparameter gegen den ESR (Verfahren, Herkunft und Ausweichregeln: `docs/snaptone-fit-provenance.md`). Private Abnahme: 14 von 15 Modellen bestehen ihre Grenze. Bekannte Grenze: Der eine Fehlschlag ist ein Overdrive-Pedal-Modell mit geringer Verzerrung, dessen Fit vom Trainingsstimulus schlecht auf das unabhängige Abnahmesignal verallgemeinert (Trainings-ESR deutlich unter dem Bench-ESR).

### 8.1 Browser-Build und `/nam` (Teil 3)

Die Seite `/nam` (öffentlich, aber nicht verlinkt: `noindex`, nicht in Sitemap/Navbar/Hilfe) konvertiert ein `.nam`-Modell komplett im Browser. Das Modell verlässt den Rechner nie.

**Ablauf:** `src/components/nam/NamConverter.tsx` → `convertNam()` (`src/lib/namConvertClient.ts`) startet je Konvertierung einen eigenen Modul-Worker `src/workers/namConvert.worker.ts` und beendet ihn danach (auch bei Abbruch, Fehler oder neuer Datei — kein veralteter Treffer). Der Worker lädt `nam.mjs`/`nam.wasm` (NeuralAmpModelerCore) und `snaptone_web` aus `src/wasm-dist/` und ruft `runConversion()` (`src/core/namConvert.ts`): Modell laden → Inferenz auf den Stimulus → Fit → 8192-Byte-VTSI.

**Worker-Protokoll:**

| Richtung | Nachricht |
|---|---|
| Seite → Worker | `{ type: 'convert', json: string }` (Inhalt der `.nam`-Datei) |
| Worker → Seite | `{ type: 'progress', phase: 'load' \| 'inference' \| 'fit', fraction: 0…1 }` |
| Worker → Seite | `{ type: 'done', result }` — `result: ConvertResult` — `vtsi` (Uint8Array, als Transferable), `trainEsr`, `architecture`, `sampleRate`, `suggestedName`, `timings` |
| Worker → Seite | `{ type: 'error', code }` — Code aus `CONVERT_ERROR_CODES` (`src/core/namMeta.ts`); Unbekanntes, Wasm-Panic oder Worker-`error`-Event → `internal` |

**Assets und CSP:** Der Worker importiert die Module per `new URL('../wasm-dist/….wasm', import.meta.url)`, webpack legt sie content-gehasht unter `/_next/static/media/*.wasm` ab (kein `public/`, damit `public/sw.js` nichts Veraltetes cached). Next liefert sie mit `Content-Type: application/wasm` aus (nötig für `instantiateStreaming`). CSP (`next.config.mjs`): `script-src … 'wasm-unsafe-eval'`, `worker-src 'self'`; keine `blob:`-Worker, kein SharedArrayBuffer, kein COOP/COEP. `node:`-Importe aus `nam.mjs` blendet ein `IgnorePlugin` für `src/wasm-dist` aus.

**Laufzeit** (Chromium/Playwright, Prod-Build auf testbox unter Last, Datei gewählt → Ergebnis inkl. Wasm-Laden, 2026-12-21): `wavenet.nam` 7,3 s, `lstm.nam` 7,0 s, `A2.nam` (SlimmableContainer, 666 KB) 8,0 s — Budget 30 s, geprüft von `tests/e2e/nam.spec.ts` (`NAM_TOTAL_MS=` im Log).

**Upload von `/nam`** (`src/hooks/useSnapToneUpload.ts`): stoppt vor Chunk 1 den Hintergrund-Lader der Preset-Namen (`pauseNameLoading()` am MIDI-Kontext), damit keine Lese-Requests zwischen die Chunks geraten; der Editor bricht beim Verlassen einen laufenden Live-Push/Slot-Write ab. Gesamtbudget `45 × 1,1 s + 5 s`, weil Hintergrund-Tabs die 20-ms-Pausen auf ~1 s drosseln (Hinweis „Tab im Vordergrund lassen“ auf der Seite). `InvalidStateError` beim Senden (USB gezogen) → Fehler `disconnected`. Die Firmware-Version kommt nicht per SysEx (`firmwareValues` ist immer leer), daher steht der Hinweis „getestet ab 1.8“ statisch neben dem Upload.

**Artefakte neu bauen:** Nach jeder Änderung an `wasm/snaptone{,-web}`, `wasm/nam/{CMakeLists.txt,nam_wrapper.*}`, am Submodul-Commit oder an `scripts/build-wasm.sh` muss `scripts/build-wasm.sh` auf testbox laufen und `src/wasm-dist/` (+ `wasm/nam/.submodule-commit`) zurückkopiert und eingecheckt werden; sonst wird `tests/unit/wasm-artifacts.test.ts` rot („wasm artefacts stale“ mit Verweis auf das Skript). Befehle, Quell-Hash und `npm run test:wasm`: `docs/testing.md` Abschnitt „Wasm-Artefakte“.
