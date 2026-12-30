// The words of the menu template, English and German. Restaurant, address and prices are made up.
const EN = {
  file: "Menu", master: "The table", pages: ["Cover", "Inside left", "Inside right", "Back"],
  above: "Dinner, Wednesday to Sunday", below: "Sit down anywhere.\nEverything is for sharing.",
  address: "14 Millrace Street, by the old bridge\nTwenty-two chairs, one table",
  left: ["Start in the middle", "Order three or four plates for two people. They come when they are ready."],
  right: ["Then reach across", "The big plates feed two, or one very hungry person."],
  leftA: ["Cold", ["Radishes, smoked butter", "6", "Rye crumbs, flaky salt"], ["Peas and mint", "8", "Fresh cheese, lemon, their own shoots"], ["Beetroot, two ways", "9", "Roasted and raw, horseradish, dill"]],
  leftB: ["Warm", ["Bread from this morning", "5", "Olive oil or salted butter"], ["Eggs in tomato", "10", "Cumin, green chili, yogurt"], ["Leeks on the coals", "9", "Hazelnut, brown butter, vinegar"]],
  rightA: ["Big plates", ["Whole sea bream", "32", "Fennel, capers, a lot of lemon"], ["Lamb shoulder, seven hours", "36", "White beans, anchovy, rosemary"], ["Cabbage pie", "24", "Mustard cream, crisp sage"]],
  rightB: ["Sweet", ["Lemon tart", "8", "Baked at five, gone by nine"], ["Pears in red wine", "7", "Bay leaf, cold cream"], ["Cheese of the week", "11", "Ask us, it has a story"]],
  back: ["One table, no corners", "We built it from the floor of the old flour mill. It is eleven meters long, and by the end of the evening you will know the people next to you."],
  hours: ["*Open*", "Wednesday to Saturday, 6 to 11 pm", "Sunday, 12 to 5 pm", "", "*Book a chair*", "Call 555 0142 after three,", "or knock on the kitchen window."],
  allergies: ["*Allergies*", "Tell us before you order. Our kitchen works with nuts, milk, eggs, fish and wheat every day.", "", "*Paying*", "Prices are in euros and include service. Cards are fine, songs are not."],
};
const DE = {
  file: "Speisekarte", master: "Der Tisch", pages: ["Titel", "Innen links", "Innen rechts", "Rückseite"],
  above: "Abendessen, Mittwoch bis Sonntag", below: "Setz dich irgendwohin.\nAlles ist zum Teilen da.",
  address: "Mühlgasse 14, bei der alten Brücke\nZweiundzwanzig Stühle, ein Tisch",
  left: ["Fang in der Mitte an", "Drei oder vier Teller reichen für zwei. Sie kommen, wenn sie fertig sind."],
  right: ["Dann greif hinüber", "Die großen Teller machen zwei satt oder einen mit viel Hunger."],
  leftA: ["Kalt", ["Radieschen, Rauchbutter", "6", "Roggenbrösel, grobes Salz"], ["Erbsen und Minze", "8", "Frischkäse, Zitrone, ihre Triebe"], ["Rote Bete, zweimal", "9", "Geröstet und roh, Meerrettich, Dill"]],
  leftB: ["Warm", ["Brot von heute früh", "5", "Olivenöl oder Salzbutter"], ["Eier in Tomate", "10", "Kreuzkümmel, grüne Chili, Joghurt"], ["Lauch aus der Glut", "9", "Haselnuss, braune Butter, Essig"]],
  rightA: ["Große Teller", ["Ganze Dorade", "32", "Fenchel, Kapern, viel Zitrone"], ["Lammschulter, sieben Stunden", "36", "Weiße Bohnen, Sardelle, Rosmarin"], ["Kohlpastete", "24", "Senfrahm, knuspriger Salbei"]],
  rightB: ["Süß", ["Zitronentarte", "8", "Um fünf gebacken, um neun weg"], ["Birnen in Rotwein", "7", "Lorbeer, kalte Sahne"], ["Käse der Woche", "11", "Frag uns, er hat eine Geschichte"]],
  back: ["Ein Tisch, keine Ecken", "Wir haben ihn aus dem Boden der alten Mühle gebaut. Er ist elf Meter lang, und am Ende des Abends kennst du die Leute neben dir."],
  hours: ["*Offen*", "Mittwoch bis Samstag, 18 bis 23 Uhr", "Sonntag, 12 bis 17 Uhr", "", "*Stuhl reservieren*", "Ruf ab drei an: 555 0142,", "oder klopf ans Küchenfenster."],
  allergies: ["*Allergien*", "Sag es uns vor dem Bestellen. In der Küche gibt es jeden Tag Nüsse, Milch, Eier, Fisch und Weizen.", "", "*Zahlen*", "Preise in Euro, Bedienung inbegriffen. Karte geht, Singen nicht."],
};
export const menuText = (lang) => (lang === "de" ? DE : EN);
