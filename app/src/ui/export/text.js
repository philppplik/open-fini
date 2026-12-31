// Words of the export dialogs that several parts need.
import { t, formatNumber } from "../../i18n/index.js";

/** "184 KB", "2.4 MB": one decimal only where it says something. */
export function fileSize(n) {
  const unit = n < 1024 ? ["B", n] : n < 1024 * 1024 ? ["KB", n / 1024] : ["MB", n / 1024 / 1024];
  return `${formatNumber(unit[1], { maximumFractionDigits: unit[1] < 10 && unit[0] !== "B" ? 1 : 0 })} ${unit[0]}`;
}

/** Text of an error of the export code in the language of the person. */
export const errorText = (err) => (err?.i18n ? t(...err.i18n) : err?.message || t("Export failed."));
