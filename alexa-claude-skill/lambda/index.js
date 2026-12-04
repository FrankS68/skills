// Alexa-Skill "Claude Chat": leitet gesprochene Fragen an Claude oder Mistral weiter.
// Umschalten im Gespräch mit "nimm Mistral" / "nimm Claude".
//
// Beide APIs werden direkt per HTTPS aufgerufen statt über das Anthropic-SDK:
// Das SDK braucht Node 20+, Alexa-hosted Skills laufen aber auf einer älteren
// Node-Version, und dort stürzt der Skill schon beim Laden ab.
const Alexa = require("ask-sdk-core");
const https = require("https");
const config = require("./config");

// Alexa wartet höchstens ~8 s auf den Skill. Lieber selbst sauber abbrechen
// als stumm aus dem Skill zu fliegen. Kein Retry: dafür reicht die Zeit nicht.
const TIMEOUT_MS = 7000;
const HISTORY_TURNS = typeof config.HISTORY_TURNS === "number" ? config.HISTORY_TURNS : 5;
const REPROMPT = "Noch eine Frage?";

// ---------------------------------------------------------------------------
// Anbieter
// ---------------------------------------------------------------------------

const hasKey = (key) => typeof key === "string" && key.length > 0 && !key.endsWith("...");

const CLAUDE_MODEL = config.MODEL || "claude-opus-5-5";
const CLAUDE_EFFORT = config.EFFORT || "low";
// Server-seitige Fallbacks bei Ablehnungen gibt es nicht für Haiku.
const CLAUDE_FALLBACKS = !CLAUDE_MODEL.startsWith("claude-haiku");

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";

const MISTRAL_MODEL = config.MISTRAL_MODEL || "mistral-small-latest";
const MISTRAL_URL = "https://api.mistral.ai/v1/chat/completions";

// Einheitliche Fehlerarten, damit errorSpeech() nicht pro Anbieter unterscheiden muss.
class ProviderError extends Error {
  constructor(kind, message, cause) {
    super(message);
    this.kind = kind; // "timeout" | "auth" | "rate" | "connection" | "api"
    this.cause = cause;
  }
}

// HTTP-Status in eine Fehlerart übersetzen und bei Nicht-2xx werfen, sonst JSON liefern.
function parseResponse(name, res) {
  if (res.status < 200 || res.status >= 300) {
    let kind =
      res.status === 401 || res.status === 403 ? "auth" : res.status === 429 ? "rate" : "api";
    // Anthropic meldet fehlendes Guthaben als 400, Mistral als 402.
    if (res.status === 402 || /credit balance|insufficient|quota/i.test(res.text)) kind = "credit";
    throw new ProviderError(kind, name + " HTTP " + res.status + ": " + res.text.slice(0, 300));
  }
  try {
    return JSON.parse(res.text);
  } catch (err) {
    throw new ProviderError("api", name + " lieferte kein JSON", err);
  }
}

async function askClaude(system, prompt) {
  const headers = {
    "x-api-key": config.ANTHROPIC_API_KEY,
    "anthropic-version": "2026-10-21",
  };
  const payload = {
    model: CLAUDE_MODEL,
    max_tokens: 1024,
    system: system,
    output_config: { effort: CLAUDE_EFFORT },
    messages: [{ role: "user", content: prompt }],
  };
  if (CLAUDE_FALLBACKS) {
    // Lehnt das Modell aus Sicherheitsgründen ab, springt serverseitig ein anderes ein.
    headers["anthropic-beta"] = "server-side-fallback-2026-07-01";
    payload.fallbacks = "default";
  }

  const data = parseResponse("Claude", await postJson(CLAUDE_URL, headers, payload));
  if (data.stop_reason === "refusal") {
    return "Dazu kann ich leider nichts sagen.";
  }
  return (data.content || [])
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join(" ");
}

// Sicherer Zugriff auf verschachtelte Felder, z. B. dig(data, "choices", 0, "message").
// (Ersetzt den ?.-Operator, den der Editor der Alexa-Console nicht kennt.)
function dig(obj) {
  for (let i = 1; i < arguments.length; i++) {
    if (obj === null || obj === undefined) return undefined;
    obj = obj[arguments[i]];
  }
  return obj;
}

