// Maps in which every state or country is one tile of the same size (scene/plot.js ▸ tiles). The places are our own
// simplification: neighbors stay near each other, borders and areas are not shown. id: [column, row, names …]
export const TILE_MAPS = {
  de: {
    SH: [2, 0, "Schleswig-Holstein"], HH: [2, 1, "Hamburg"], MV: [3, 1, "Mecklenburg-Vorpommern", "Mecklenburg-Western Pomerania"],
    HB: [1, 1, "Bremen"], NI: [1, 2, "Niedersachsen", "Lower Saxony"], ST: [2, 2, "Sachsen-Anhalt", "Saxony-Anhalt"], BE: [3, 2, "Berlin"], BB: [4, 2, "Brandenburg"],
    NW: [0, 3, "Nordrhein-Westfalen", "North Rhine-Westphalia"], HE: [1, 3, "Hessen", "Hesse"], TH: [2, 3, "Thüringen", "Thuringia"], SN: [3, 3, "Sachsen", "Saxony"],
    RP: [0, 4, "Rheinland-Pfalz", "Rhineland-Palatinate"], SL: [0, 5, "Saarland"], BW: [1, 4, "Baden-Württemberg"], BY: [2, 4, "Bayern", "Bavaria"],
  },
  eu: {
    SE: [4, 0, "Sweden", "Schweden"], FI: [5, 0, "Finland", "Finnland"], DK: [3, 1, "Denmark", "Dänemark"], EE: [6, 1, "Estonia", "Estland"],
    IE: [0, 2, "Ireland", "Irland"], NL: [2, 2, "Netherlands", "Niederlande"], LV: [6, 2, "Latvia", "Lettland"],
    BE: [1, 3, "Belgium", "Belgien"], LU: [2, 3, "Luxembourg", "Luxemburg"], DE: [3, 3, "Germany", "Deutschland"], CZ: [4, 3, "Czechia", "Tschechien"], PL: [5, 3, "Poland", "Polen"], LT: [6, 3, "Lithuania", "Litauen"],
    FR: [1, 4, "France", "Frankreich"], AT: [3, 4, "Austria", "Österreich"], SK: [4, 4, "Slovakia", "Slowakei"], HU: [5, 4, "Hungary", "Ungarn"], RO: [6, 4, "Romania", "Rumänien"],
    PT: [0, 5, "Portugal"], ES: [1, 5, "Spain", "Spanien"], IT: [3, 5, "Italy", "Italien"], SI: [4, 5, "Slovenia", "Slowenien"], HR: [5, 5, "Croatia", "Kroatien"], BG: [6, 5, "Bulgaria", "Bulgarien"],
    MT: [3, 6, "Malta"], GR: [6, 6, "Greece", "Griechenland"], CY: [7, 6, "Cyprus", "Zypern"],
  },
};
