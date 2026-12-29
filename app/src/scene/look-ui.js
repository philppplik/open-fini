// Scene Studio look of a film, the interface (docs/scene-studio.md ▸ Styles and brands): the Look row above the
// template cards and the dialog that edits a brand. Loaded with the template panel; the logic is in scene/look.js.
//   createLookRow({ look(), onLook(look) }) → { el, refresh() }
import { h } from "../core/util.js";
import { t, N_ } from "../i18n/index.js";
import { platform } from "../platform/index.js";
import { openDialog } from "../ui/dialogs.js";
import { STYLES, CLEAR, styleOf } from "./templates/styles.js";
import { templateLang } from "./template-lang.js";
import { colorDistance } from "./color.js";
import { brandFile, deleteBrand, listBrands, readBrandFile, saveBrand } from "./look.js";

const COLORS = [["back", N_("Background")], ["ink", N_("Text")], ["accent", N_("Accent")], ["up", N_("Good")], ["down", N_("Bad")]];

export function createLookRow({ look, onLook }) {
  const de = templateLang() === "de" ? 1 : 0;
  const style = h("select.of-scene-insp__sel", { "aria-label": t("Style") }, Object.entries(STYLES).map(([id, s]) => h("option", { value: id, title: s.about[de] }, s.name[de])));
  const brand = h("select.of-scene-insp__sel", { "aria-label": t("Brand") });
  const chips = h("span.of-scene-look__chips", { "aria-hidden": "true" });
  let brands = [];
  const show = () => {
    const now = look() || {};
    const s = styleOf(now.style, now.brand);
    style.value = s.id;
    const name = now.brand?.name || "";
    brand.replaceChildren(
      h("option", { value: "" }, t("No brand")),
      ...(name && !brands.some((b) => b.name === name) ? [h("option", { value: `=${name}` }, name)] : []),
      ...brands.map((b) => h("option", { value: `=${b.name}` }, b.name)),
      h("option", { value: "+new" }, t("New brand…")),
      ...(name ? [h("option", { value: "+edit" }, t("Edit brand…"))] : []),
      h("option", { value: "+file" }, t("Open brand file…")),
    );
    brand.value = name ? `=${name}` : "";
    chips.replaceChildren(...["back", "ink", "accent", "up", "down"].map((k) => h("i", { style: `background:${s[k]}` })));
  };
  const load = async () => {
    brands = await listBrands();
    show();
  };
  style.addEventListener("change", () => onLook({ style: style.value }));
  brand.addEventListener("change", async () => {
    const v = brand.value;
    show(); // the list shows what the film has until something is chosen
    if (v === "") return onLook({ brand: null });
    if (v.startsWith("=")) return onLook({ brand: brands.find((b) => b.name === v.slice(1)) || look()?.brand });
    if (v === "+file") {
      const [f] = await platform.openFiles({ accept: [{ description: t("Brand"), extensions: ["json"] }] }).catch(() => []);
      if (!f) return;
      try {
        const b = readBrandFile(new TextDecoder().decode(f.bytes));
        brands = await saveBrand(b);
        onLook({ brand: b });
      } catch (err) {
        openDialog({ title: "Brand", body: h("p", t(err.message)), buttons: [{ label: "OK", variant: "primary", onClick: (close) => close() }] });
      }
      return;
    }
    const start = v === "+edit" ? brands.find((b) => b.name === look()?.brand?.name) || { ...look().brand, logo: undefined } : { name: "", colors: {} };
    brandDialog(start, look()?.style, async (b, was) => {
      brands = await saveBrand(b, was);
      onLook({ brand: b });
    }, async (b) => {
      brands = await deleteBrand(b.name);
      onLook({ brand: null });
    });
  });
  load();
  return {
    el: h("div.of-scene-look", { role: "group", "aria-label": t("Look of the film"), title: t("One style and one brand for all templates that follow it. Your words and numbers stay.") }, h("span.of-scene-look__name", t("Look")), style, brand, chips),
    refresh: show,
  };
}