// HTTPS-POST mit Timeout, ohne fetch (läuft auch auf älteren Node-Versionen).
function postJson(url, headers, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const req = https.request(
      url,
      {
        method: "POST",
        headers: Object.assign(
          { "Content-Type": "application/json", Accept: "application/json", "Content-Length": Buffer.byteLength(body) },
          headers
        ),
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode, text: text });
        });
      }
    );
    // Gesamt-Timeout für Verbindung + Antwort (das timeout-Feld von https gilt nur für Leerlauf).
    const timer = setTimeout(
      () => req.destroy(new ProviderError("timeout", "Timeout nach " + TIMEOUT_MS + " ms")),
      TIMEOUT_MS
    );
    req.on("error", (err) => {
      clearTimeout(timer);
      reject(err instanceof ProviderError ? err : new ProviderError("connection", err.message, err));
    });
    req.end(body);
  });
}

async function askMistral(system, prompt) {
  const res = await postJson(
    MISTRAL_URL,
    { Authorization: "Bearer " + config.MISTRAL_API_KEY },
    {
      model: MISTRAL_MODEL,
      max_tokens: 1024,
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
    }
  );
  const data = parseResponse("Mistral", res);
  const content = dig(data, "choices", 0, "message", "content");
  // content ist meist ein String, kann bei manchen Modellen aber ein Array von Teilen sein.
  if (Array.isArray(content)) {
    return content
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join(" ");
  }
  return typeof content === "string" ? content : "";
}

const PROVIDERS = {
  claude: { name: "Claude", spoken: "Claude", ask: askClaude, ready: () => hasKey(config.ANTHROPIC_API_KEY) },
  mistral: { name: "Mistral", spoken: "Mistral", ask: askMistral, ready: () => hasKey(config.MISTRAL_API_KEY) },
};

const DEFAULT_PROVIDER = PROVIDERS[config.DEFAULT_PROVIDER] ? config.DEFAULT_PROVIDER : "claude";

function currentProvider(attrs) {
  return PROVIDERS[attrs.provider] ? attrs.provider : DEFAULT_PROVIDER;
}

// ---------------------------------------------------------------------------
// Prompt und Sprachausgabe
// ---------------------------------------------------------------------------

function systemPrompt(name) {
  return `Du bist ${name} und sprichst über einen Amazon-Echo-Lautsprecher mit einer Person auf Deutsch.
Deine Antwort wird vorgelesen. Deshalb gilt:
- Antworte kurz: meistens ein bis drei Sätze, höchstens etwa 80 Wörter, außer die Person bittet ausdrücklich um mehr.
- Kein Markdown, keine Listenzeichen, keine Überschriften, keine Emojis, keine URLs. Schreibe Zahlen und Abkürzungen so, wie man sie ausspricht.
- Die Frage stammt aus einer Spracherkennung. Das einleitende Fragewort fehlt oft, und einzelne Wörter können falsch erkannt sein. Deute die Frage wohlwollend. Frage nur nach, wenn sie wirklich nicht zu verstehen ist.
- Im bisherigen Gespräch kann auch ein anderer Assistent geantwortet haben. Du kannst auf seine Antworten eingehen.
- Du hast keinen Zugriff auf das Internet, Uhrzeit, Wetter oder Smart-Home-Geräte. Sag das kurz, wenn danach gefragt wird.`;
}

// Welche Wörter vor dem erkannten Text standen (siehe Interaction Model).
// Alexa liefert nur den Rest des Satzes, deshalb geben wir dem Modell den Hinweis mit.
const LEAD_WORDS = {
  FrageIntent: null,
  WasIntent: "was",
  WerIntent: "wer",
  WieIntent: "wie",
  WarumIntent: "warum / wieso / weshalb",
  WannIntent: "wann",
  WoIntent: "wo / woher / wohin",
  WelcheIntent: "welche / welcher / welches",
  WievielIntent: "wie viel / wie viele",
  KannIntent: "kann / können / kannst du",
  IstIntent: "ist / sind / gibt es",
};

function buildPrompt(question, leadWords, history) {
  let text = "";
  if (history.length > 0) {
    text += "Bisheriges Gespräch:\n";
    for (const turn of history) {
      text += `Person: ${turn.q}\n${turn.by || "Assistent"}: ${turn.a}\n`;
    }
    text += "\n";
  }
  text += leadWords
    ? `Neue Frage (begann mit einem dieser Wörter: ${leadWords}): ${question}`
    : `Neue Frage: ${question}`;
  return text;
}

