// Takes orders and keeps them in the app's own SQLite database (data.js), so they are still there tomorrow.
import { db } from "./data.js";
import { CURRENCY, DONE, LESS, LOCALE, MENU, MORE } from "./menu.js";

const $ = (id) => document.getElementById(id);
const money = new Intl.NumberFormat(LOCALE, { style: "currency", currency: CURRENCY });
const count = MENU.map(() => 0);
const total = () => MENU.reduce((sum, item, i) => sum + item.price * count[i], 0);

await db.run("CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, name TEXT NOT NULL, what TEXT NOT NULL, total REAL NOT NULL)");

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** The menu: one row for each item, with a counter. */
const rows = MENU.map((item, i) => {
  const number = el("output", { textContent: "0" });
  const row = el("li");
  const change = (by) => {
    count[i] = Math.max(0, count[i] + by);
    number.textContent = count[i];
    row.classList.toggle("picked", count[i] > 0);
    $("sum").textContent = money.format(total());
  };
  row.append(
    el("div", { className: "what" }, el("b", { textContent: item.name }), el("span", { textContent: item.note })),
    el("span", { className: "price", textContent: money.format(item.price) }),
    el("div", { className: "count" },
      el("button", { type: "button", textContent: "−", ariaLabel: LESS + item.name, onclick: () => change(-1) }),
      number,
      el("button", { type: "button", textContent: "+", ariaLabel: MORE + item.name, onclick: () => change(1) })),
  );
  return { row, clear: () => change(-count[i]) };
});
$("items").append(...rows.map((r) => r.row));

async function drawOrders() {
  const orders = await db.all("SELECT id, name, what, total FROM orders ORDER BY id DESC");
  $("orders").replaceChildren(...orders.map((order) => el("li", {},
    el("div", { className: "what" }, el("b", { textContent: order.name }), el("span", { textContent: `${order.what} · ${money.format(order.total)}` })),
    el("button", { type: "button", className: "done", textContent: DONE, onclick: async () => {
      await db.run("DELETE FROM orders WHERE id = ?", [order.id]);
      await drawOrders();
    } }))));
  $("none").hidden = orders.length > 0;
}

$("order").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!total()) return;
  const what = MENU.map((item, i) => count[i] && `${count[i]} × ${item.name}`).filter(Boolean).join(", ");
  await db.run("INSERT INTO orders (name, what, total) VALUES (?, ?, ?)", [$("name").value.trim(), what, total()]);
  $("name").value = "";
  for (const r of rows) r.clear();
  await drawOrders();
});

$("sum").textContent = money.format(0);
await drawOrders();