function brandDialog(b, styleId, onSave, onDelete) {
  const base = styleOf(styleId);
  const name = h("input.of-scene-insp__text", { type: "text", value: b.name, maxlength: "80", placeholder: t("Name of the brand") });
  const font = h("input.of-scene-insp__text", { type: "text", value: b.font || "", list: "of-scene-fonts", placeholder: "Inter" });
  const note = h("p.of-scene-insp__hint", { role: "status" });
  const fields = COLORS.map(([k, label]) => {
    const on = h("input", { type: "checkbox", "aria-label": t("Own color") });
    const inp = h("input.of-scene-insp__color", { type: "color", value: b.colors?.[k] || base[k] });
    on.checked = !!b.colors?.[k];
    inp.addEventListener("input", () => ((on.checked = true), check()));
    on.addEventListener("change", () => {
      if (!on.checked) inp.value = base[k].toLowerCase();
      check();
    });
    return { k, on, inp, row: h("label.of-scene-insp__row", h("span", t(label)), h("div.of-scene-insp__ctl", on, inp)) };
  });
  const colors = () => Object.fromEntries(fields.filter((f) => f.on.checked).map((f) => [f.k, f.inp.value]));
  const check = () => {
    const own = colors();
    const s = styleOf(styleId, { colors: own });
    for (const f of fields) if (!f.on.checked) f.inp.value = s[f.k].toLowerCase();
    const raw = { ...base, ...own };
    const near = ["up", "down"].some((k) => colorDistance(raw.accent, raw[k]) < CLEAR) || colorDistance(raw.up, raw.down) < CLEAR;
    note.textContent = near ? t("The accent is close to the color for good or bad news, so that color moves aside. Otherwise a gain could look like a loss.") : "";
  };
  let logo = b.logo || "";
  const pic = h("img.of-scene-look__logo", { alt: t("Logo") });
  const showLogo = () => {
    pic.hidden = !logo;
    if (logo) pic.src = logo;
    drop.hidden = !logo;
  };
  const choose = h("button.of-scene-insp__btn", { type: "button" }, t("Choose picture…"));
  choose.addEventListener("click", async () => {
    const [f] = await platform.openFiles({ accept: [{ description: t("Logo"), extensions: ["png", "svg", "webp", "jpg", "jpeg"] }] }).catch(() => []);
    if (!f) return;
    if (f.bytes.length > 2.5e6) return void (note.textContent = t("The logo is larger than 2.5 MB. Choose a smaller file."));
    const ext = f.name.split(".").pop().toLowerCase();
    logo = await new Promise((ok) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.readAsDataURL(new Blob([f.bytes], { type: { png: "image/png", svg: "image/svg+xml", webp: "image/webp" }[ext] || "image/jpeg" }));
    });
    showLogo();
  });
  const drop = h("button.of-scene-insp__btn", { type: "button" }, t("Remove"));
  drop.addEventListener("click", () => ((logo = ""), showLogo()));
  showLogo();
  check();
  const value = () => ({ name: name.value.trim() || t("My brand"), colors: colors(), font: font.value.trim(), logo });
  const row = (label, ...c) => h("label.of-scene-insp__row", h("span", t(label)), h("div.of-scene-insp__ctl", ...c));
  openDialog({
    title: b.name ? N_("Edit Brand") : N_("New Brand"),
    width: 420,
    body: h("div.of-scene-export", row("Name", name), ...fields.map((f) => f.row), row("Font", font), h("div.of-scene-insp__row", h("span", t("Logo")), h("div.of-scene-insp__ctl", pic, choose, drop)), h("p.of-scene-insp__hint", t("Colors without a check mark come from the style. The brand is saved on this computer.")), note),
    buttons: [
      ...(b.name ? [{ label: "Delete", onClick: async (close) => (await onDelete(b), close()) }] : []),
      {
        label: "Save as File…",
        onClick: () => {
          const v = value();
          platform.saveFile({ suggestedName: `${v.name.replace(/[\\/:*?"<>|]+/g, "_")}.brand.json`, bytes: new TextEncoder().encode(brandFile(v)), mime: "application/json", filters: [{ name: "Brand", extensions: ["json"] }] }).catch(() => {});
        },
      },
      {
        label: "Use for This Film",
        variant: "primary",
        onClick: async (close) => {
          try {
            await onSave(value(), b.name || undefined);
            close();
          } catch (err) {
            note.textContent = t(err.message);
          }
        },
      },
    ],
  });
}
