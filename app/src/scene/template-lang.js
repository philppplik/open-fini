// Language of the example words in Scene templates: German when the interface is German, else English.
import { locale } from "../i18n/index.js";
export const templateLang = () => (String(locale() || "en").startsWith("de") ? "de" : "en");
