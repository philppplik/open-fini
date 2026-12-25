// Two small things that change with the day. Without this file the page still says everything it needs to.
const now = new Date();

// today's bun: the list stands in data-today of the menu, one for each day, starting on Sunday
const today = document.querySelector("[data-today]");
if (today) today.querySelector("b").textContent = today.dataset.today.split("|")[now.getDay()];

// opening hours: mark today's row and say whether the door is open
for (const row of document.querySelectorAll("[data-days]")) {
  if (!row.dataset.days.split(" ").includes(String(now.getDay()))) continue;
  row.classList.add("is-today");
  const [from, to] = row.dataset.open.split(" ").map(Number);
  const hour = now.getHours() + now.getMinutes() / 60;
  const sign = document.querySelector("[data-open-now]");
  sign.textContent = hour >= from && hour < to ? sign.dataset.openNow : sign.dataset.closedNow;
}
