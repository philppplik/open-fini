// The words of an explanation script: shared by the builder, the assistant's tool, the command line and the guide. Small
// on purpose, because tool lists load it.
export const HAND_NAMES = ["clear", "flowing", "quick"];
export const INKS = { black: "#1d2433", red: "#c2352b", blue: "#2b57b8", green: "#2f8a4a", orange: "#c96a12", violet: "#7a45b8", gray: "#6b7280" };
export const ACTIONS = ["write", "math", "draw", "split", "axis", "fold", "equal", "rightAngle", "angle", "measure", "hatch", "underline", "circle", "cross", "tick", "flow", "graph", "point", "next"];
export const FIGURES = ["rect", "square", "triangle", "right-triangle", "circle", "axes", "circuit"];
export const DRAWINGS = ["sun", "cloud", "drop", "waves", "mountain", "tree", "plant", "leaf", "house", "person", "lamp", "book", "clock", "heart", "star"];

/** Ready explanations (samples.js). */
export const SAMPLE_NAMES = ["symmetry", "fractions", "pythagoras", "water", "photosynthesis", "market", "circuit"];

/** What a stroke shows, for screen readers and search, in the language of the explanation. */
export const ALT = {
  en: { underline: "Underline", circle: "Circle", cross: "Crossed out", tick: "Tick", axis: "Axis of symmetry", fold: "Fold", equal: "Equally long", rightAngle: "Right angle", angle: "Angle", measure: "Length", hatch: "Hatched", split: "Equal parts:", arrow: "Arrow", line: "Line", point: "Point", toAxes: "Lines to the axes", axes: "Coordinate axes", current: "Direction of the current", rect: "Rectangle", square: "Square", triangle: "Triangle", "right-triangle": "Right triangle", circuit: "Circuit", battery: "Battery", switch: "Switch", lamp: "Lamp", resistor: "Resistor", sun: "Sun", cloud: "Cloud", drop: "Drop", waves: "Water", mountain: "Mountain", tree: "Tree", plant: "Plant", leaf: "Leaf", house: "House", person: "Person", book: "Book", clock: "Clock", heart: "Heart", star: "Star" },
  de: { underline: "Unterstrichen", circle: "Kreis", cross: "Durchgestrichen", tick: "Haken", axis: "Symmetrieachse", fold: "Falten", equal: "Gleich lang", rightAngle: "Rechter Winkel", angle: "Winkel", measure: "Länge", hatch: "Schraffiert", split: "Gleiche Teile:", arrow: "Pfeil", line: "Linie", point: "Punkt", toAxes: "Linien zu den Achsen", axes: "Koordinatenachsen", current: "Stromrichtung", rect: "Rechteck", square: "Quadrat", triangle: "Dreieck", "right-triangle": "Rechtwinkliges Dreieck", circuit: "Stromkreis", battery: "Batterie", switch: "Schalter", lamp: "Lampe", resistor: "Widerstand", sun: "Sonne", cloud: "Wolke", drop: "Tropfen", waves: "Wasser", mountain: "Berg", tree: "Baum", plant: "Pflanze", leaf: "Blatt", house: "Haus", person: "Person", book: "Buch", clock: "Uhr", heart: "Herz", star: "Stern" },
};

/** What the assistant is asked when a person wants something explained. */
export const askFor = (what) => `Explain this on the whiteboard, drawn and written by hand, with the tool board_explain (load the skill explain-on-board first): ${what}`;
