# Claude Chat: Claude auf deinem Echo

Ein privater Alexa-Skill, der deine Fragen an Claude weiterleitet und die Antwort vorliest.

**So sprichst du ihn an:**

- „Alexa, öffne Claude Chat“ startet ein Gespräch. Danach kannst du ohne „Alexa“ weiterfragen, solange der Echo zuhört.
- „Alexa, frag Claude Chat, warum der Himmel blau ist“ stellt eine einzelne Frage.
- Im Gespräch: „neues Thema“ vergisst den bisherigen Verlauf, „stopp“ beendet den Skill.

> Ein eigenes Weckwort wie „Hey Claude“ lässt Amazon nicht zu. „Alexa, frag Claude Chat …“ ist das Nächstbeste.

## Was du brauchst

1. Ein **Amazon-Konto**, das auch auf deinem Echo angemeldet ist.
2. Einen **Anthropic-API-Key** von <https://console.anthropic.com> (Bereich „API Keys“) mit etwas Guthaben. Die API wird pro Nutzung abgerechnet und ist **nicht** in einem Claude-Pro- oder Max-Abo enthalten. Eine kurze Frage mit Opus 5.5 kostet grob einen Cent, mit Haiku 5.5 nur einen Bruchteil davon.

## Einrichtung (Alexa-hosted, ohne eigenen AWS-Account)

### 1. Skill anlegen
1. Öffne <https://developer.amazon.com/alexa/console/ask> und melde dich mit **demselben Amazon-Konto** an wie auf dem Echo.
2. **Create Skill**:
   - Name: `Claude Chat`
   - Primary locale: **German (DE)**
   - Type of experience: *Other* → Model: **Custom**
   - Hosting service: **Alexa-hosted (Node.js)**, Region: *EU (Ireland)*
   - Template: **Start from Scratch**
3. Warte, bis der Skill angelegt ist (etwa 1 Minute).

### 2. Interaction Model einfügen
1. Links **Interaction Model → JSON Editor**.
2. Den gesamten Inhalt durch [`skill-package/interactionModels/custom/de-DE.json`](skill-package/interactionModels/custom/de-DE.json) ersetzen.
3. **Save**, dann **Build skill**. Der Build dauert ein bis zwei Minuten.

Den Aufrufnamen „claude chat“ kannst du unter *Invocations → Skill Invocation Name* ändern. Er muss aus mindestens zwei Wörtern bestehen.

### 3. Code einfügen
1. Oben auf den Reiter **Code** wechseln.
2. `index.js` und `package.json` jeweils komplett durch die Dateien aus [`lambda/`](lambda/) ersetzen.
3. Links im Ordner `lambda` eine neue Datei **`config.js`** anlegen und den Inhalt von [`lambda/config.example.js`](lambda/config.example.js) hineinkopieren. Bei `ANTHROPIC_API_KEY` deinen Key eintragen.
4. **Save**, dann **Deploy**. Beim ersten Deploy werden die Pakete installiert, das dauert etwas.

### 4. Testen
1. Reiter **Test**, oben *Skill testing is enabled in:* auf **Development** stellen.
2. Eintippen oder sprechen: `öffne claude chat`, danach `warum ist der himmel blau`.
3. Wenn das klappt, funktioniert der Skill auch auf jedem Echo in deinem Konto. Veröffentlichen musst du nichts.

## Anpassen

In `config.js`:

| Einstellung | Bedeutung |
|---|---|
| `MODEL` | `claude-opus-5-5` (Standard, am klügsten) oder `claude-haiku-5-5` (schneller, viel günstiger) |
| `EFFORT` | Denktiefe: `low` (Standard) oder `medium`. Höher ist langsamer. |
| `HISTORY_TURNS` | Wie viele frühere Fragen Claude im Gespräch kennt |

Die Antwortlänge und den Ton steuerst du über `SYSTEM_PROMPT` in `index.js`.

## Wenn etwas nicht klappt

| Was Alexa sagt | Ursache und Lösung |
|---|---|
| „Das hat zu lange gedauert“ | Alexa wartet höchstens etwa 8 Sekunden. `MODEL` auf `claude-haiku-5-5` stellen oder `EFFORT` auf `low` lassen. |
| „Der API-Schlüssel … ist ungültig“ | Key in `config.js` prüfen, danach erneut **Deploy**. |
| „Ich erreiche Claude gerade nicht“ / „Fehler aufgetreten“ | Guthaben in der Anthropic Console prüfen. Details findest du im Code-Reiter unter **CloudWatch Logs**. |
| „Das habe ich nicht verstanden“ | Frage mit *was, wer, wie, warum, wann, wo, welche* oder *erkläre mir / sag mir* beginnen. Andere Satzanfänge erkennt Alexa nicht als Frage. |
| Der Skill startet gar nicht | Unter **Test** muss *Development* aktiv sein, und Echo und Developer Console müssen dasselbe Amazon-Konto nutzen. |

## Gut zu wissen

- **Datenschutz:** Deine Fragen gehen über Amazon an Anthropic. Amazon speichert die Sprachaufnahmen wie bei jedem Alexa-Skill.
- **Der Key steckt in `config.js`.** Der Skill bleibt privat, gib diese Datei aber nicht weiter. Bei Anthropic kannst du für den Key ein Ausgabenlimit setzen.
- Claude hat in diesem Skill **keinen Internetzugriff** und kann keine Smart-Home-Geräte steuern. Dafür bleibt die normale Alexa zuständig.
