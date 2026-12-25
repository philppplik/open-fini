// German texts of the panel in bootguard.js. Not in the catalog: that may be what fails to load.
export const TEXT = {
  title: "OpenFini ist nicht richtig gestartet",
  body: (n) => `Die letzten ${n} Starts wurden nicht fertig. Der abgesicherte Modus startet OpenFini ohne deine letzte Sitzung, ohne Erweiterungen und mit ausgeschalteter KI. Deine Einstellungen und Dokumente bleiben unverändert. Automatisch gespeicherte Arbeit ist weiterhin auf diesem Gerät.`,
  safe: "Im abgesicherten Modus starten",
  go: "Normal fortfahren",
  reset: "App-Daten zurücksetzen…",
  confirm: "OpenFini auf diesem Gerät zurücksetzen?\n\nDas löscht Einstellungen, die automatisch gespeicherte Sitzung, zuletzt verwendete Dateien, gespeicherte KI-Schlüssel und den Offline-Cache. Dokumente, die du als Dateien gespeichert hast, bleiben erhalten.",
};
