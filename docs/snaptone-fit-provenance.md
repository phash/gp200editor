# SnapTone-Fit: Herkunft, Patentrecherche, Clean-Room-Protokoll

> Ingenieurs-Einschätzung, **keine Rechtsberatung**. Kein Freedom-to-Operate-Gutachten.

KEIN RELEVANTES PATENT GEFUNDEN (vorläufig — Datenbankrecherche ausstehend) — die Websuche fand kein einschlägiges Patent, ersetzt aber keine Abfrage in Espacenet/DPMAregister.

## Gate

- Vor Start von Teil 2 prüft Manuel Espacenet und DPMAregister von Hand.
- Anmelder: Kemper (eingegrenzt mit „profil*“ oder per CPC), Changsha Hotone / 长沙幻音, Hotone, Valeton.
- Ergebnisse kommen mit Datum in die Treffertabelle dieses Dokuments.
- Vor einer EU-Veröffentlichung ist ein Gutachten eines Patentanwalts optional.
- Findet die Prüfung einen relevanten Treffer: stoppen und Rücksprache.

## Patent search

- **Datum:** 2026-12-20
- **Gegenstand:** unser eigenes Verfahren (Spec §5.3): NAM-Modell -> Blockmodell (Biquad -> kurzes FIR -> 4x übersampelte statische Exponential-Sättigungskennlinie -> Biquad -> langes FIR, plus EQ), gefittet per Standard-Systemidentifikation (Exponential-Sweeps, Mehrpegelmessung, direkte ESR-Optimierung gegen die NAM-Ausgabe); Ziel EU/DE.
- **Datenbanken/Quellen:** Websuche (Treffer aus Google Patents, USPTO-Seiten, Justia-Markenregister, Herstellerseiten, Fachliteratur); Google-Patents-Einzelseite US11532318B2 per Abruf gelesen. **Nicht möglich:** direkte Abfragen von Espacenet, DPMA, EPO Register, CNIPA (nur über interaktive Suchmasken, hier nicht erreichbar).
- **Anmeldernamen:** Hotone, Valeton, Changsha Hotone Audio Co., Ltd. (Markeninhaber VALETON/AMPERO laut Justia), 长沙幻音科技有限公司 (laut Handelsregisterauszug-Aggregator deckungsgleich mit Changsha Hotone), Shenzhen Hotone.
- **Suchanfragen (Auswahl):**
  1. `Hotone Audio patent amplifier modeling capture neural network guitar effects pedal`
  2. `patents.google.com "Hotone" OR "Valeton" guitar effect pedal patent assignee`
  3. `"Changsha Hotone" OR "长沙幻音科技" patent audio effect processor CN`
  4. `湖南 长沙 Hotone 音频 专利 吉他 效果器 音箱 建模`
  5. `patent profiling guitar amplifier Kemper "profiling" amplifier model patent US EP`
  6. `Kemper GmbH patent "Method and device for generating" amplifier profile "profiling" EP DE US granted claims`
  7. `patent neural network amplifier emulation guitar "Wiener-Hammerstein" model identification`
  8. `patent "neural amp" OR "amplifier capture" guitar modeling machine learning Neural DSP OR "Tone X" OR IK Multimedia OR Positive Grid patent granted`
  9. `Farina 2000 simultaneous measurement of impulse response and distortion with a swept-sine technique; Novak 2010 nonlinear system identification using exponential swept-sine signal`
- **Nicht abgedeckt (Lücke):** CPC-Klassensuche (G10H 1/16, G10H 1/0091, H03G 3/00; G10H 3/18 und G10L ebenfalls ungeprüft) und Volltext in Espacenet/DPMA/CNIPA konnten nicht ausgeführt werden.

### Treffer