// Markdown-Reste entfernen und für SSML escapen, damit Alexa nichts Seltsames vorliest.
function toSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_#`>]/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 6000)
    .replace(/&/g, " und ")
    .replace(/</g, " kleiner als ")
    .replace(/>/g, " größer als ");
}

function errorSpeech(err, name) {
  switch (err instanceof ProviderError ? err.kind : null) {
    case "timeout":
      return `${name} hat zu lange gebraucht. Stell die Frage bitte etwas kürzer oder noch einmal.`;
    case "auth":
      return `Der API-Schlüssel für ${name} ist ungültig. Bitte prüfe die Datei config punkt j s.`;
    case "rate":
      return `${name} ist gerade ausgelastet oder das Guthaben ist aufgebraucht. Versuch es gleich noch einmal.`;
    case "credit":
      return `Auf deinem ${name}-Konto ist kein Guthaben mehr. Bitte lade in der Konsole des Anbieters Guthaben auf.`;
    case "connection":
      return `Ich erreiche ${name} gerade nicht.`;
    case "api":
      return `Bei ${name} ist ein Fehler aufgetreten.`;
    default:
      return "Da ist leider etwas schiefgegangen.";
  }
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

const isIntent = (input, ...names) =>
  Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
  names.includes(Alexa.getIntentName(input.requestEnvelope));

const LaunchRequestHandler = {
  canHandle(input) {
    return Alexa.getRequestType(input.requestEnvelope) === "LaunchRequest";
  },
  handle(input) {
    const p = PROVIDERS[currentProvider(input.attributesManager.getSessionAttributes())];
    return input.responseBuilder
      .speak(`Hallo, hier ist ${p.spoken}. Was möchtest du wissen?`)
      .reprompt("Frag mich einfach etwas, zum Beispiel: warum ist der Himmel blau?")
      .getResponse();
  },
};

const AskHandler = {
  canHandle(input) {
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      Object.prototype.hasOwnProperty.call(LEAD_WORDS, Alexa.getIntentName(input.requestEnvelope))
    );
  },
  async handle(input) {
    const intentName = Alexa.getIntentName(input.requestEnvelope);
    const question = (Alexa.getSlotValue(input.requestEnvelope, "query") || "").trim();
    if (!question) {
      return input.responseBuilder
        .speak("Das habe ich nicht verstanden. Was möchtest du wissen?")
        .reprompt(REPROMPT)
        .getResponse();
    }

    const attrs = input.attributesManager.getSessionAttributes();
    const history = Array.isArray(attrs.history) ? attrs.history : [];
    const provider = PROVIDERS[currentProvider(attrs)];

    if (!provider.ready()) {
      return input.responseBuilder
        .speak(`Für ${provider.spoken} ist noch kein API-Schlüssel eingetragen.`)
        .reprompt(REPROMPT)
        .getResponse();
    }

    let answer;
    try {
      const lead = LEAD_WORDS[intentName];
      answer = (await provider.ask(systemPrompt(provider.name), buildPrompt(question, lead, history))).trim();
    } catch (err) {
      console.error(`${provider.name}-Fehler:`, err);
      return input.responseBuilder.speak(errorSpeech(err, provider.spoken)).reprompt(REPROMPT).getResponse();
    }
    if (!answer) answer = "Darauf habe ich gerade keine Antwort.";

    const lead = LEAD_WORDS[intentName];
    history.push({
      q: lead ? `${lead.split(" / ")[0]} ${question}` : question,
      a: answer,
      by: provider.name,
    });
    attrs.history = history.slice(-HISTORY_TURNS);
    input.attributesManager.setSessionAttributes(attrs);

    return input.responseBuilder.speak(toSpeech(answer)).reprompt(REPROMPT).getResponse();
  },
};

