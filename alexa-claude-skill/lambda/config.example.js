// Kopiere diese Datei nach config.js und trage deinen API-Key ein.
// config.js NICHT veröffentlichen oder in ein öffentliches Repo hochladen.
module.exports = {
  // API-Key aus https://console.anthropic.com -> API Keys
  ANTHROPIC_API_KEY: "sk-ant-...",

  // Modell. Alexa bricht nach ca. 8 Sekunden ab. Falls Antworten oft mit
  // "Das hat zu lange gedauert" enden, auf "claude-haiku-5-5" wechseln
  // (schneller und deutlich günstiger).
  MODEL: "claude-opus-5-5",

  // Denktiefe: "low" hält die Antwortzeit kurz.
  EFFORT: "low",

  // Wie viele frühere Frage/Antwort-Paare Claude im Gespräch mitbekommt.
  HISTORY_TURNS: 5,
};