| Nummer | Titel | Anmelder | Status | Hauptanspruch (1 Satz) | Relevant für unsere Methode? |
|---|---|---|---|---|---|
| (keiner gefunden) | Hotone/Valeton/Changsha Hotone Audio | Changsha Hotone Audio | in der Websuche keine Patentschrift gefunden (Hotone nennt CDCM HD / F.I.R.E. als proprietär, Whitepaper veröffentlicht; Patentstatus unbekannt) | – | **unklar**: Nichtfund in Websuche ist kein Beleg für Nichtexistenz; CNIPA-Gebrauchsmuster/Patente nicht prüfbar |
| US11532318B2 (Familie laut Suchtreffer, nicht geprüft: US12620407B2, PL3828878T3, US19/666,921; EP3828878B1 als erteilt gelesen) | Neural modeler of audio systems | Neural DSP Technologies Oy | US erteilt (Priorität 2019-11-29, Anmeldung 2020-01-09), EP erteilt (B1), PL | Verfahren, bei dem ein neuronales Netz mit Wiener-Hammerstein-Topologie (nichtlinear + zwei lineare Aspekte) das Referenz-Audiosystem im Zeitbereich vorhersagt, mit perzeptuellem Verlust im Frequenzbereich trainiert wird und eine neuronale Modelldatei ausgibt | **nein (mit Vorbehalt)**: unser Fit ist kein neuronales Netz, kein perzeptueller Frequenzbereichs-Verlust (wir minimieren ESR), keine Netz-Modelldatei; Anspruchswortlaut des EP-B1 nicht im Detail geprüft. Vorsicht bei „Wiener-Hammerstein + Training" in der Formulierung unserer Doku |
| Kemper „Profiling" (Nummer nicht ermittelt; Kemper GmbH) | Profiling-Verfahren für Verstärker (laut Forum: Verstärker+Box als ein nichtlineares System mit Testsignalen) | Kemper GmbH | erteilt laut Herstellerwerbung („patented"), Länder/Nummer unbekannt | nicht verifiziert | **unklar**: Nummer/Ansprüche nicht gefunden; Ansprüche beziehen sich vermutlich auf Messung eines realen Verstärkers mit Testsignalen, nicht auf NAM-Konvertierung; Prüfung in Espacenet nötig |
| (kein Treffer) | Native Instruments „Intelligent Circuit Modeling" | Native Instruments | Blog erwähnt Patentanmeldung, keine Nummer | – | unklar, vermutlich neuronale Schaltungsmodellierung, nicht Blockmodell |

Neural DSP: nur die obige Familie in den Suchtreffern (Query 8). IK Multimedia und Positive Grid wurden nur in Query 8 mitgesucht; keine Treffer, keine eigene Recherche.

## Prior art

- Farina, A. (2000): *Simultaneous measurement of impulse response and distortion with a swept-sine technique*, AES Preprint 5093 — Exponential-Sweep trennt lineare Impulsantwort und Verzerrungsordnungen.
- Novák, Simon, Kadlec, Lotton (2010): *Nonlinear System Identification Using Exponential Swept-Sine Signal*, IEEE Trans. Instrum. Meas. 59(8), 2220–2229 (DOI 10.1109/TIM.2009.2031836) — Identifikation von Hammerstein-Modellen per Sweep.
- Schmitz, T. (2019): *Nonlinear Modeling of the Guitar Signal Chain*, PhD, Univ. Liège — Hammerstein-Verfahren vs. neuronale Netze für Gitarrenverstärker.
- Schmitz & Embrechts (2018): LSTM-Emulation eines Röhrenverstärkers (arXiv 1804.07145).
- „DDSP Guitar Amp: Interpretable Guitar Amplifier Modeling“ (arXiv 2408.11405, 2024) — Kaskade aus Wiener-Hammerstein-Blöcken.
- Kemper Profiler (seit 2011) als gewerblicher Stand der Technik für „Profiling" von Verstärkern.
- Neural Amp Modeler (offen, MIT) und GuitarML als offene Referenzen.

Diese Literatur kann begrenzen, was ein Patent auf Sweep-/WH-Identifikation beanspruchen darf (rechtlich zu bestätigen).

## Grenzen und Empfehlung

- Websuche statt Datenbankabfrage; Hotone-Patente (v. a. CN) und Kemper-Nummern unbestätigt.
- Empfehlung: siehe Abschnitt „Gate“ (eine gemeinsame CPC-Liste: siehe „Nicht abgedeckt“).
- Das **Format** (VTSI/Capture-Datei) ist Interoperabilität; Patente auf Dateiformate sind nicht aufgefallen, Urheber-/Markenfragen gesondert (keine Valeton-Binaries/Assets im Repo).

## Clean-room record

(Wird in Teil 2 fortgeschrieben.)

- **Interop-Spec `docs/snaptone-vtsi.md`:** geschrieben ausschließlich aus Firmware-Dekompilat und VTSI-Dateien (Task 4); Lesbarkeitsprüfung durch einen Agenten, der nur die Spec gelesen hat.
- **Engine-Simulator `wasm/snaptone/src/engine.rs`:** geschrieben ausschließlich aus `docs/snaptone-vtsi.md` (Task 6).
- **Bench/Baseline (Task 7):** Der Autor kannte die private Editor-Fit-Reimplementierung (fitpy) und das Orakel; öffentlich ausgegeben wird nur der generische ESR-Bench (`bench.rs`, `snaptone-bench`). Dieser Autor darf nicht zum Teil-2-Fit beitragen.
- **Teil-2-Fit-Autoren:** dürfen lesen: `docs/snaptone-vtsi.md`, öffentlichen Code in `wasm/snaptone`, NAM-Testmodelle, öffentliche Literatur. Nie: `~/claude/gp200-re/fitpy`, `notes/fit`, `notes/engine`, Firmware-/Editor-Material, `samples/nam/oracle`.