const SwitchProviderHandler = {
  canHandle(input) {
    return isIntent(input, "AnbieterWechselIntent");
  },
  handle(input) {
    const slot = Alexa.getSlot(input.requestEnvelope, "anbieter");
    // Aufgelöste ID aus dem Slot-Typ ANBIETER (Synonyme wie "le chat" -> mistral).
    const authorities = dig(slot, "resolutions", "resolutionsPerAuthority") || [];
    const match = authorities.find((r) => dig(r, "status", "code") === "ER_SUCCESS_MATCH");
    const resolved = dig(match, "values", 0, "value", "id");
    const key = resolved || ((slot && slot.value) || "").toLowerCase().trim();
    const provider = PROVIDERS[key];

    if (!provider) {
      return input.responseBuilder
        .speak("Ich kann zu Claude oder Mistral wechseln. Wen möchtest du?")
        .reprompt("Sag zum Beispiel: nimm Mistral.")
        .getResponse();
    }
    if (!provider.ready()) {
      return input.responseBuilder
        .speak(`Für ${provider.spoken} ist noch kein API-Schlüssel eingetragen. Ich bleibe deshalb beim bisherigen Assistenten.`)
        .reprompt(REPROMPT)
        .getResponse();
    }

    const attrs = input.attributesManager.getSessionAttributes();
    attrs.provider = key;
    input.attributesManager.setSessionAttributes(attrs);
    return input.responseBuilder
      .speak(`Okay, ab jetzt antwortet ${provider.spoken}. Was möchtest du wissen?`)
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const WhoIsActiveHandler = {
  canHandle(input) {
    return isIntent(input, "WerAntwortetIntent");
  },
  handle(input) {
    const key = currentProvider(input.attributesManager.getSessionAttributes());
    const other = key === "claude" ? "Mistral" : "Claude";
    return input.responseBuilder
      .speak(`Gerade antwortet ${PROVIDERS[key].spoken}. Mit nimm ${other} kannst du wechseln.`)
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const NewTopicHandler = {
  canHandle(input) {
    return isIntent(input, "NeuesThemaIntent");
  },
  handle(input) {
    const attrs = input.attributesManager.getSessionAttributes();
    attrs.history = [];
    input.attributesManager.setSessionAttributes(attrs);
    return input.responseBuilder
      .speak("Okay, neues Thema. Was möchtest du wissen?")
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const HelpHandler = {
  canHandle(input) {
    return isIntent(input, "AMAZON.HelpIntent");
  },
  handle(input) {
    return input.responseBuilder
      .speak(
        "Stell mir eine Frage, zum Beispiel: wer hat die Glühbirne erfunden, oder: erkläre mir Photosynthese. " +
          "Mit nimm Mistral oder nimm Claude wechselst du den Assistenten. " +
          "Mit neues Thema vergesse ich das bisherige Gespräch, mit stopp beende ich den Skill."
      )
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const FallbackHandler = {
  canHandle(input) {
    return isIntent(input, "AMAZON.FallbackIntent");
  },
  handle(input) {
    return input.responseBuilder
      .speak("Das habe ich nicht verstanden. Beginne deine Frage am besten mit was, wer, wie oder warum.")
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const StopHandler = {
  canHandle(input) {
    return isIntent(input, "AMAZON.CancelIntent", "AMAZON.StopIntent", "AMAZON.NavigateHomeIntent");
  },
  handle(input) {
    return input.responseBuilder.speak("Bis bald!").withShouldEndSession(true).getResponse();
  },
};

const SessionEndedHandler = {
  canHandle(input) {
    return Alexa.getRequestType(input.requestEnvelope) === "SessionEndedRequest";
  },
  handle(input) {
    return input.responseBuilder.getResponse();
  },
};

const ErrorHandler = {
  canHandle() {
    return true;
  },
  handle(input, error) {
    console.error("Skill-Fehler:", error);
    return input.responseBuilder
      .speak("Da ist leider etwas schiefgegangen.")
      .reprompt(REPROMPT)
      .getResponse();
  },
};

exports.handler = Alexa.SkillBuilders.custom()
  .addRequestHandlers(
    LaunchRequestHandler,
    AskHandler,
    SwitchProviderHandler,
    WhoIsActiveHandler,
    NewTopicHandler,
    HelpHandler,
    FallbackHandler,
    StopHandler,
    SessionEndedHandler
  )
  .addErrorHandlers(ErrorHandler)
  .withCustomUserAgent("alexa-claude-skill/1.1")
  .lambda();
