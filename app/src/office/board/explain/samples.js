// Ready explanations: they play without a model, open as sample boards and run as tests. Each is a script in the words of
// words.js; numbers and geometry are checked when it is built, the subject matter was checked by hand (see `basis`).
const L = (en, de) => ({ en, de });

/** id → { title, about, basis, make(t) → steps }; `t(en, de)` picks the language. */
const SAMPLES = {
  symmetry: {
    title: L("Symmetry of a Rectangle", "Symmetrie eines Rechtecks"),
    about: L("Fold it twice and see what matches", "Zweimal falten und sehen, was passt"),
    basis: "Computed: the axes are found by mirroring the corners.",
    make: (t) => [
      { say: t("This is a rectangle with the sides a and b.", "Das ist ein Rechteck mit den Seiten a und b."), draw: "rect", id: "r", size: [8, 4.4], sides: ["a", null, null, "b"] },
      { say: t("We fold it in the middle. Both halves match.", "Wir falten es in der Mitte. Beide Hälften passen aufeinander."), pen: "red", do: [{ axis: "vertical", of: "r" }, { fold: "vertical", of: "r" }] },
      { say: t("It works the other way too.", "Das geht auch in der anderen Richtung."), pen: "blue", do: [{ axis: "horizontal", of: "r" }, { fold: "horizontal", of: "r" }] },
      { say: t("So there are two axes of symmetry.", "Es gibt also zwei Symmetrieachsen."), pen: "black", write: t("A rectangle has exactly {axes(r) in words} axes of symmetry.", "Ein Rechteck hat genau {axes(r) in words} Symmetrieachsen."), id: "result", as: "result" },
      { pen: "red", circle: t('result.word "two"', 'result.word "zwei"') },
      { say: t("A square is special: it has four.", "Ein Quadrat ist besonders: Es hat vier."), pen: "black", do: [{ draw: "square", id: "q", size: 4, place: { below: "result", gap: "large" } }, { axis: "all", of: "q", pen: "green" }, { write: t("Square: {axes(q)}", "Quadrat: {axes(q)}"), as: "note", pen: "black", place: { below: "q", gap: "large" } }] },
    ],
  },
  fractions: {
    title: L("Adding Fractions", "Brüche addieren"),
    about: L("One half plus one quarter", "Ein Halb plus ein Viertel"),
    basis: "Computed: both equations are checked.",
    make: (t) => [
      { say: t("This bar is cut into two equal parts. One of them is one half.", "Dieser Streifen ist in zwei gleiche Teile geteilt. Einer davon ist ein Halb."), do: [{ draw: "rect", id: "a", size: [8, 1.5] }, { split: "a", columns: 2, fill: 1, pen: "blue" }, { math: "\\frac{1}{2}", place: { rightOf: "a", gap: "medium" } }] },
      { say: t("This one has four parts. One of them is one quarter.", "Dieser hat vier Teile. Einer davon ist ein Viertel."), pen: "black", do: [{ draw: "rect", id: "b", size: [8, 1.5] }, { split: "b", columns: 4, fill: 1, pen: "orange" }, { math: "\\frac{1}{4}", place: { rightOf: "b", gap: "medium" } }] },
      { say: t("We can only add parts of the same size. One half is as much as two quarters.", "Wir können nur gleich große Teile addieren. Ein Halb ist so viel wie zwei Viertel."), pen: "blue", math: "\\frac{1}{2} = \\frac{2}{4}", id: "same" },
      { say: t("Two quarters and one quarter are three quarters.", "Zwei Viertel und ein Viertel sind drei Viertel."), pen: "black", do: [{ draw: "rect", id: "c", size: [8, 1.5] }, { split: "c", columns: 4, fill: 3, pen: "green" }, { math: "\\frac{2}{4} + \\frac{1}{4} = \\frac{3}{4}", id: "sum", pen: "black" }] },
      { pen: "red", circle: "sum" },
      { say: t("First make the parts equal, then count them.", "Erst die Teile gleich machen, dann zählen."), pen: "black", write: t("Same bottom number, then add the top ones.", "Erst gleicher Nenner, dann die Zähler addieren."), as: "result" },
    ],
  },
  pythagoras: {
    title: L("The Theorem of Pythagoras", "Der Satz des Pythagoras"),
    about: L("Three squares on one triangle", "Drei Quadrate an einem Dreieck"),
    basis: "Computed: right angle, areas and the equation are checked.",
    make: (t) => [
      { say: t("A triangle with a right angle.", "Ein Dreieck mit einem rechten Winkel."), do: [{ draw: "right-triangle", id: "t", size: [4, 3] }, { rightAngle: "t.corner 1", pen: "red" }] },
      { say: t("We draw a square on each of the short sides.", "Wir zeichnen an jede kurze Seite ein Quadrat."), pen: "blue", do: [{ draw: "square", id: "qa", place: { beside: "t.side 1" } }, { draw: "square", id: "qb", place: { beside: "t.side 3" } }] },
      { say: t("They have the areas 16 and 9.", "Sie haben die Flächen 16 und 9."), do: [{ write: "a² = {area(qa)}", place: { in: "qa" } }, { write: "b² = {area(qb)}", place: { in: "qb" } }] },
      { say: t("The large square lies opposite the right angle.", "Das große Quadrat liegt dem rechten Winkel gegenüber."), pen: "green", do: [{ draw: "square", id: "qc", place: { beside: "t.side 2" } }, { write: "c² = {area(qc)}", place: { in: "qc" } }] },
      { say: t("Together, the small squares are as large as the big one.", "Zusammen sind die kleinen Quadrate so groß wie das große."), pen: "black", math: "16 + 9 = 25", id: "sum" },
      { say: t("This is true for every triangle with a right angle.", "Das gilt für jedes Dreieck mit einem rechten Winkel."), math: "a^2 + b^2 = c^2", id: "law" },
      { pen: "red", circle: "law" },
      { pen: "black", write: t("a and b form the right angle, c lies opposite.", "a und b bilden den rechten Winkel, c liegt gegenüber."), as: "note" },
    ],
  },
  water: {
    title: L("The Water Cycle", "Der Wasserkreislauf"),
    about: L("Where rain comes from and goes", "Woher der Regen kommt und wohin er geht"),
    basis: "Checked by hand: evaporation, condensation, precipitation, runoff, driven by the sun.",
    make: (t) => [
      { say: t("The sun warms the sea.", "Die Sonne wärmt das Meer."), do: [{ draw: "sun", label: t("sun", "Sonne"), pen: "orange", place: { in: "board", corner: "top left" } }, { draw: "waves", label: t("sea", "Meer"), pen: "blue", place: { in: "board", corner: "bottom left" } }, { from: "sun", to: "waves", label: t("warms", "wärmt"), pen: "orange" }] },
      { say: t("Water evaporates and rises as an invisible gas. High up it cools down and becomes a cloud of tiny drops.", "Wasser verdunstet und steigt als unsichtbares Gas auf. Oben kühlt es ab und wird zu einer Wolke aus winzigen Tropfen."), do: [{ draw: "cloud", label: t("cloud", "Wolke"), pen: "gray", place: { in: "board", corner: "top" } }, { from: "waves", to: "cloud", label: t("evaporates", "verdunstet"), pen: "blue" }] },
      { say: t("The drops grow until they fall as rain or snow.", "Die Tropfen wachsen, bis sie als Regen oder Schnee fallen."), do: [{ draw: "mountain", label: t("mountains", "Berge"), pen: "black", place: { in: "board", corner: "right" } }, { from: "cloud", to: "mountain", label: t("rain, snow", "Regen, Schnee"), pen: "blue" }] },
      { say: t("Rivers and ground water carry it back to the sea.", "Flüsse und Grundwasser bringen es zurück ins Meer."), from: "mountain", to: "waves", label: t("rivers, ground water", "Flüsse, Grundwasser"), pen: "blue" },
      { say: t("Then everything starts again.", "Dann beginnt alles von vorn."), pen: "black", write: t("The water stays the same. It only travels.", "Das Wasser bleibt dasselbe. Es reist nur."), id: "end", as: "result" },
      { pen: "red", underline: "end" },
    ],
  },
  photosynthesis: {
    title: L("Photosynthesis", "Photosynthese"),
    about: L("How plants make sugar from light", "Wie Pflanzen aus Licht Zucker machen"),
    basis: "Checked by hand: 6 CO₂ + 6 H₂O → C₆H₁₂O₆ + 6 O₂ (6 C, 12 H and 18 O on both sides).",
    make: (t) => [
      { say: t("A plant needs three things.", "Eine Pflanze braucht drei Dinge."), draw: "plant", size: "large", pen: "green", id: "plant", place: { in: "board", corner: "center" } },
      { say: t("Light from the sun.", "Licht von der Sonne."), pen: "orange", do: [{ draw: "sun", size: "small", label: t("light", "Licht"), place: { in: "board", corner: "top left" } }, { from: "sun", to: "plant" }] },
      { say: t("Carbon dioxide from the air.", "Kohlendioxid aus der Luft."), pen: "gray", do: [{ draw: "cloud", size: "small", label: "CO₂", place: { in: "board", corner: "left" } }, { from: "cloud", to: "plant" }] },
      { say: t("And water from the ground.", "Und Wasser aus dem Boden."), pen: "blue", do: [{ draw: "drop", size: "small", label: t("water", "Wasser"), place: { in: "board", corner: "bottom left" } }, { from: "drop", to: "plant" }] },
      { say: t("From these it makes sugar, its food.", "Daraus macht sie Zucker, ihre Nahrung."), pen: "red", do: [{ write: t("sugar", "Zucker"), id: "sugar", place: { in: "board", corner: "top right" } }, { circle: "sugar" }, { from: "plant", to: "sugar" }] },
      { say: t("Oxygen is left over. We breathe it.", "Sauerstoff bleibt übrig. Den atmen wir."), pen: "blue", do: [{ write: t("oxygen O₂", "Sauerstoff O₂"), id: "oxygen", place: { in: "board", corner: "bottom right" } }, { from: "plant", to: "oxygen" }] },
      { say: t("This is how chemists write it.", "So schreiben es Chemiker."), pen: "black", write: "6 CO₂ + 6 H₂O → C₆H₁₂O₆ + 6 O₂", as: "result" },
    ],
  },
  market: {
    title: L("Supply and Demand", "Angebot und Nachfrage"),
    about: L("How a price comes about", "Wie ein Preis entsteht"),
    basis: "Checked by hand: the usual model with falling demand and rising supply. The meeting point is computed.",
    make: (t) => [
      { say: t("To the right the quantity, upwards the price.", "Nach rechts die Menge, nach oben der Preis."), draw: "axes", id: "m", size: [10, 8], x: t("quantity", "Menge"), y: t("price", "Preis") },
      { say: t("When the price falls, people buy more.", "Fällt der Preis, kaufen die Leute mehr."), pen: "blue", do: [{ graph: [[1, 7], [9, 1]], in: "m", id: "demand", label: t("demand", "Nachfrage") }, { write: t("Cheaper: people buy more", "Billiger: Es wird mehr gekauft"), as: "note" }] },
      { say: t("When the price rises, sellers offer more.", "Steigt der Preis, bieten die Verkäufer mehr an."), pen: "orange", do: [{ graph: [[1, 1], [9, 7]], in: "m", id: "supply", label: t("supply", "Angebot") }, { write: t("Dearer: more is offered", "Teurer: Es wird mehr angeboten"), as: "note" }] },
      { say: t("Where the lines meet, buyers want as much as sellers offer.", "Wo sich die Linien treffen, wollen die Käufer so viel, wie die Verkäufer anbieten."), pen: "red", point: ["demand", "supply"], drop: true, id: "meet" },
      { circle: "meet" },
      { say: t("At this price the market is in balance.", "Bei diesem Preis ist der Markt im Gleichgewicht."), pen: "black", write: t("At this price, supply and demand are equal.", "Bei diesem Preis sind Angebot und Nachfrage gleich."), as: "result", id: "end" },
      { say: t("It is a simple model. Real markets are messier.", "Das ist ein einfaches Modell. Echte Märkte sind komplizierter."), pen: "gray", write: t("A model, not a law of nature", "Ein Modell, kein Naturgesetz"), as: "note" },
    ],
  },
  circuit: {
    title: L("A Simple Circuit", "Ein einfacher Stromkreis"),
    about: L("Why the lamp lights up", "Warum die Lampe leuchtet"),
    basis: "Checked by hand: conventional current runs outside the battery from plus to minus; standard symbols for battery, switch and lamp.",
    make: (t) => [
      { say: t("A battery, a switch and a lamp, joined by wires.", "Eine Batterie, ein Schalter und eine Lampe, mit Drähten verbunden."), draw: "circuit", id: "c", size: [8, 4.6], parts: { left: "battery", top: "switch", right: "lamp" } },
      { pen: "blue", do: [{ write: t("battery", "Batterie"), as: "note", place: { rightOf: "battery" } }, { write: t("switch", "Schalter"), as: "note", place: { below: "switch" } }, { write: t("lamp", "Lampe"), as: "note", place: { leftOf: "lamp" } }] },
      { say: t("The switch is open. There is a gap, so no current flows.", "Der Schalter ist offen. Es gibt eine Lücke, also fließt kein Strom."), pen: "black", write: t("Open: no current, no light", "Offen: kein Strom, kein Licht"), as: "result" },
      { say: t("Now the switch is closed.", "Jetzt ist der Schalter geschlossen."), draw: "circuit", id: "d", size: [8, 4.6], parts: { left: "battery", top: "closed-switch", right: "lamp" } },
      { say: t("The current runs from plus to minus, once around.", "Der Strom fließt von Plus nach Minus, einmal im Kreis."), pen: "red", flow: "d" },
      { say: t("The lamp lights up.", "Die Lampe leuchtet."), pen: "black", write: t("Closed: the current flows, the lamp is on", "Geschlossen: Der Strom fließt, die Lampe leuchtet"), as: "result", id: "end" },
      { pen: "red", underline: "end.word 1" },
    ],
  },
};

export const SAMPLE_IDS = Object.keys(SAMPLES);

/** The list for a chooser: [{ id, title, about }]. */
export const listSamples = (lang) => SAMPLE_IDS.map((id) => ({ id, title: SAMPLES[id].title[lang === "de" ? "de" : "en"], about: SAMPLES[id].about[lang === "de" ? "de" : "en"] }));

/** A ready script, or null. */
export function sampleScript(id, lang = "en") {
  const s = Object.hasOwn(SAMPLES, id) ? SAMPLES[id] : null;
  if (!s) return null;
  const l = lang === "de" ? "de" : "en";
  return { title: s.title[l], lang: l, steps: s.make((en, de) => (l === "de" ? de : en)) };
}
