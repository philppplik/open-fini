---
title: KI, wie Sie wollen
name: KI, wie Sie wollen
description: Arbeiten Sie mit dem eingebauten Assistenten, einem Modell auf Ihrem Computer, dem Terminal oder einem Agenten, den Sie schon benutzen. Alle ändern dasselbe Dokument, und jeder Schritt lässt sich zurücknehmen.
teaser: Der Assistent, ein Modell auf Ihrem Computer, das Terminal oder Ihr eigener Agent, alle im selben Dokument.
headline: "Ein Dokument. *Egal, wen Sie fragen.*"
lead: >
  Sie entscheiden, wer hilft: der Assistent in der App, ein Modell auf Ihrem eigenen Computer, ein Befehl im Terminal
  oder ein Agent, mit dem Sie ohnehin arbeiten. Alle ändern dieselbe Datei, und jede Änderung lässt sich zurücknehmen.
history: Schritte in der Datei
note: >
  Die Seite, die Sie hier sehen, ist ein echter OpenFini-Entwurf. Für diese Geschichte hat ein Skript ihn Schritt für
  Schritt geändert, über denselben MCP-Server und denselben Befehl, die auch Agenten und Menschen benutzen. Im Terminal
  steht, was der Befehl wirklich ausgegeben hat. Ein anderes KI-Programm war nicht beteiligt. Die Sprechblasen und die
  Liste der Schritte sind gezeichnet.
models_title: Wo gedacht wird
models_lead: KI ist aus, bis Sie sie einschalten. Dann bestimmen Sie, wohin Ihre Anfrage geht.
doors_ai_title: Wer an Ihren Dateien arbeiten kann
doors_ai_lead: Vier Wege hinein. Auf jedem werden Sie gefragt, bevor sich etwas ändert, das Sie nicht erlaubt haben.
rules_title: Sie behalten das Sagen
setup_title: Den eigenen Agenten verbinden
setup_note: >
  Schalten Sie in den Einstellungen unter Künstliche Intelligenz den MCP-Server ein und führen Sie diese Zeile aus. In
  der Anleitung stehen auch Einstellungen für Codex, Cursor und OpenCode; die haben wir noch nicht von Hand geprüft.
cta_title: Fragen Sie jemanden. Oder machen Sie es selbst.
cta_lead: Alles in OpenFini geht auch ohne KI.
docs: site-en:docs/dev/mcp-server/
docs_label: MCP-Anleitung lesen (Englisch)
---

## Sie fragen den Assistenten. {assistant now}

> Mach eine Handyseite für das Café: Logo, Eröffnungstag, drei Dinge von der Karte.

Er baut die Seite aus echten Ebenen. Nichts davon ist ein flaches Bild, Sie können also jederzeit von Hand
weitermachen.

## Ihr eigener Agent kommt dazu. {agent now}

> Sie soll zu einer Nacht mit Nordlicht passen.

Ein Programmier-Agent wie Claude Code verbindet sich über MCP, einen offenen Standard. OpenFini fragt Sie vorher.
Heute geht das mit Entwürfen im Proto Studio.

## Nur ist das Datum jetzt kaum zu lesen. {lint now}

Der neue Hintergrund hat die graue Zeile unter dem Namen verschluckt. Eine Prüfung im Terminal findet sie und sagt,
wie schlimm es ist.

## Ein Befehl bringt das in Ordnung. {fix now}

Das Datum ist wieder lesbar, und die Abstände stimmen. Dieselbe Prüfung kann auch automatisch laufen, sobald jemand
den Entwurf ändert.

## Ein Modell ohne Internet übersetzt. {local beta}

> Übersetze die Seite ins Englische.

Die Beta von 1.4 lädt ein Sprachmodell herunter und führt es auf Ihrem Computer aus. Es ist kleiner als die großen
Modelle im Netz, reicht aber für Texte und einfache Schritte, und nichts verlässt Ihr Gerät.

## Und wenn es Ihnen nicht gefällt? {undo now}

Dann nehmen Sie es zurück. Jede Anfrage ist ein Schritt im Verlauf, ganz gleich, von wem sie kam. Scrollen Sie nach
oben, dann sehen Sie dabei zu.

## Ein Dienst Ihrer Wahl {model-cloud now}

Sie tragen Ihren eigenen Schlüssel ein. Anfragen gehen direkt von Ihrem Gerät zu diesem Anbieter, ohne einen
OpenFini-Server dazwischen.

## Ollama oder LM Studio {model-own now}

Wenn bei Ihnen schon Modelle laufen, auf dem Computer oder im eigenen Netz, benutzt OpenFini diese.

## Ein privates Modell aus der App {model-local beta}

Ein Klick lädt das Modell und das Programm dafür herunter, zwischen 0,8 und 7 GB. Danach geht es auch offline.

## Gar keiner {model-none now}

Die Studios sind ohne KI vollständig. Sie werden auch nicht ständig daran erinnert.

## Der Assistent in der App {way-assistant now}

Er arbeitet in Vector, Pixel, Layout, Code, Office und Scene, sieht, was Sie ausgewählt haben, und kann Werkzeuge
anderer MCP-Server benutzen, die Sie verbinden.

## Der Befehl `ofini` {way-cli now}

Prüft, repariert, wandelt um und legt Dateien an, alles im Terminal. In 1.3.3 braucht er Node.js und den Quellcode;
die Beta von 1.4 installiert ihn zusammen mit der Desktop-App.

## Agenten im Proto Studio {way-mcp now}

Einen Entwurf lesen, Bildschirmfotos machen, ihn prüfen und ändern, wenn Sie es erlauben. Der Server ist nur auf Ihrem
eigenen Computer erreichbar.

## Agenten in allen Studios {way-all dev}

Dasselbe für Bilder, Layouts, Dokumente, Filme und Code, mit Rechten, die Sie je Agent festlegen. Das ist geschrieben
und wird gerade auf Sicherheit geprüft. Wir veröffentlichen es, wenn das abgeschlossen ist.

## Erst fragen {rule-ask}

Ein neuer Agent sieht nichts, bevor Sie Ja sagen, und ändert nichts, bevor Sie Änderungen erlauben.

## Immer ein Schritt {rule-undo}

Jede Änderung eines Agenten ist ein Schritt im Verlauf, mit seinem Namen daran.

## Alles notiert {rule-log}

Das KI-Protokoll zeigt, welches Werkzeug wann lief und ob es geklappt hat.
