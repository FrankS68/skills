// Alexa-Skill "Claude Chat": leitet gesprochene Fragen an die Claude-API weiter.
const Alexa = require("ask-sdk-core");
const Anthropic = require("@anthropic-ai/sdk");
const config = require("./config");

const client = new Anthropic({
  apiKey: config.ANTHROPIC_API_KEY,
  // Alexa wartet höchstens ~8 s auf den Skill. Lieber selbst sauber abbrechen
  // als stumm aus dem Skill zu fliegen. Kein Retry: dafür reicht die Zeit nicht.
  timeout: 7000,
  maxRetries: 0,
});

const MODEL = config.MODEL || "claude-opus-5-5";
const EFFORT = config.EFFORT || "low";
const HISTORY_TURNS = config.HISTORY_TURNS ?? 5;
// Server-seitige Fallbacks bei Ablehnungen gibt es nicht für Haiku.
const USE_FALLBACKS = !MODEL.startsWith("claude-haiku");

const SYSTEM_PROMPT = `Du bist Claude und sprichst über einen Amazon-Echo-Lautsprecher mit einer Person auf Deutsch.
Deine Antwort wird vorgelesen. Deshalb gilt:
- Antworte kurz: meistens ein bis drei Sätze, höchstens etwa 80 Wörter, außer die Person bittet ausdrücklich um mehr.
- Kein Markdown, keine Listenzeichen, keine Überschriften, keine Emojis, keine URLs. Schreibe Zahlen und Abkürzungen so, wie man sie ausspricht.
- Die Frage stammt aus einer Spracherkennung. Das einleitende Fragewort fehlt oft, und einzelne Wörter können falsch erkannt sein. Deute die Frage wohlwollend. Frage nur nach, wenn sie wirklich nicht zu verstehen ist.
- Du hast keinen Zugriff auf das Internet, Uhrzeit, Wetter oder Smart-Home-Geräte. Sag das kurz, wenn danach gefragt wird.`;

// Welche Wörter vor dem erkannten Text standen (siehe Interaction Model).
// Alexa liefert nur den Rest des Satzes, deshalb geben wir Claude den Hinweis mit.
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

const REPROMPT = "Noch eine Frage?";

function buildPrompt(question, leadWords, history) {
  let text = "";
  if (history.length > 0) {
    text += "Bisheriges Gespräch:\n";
    for (const turn of history) {
      text += `Person: ${turn.q}\nClaude: ${turn.a}\n`;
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

async function askClaude(prompt) {
  const params = {
    model: MODEL,
    max_tokens: 1024,
    system: SYSTEM_PROMPT,
    output_config: { effort: EFFORT },
    messages: [{ role: "user", content: prompt }],
  };
  const response = USE_FALLBACKS
    ? await client.beta.messages.create({
        ...params,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      })
    : await client.messages.create(params);

  if (response.stop_reason === "refusal") {
    return "Dazu kann ich leider nichts sagen.";
  }
  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join(" ");
  return text.trim() || "Darauf habe ich gerade keine Antwort.";
}

function errorSpeech(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return "Das hat zu lange gedauert. Stell die Frage bitte etwas kürzer oder noch einmal.";
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return "Der API-Schlüssel für Claude ist ungültig. Bitte prüfe die Datei config punkt j s.";
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "Claude ist gerade ausgelastet. Versuch es gleich noch einmal.";
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "Ich erreiche Claude gerade nicht.";
  }
  if (err instanceof Anthropic.APIError) {
    return "Bei Claude ist ein Fehler aufgetreten.";
  }
  return "Da ist leider etwas schiefgegangen.";
}

const LaunchRequestHandler = {
  canHandle(input) {
    return Alexa.getRequestType(input.requestEnvelope) === "LaunchRequest";
  },
  handle(input) {
    return input.responseBuilder
      .speak("Hallo, hier ist Claude. Was möchtest du wissen?")
      .reprompt("Frag mich einfach etwas, zum Beispiel: warum ist der Himmel blau?")
      .getResponse();
  },
};

const AskClaudeHandler = {
  canHandle(input) {
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      Object.hasOwn(LEAD_WORDS, Alexa.getIntentName(input.requestEnvelope))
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

    let answer;
    try {
      answer = await askClaude(buildPrompt(question, LEAD_WORDS[intentName], history));
    } catch (err) {
      console.error("Claude-Fehler:", err);
      return input.responseBuilder.speak(errorSpeech(err)).reprompt(REPROMPT).getResponse();
    }

    const lead = LEAD_WORDS[intentName];
    history.push({ q: lead ? `${lead.split(" / ")[0]} ${question}` : question, a: answer });
    attrs.history = history.slice(-HISTORY_TURNS);
    input.attributesManager.setSessionAttributes(attrs);

    return input.responseBuilder.speak(toSpeech(answer)).reprompt(REPROMPT).getResponse();
  },
};

const NewTopicHandler = {
  canHandle(input) {
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      Alexa.getIntentName(input.requestEnvelope) === "NeuesThemaIntent"
    );
  },
  handle(input) {
    input.attributesManager.setSessionAttributes({ history: [] });
    return input.responseBuilder
      .speak("Okay, neues Thema. Was möchtest du wissen?")
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const HelpHandler = {
  canHandle(input) {
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      Alexa.getIntentName(input.requestEnvelope) === "AMAZON.HelpIntent"
    );
  },
  handle(input) {
    return input.responseBuilder
      .speak(
        "Stell mir eine Frage, zum Beispiel: wer hat die Glühbirne erfunden, oder: erkläre mir Photosynthese. " +
          "Mit neues Thema vergesse ich das bisherige Gespräch, mit stopp beende ich den Skill."
      )
      .reprompt(REPROMPT)
      .getResponse();
  },
};

const FallbackHandler = {
  canHandle(input) {
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      Alexa.getIntentName(input.requestEnvelope) === "AMAZON.FallbackIntent"
    );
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
    return (
      Alexa.getRequestType(input.requestEnvelope) === "IntentRequest" &&
      ["AMAZON.CancelIntent", "AMAZON.StopIntent", "AMAZON.NavigateHomeIntent"].includes(
        Alexa.getIntentName(input.requestEnvelope)
      )
    );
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
    AskClaudeHandler,
    NewTopicHandler,
    HelpHandler,
    FallbackHandler,
    StopHandler,
    SessionEndedHandler
  )
  .addErrorHandlers(ErrorHandler)
  .withCustomUserAgent("alexa-claude-skill/1.0")
  .lambda();
