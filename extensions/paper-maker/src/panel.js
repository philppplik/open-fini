const intl = new Intl.DateTimeFormat(openfini.i18n.locale, { month: "long", timeZone: "UTC" });
const monthNames = CONTROLS.find((c) => c.name === "month").options.map((o, i) => ({ value: o.value, label: intl.format(new Date(Date.UTC(2024, i, 1))) }));
const kindControl = CONTROLS.find((c) => c.name === "kind");
kindControl.change = (kind, ui) => ui.set({ spacing: CONTROLS.find((c) => c.name === "spacing").auto({ kind }) });
toolPanel(openfini, TOOLS.make, {
  insert: "",
  page: "first",
  intro: tr("Calendars, plans and writing paper in the exact size."),
  ready: (ui) => ui.options("month", monthNames),
});
