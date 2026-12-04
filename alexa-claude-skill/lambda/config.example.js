// Kopiere diese Datei nach config.js und trage deine API-Keys ein.
// config.js NICHT veröffentlichen oder in ein öffentliches Repo hochladen.
// Ein Anbieter ohne Key bleibt einfach deaktiviert.
module.exports = {
  // Wer antwortet, wenn ein Gespräch beginnt: "claude" oder "mistral".
  // Im Gespräch umschalten mit "nimm Mistral" / "nimm Claude".
  DEFAULT_PROVIDER: "claude",

  // --- Claude ---------------------------------------------------------------
  // API-Key aus https://console.anthropic.com -> API Keys
  ANTHROPIC_API_KEY: "sk-ant-...",

  // Modell. Alexa bricht nach ca. 8 Sekunden ab. Falls Antworten oft mit
  // "hat zu lange gebraucht" enden, auf "claude-haiku-5-5" wechseln
  // (schneller und deutlich günstiger).
  MODEL: "claude-opus-5-5",

  // Denktiefe: "low" hält die Antwortzeit kurz.
  EFFORT: "low",

  // --- Mistral --------------------------------------------------------------
  // API-Key aus https://console.mistral.ai -> API Keys
  MISTRAL_API_KEY: "...",

  // "mistral-small-latest" ist schnell und günstig,
  // "mistral-large-latest" klüger, aber langsamer.
  MISTRAL_MODEL: "mistral-small-latest",

  // --- Allgemein ------------------------------------------------------------
  // Wie viele frühere Frage/Antwort-Paare im Gespräch mitgeschickt werden.
  HISTORY_TURNS: 5,
};
