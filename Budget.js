// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: gray; icon-glyph: magic;
// Budget.js — Personal Budget Planner for Scriptable
// Plan monthly budgets, log expenses, and track planned vs. actual.
// Data is saved as JSON in Scriptable's documents folder and reloaded
// on every launch, so nothing is lost between uses.
//
// INSTALL: Scriptable > + (new script) > paste this in > name it "Budget".
// Run it from the app, or add it as a Home Screen shortcut / widget tap.

// ---------- Config ----------
const CONFIG = {
  currency: "$",
  fileName: "budget-data.json",
  useICloud: false, // set true to store the data file in the iCloud Scriptable folder instead of locally
};

// ---------- Storage ----------
const fm = CONFIG.useICloud ? FileManager.iCloud() : FileManager.local();
const DATA_PATH = fm.joinPath(fm.documentsDirectory(), CONFIG.fileName);

function defaultData() {
  return { version: 2, months: {}, scheduled: [] };
}

async function loadData() {
  try {
    if (fm.fileExists(DATA_PATH)) {
      if (CONFIG.useICloud && !fm.isFileDownloaded(DATA_PATH)) {
        await fm.downloadFileFromiCloud(DATA_PATH);
      }
      const parsed = JSON.parse(fm.readString(DATA_PATH));
      if (parsed && parsed.months) return parsed;
    }
  } catch (e) {
    console.error("Load failed, starting fresh: " + e);
  }
  return defaultData();
}

function saveData(data) {
  try {
    fm.writeString(DATA_PATH, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error("Save failed: " + e);
  }
}

// ---------- Helpers ----------
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(key) {
  const [y, m] = key.split("-").map(Number);
  const f = new DateFormatter();
  f.dateFormat = "MMMM yyyy";
  return f.string(new Date(y, m - 1, 1));
}

function shiftMonth(key, delta) {
  const [y, m] = key.split("-").map(Number);
  return monthKey(new Date(y, m - 1 + delta, 1));
}

function ensureMonth(data, key) {
  if (!data.months[key]) data.months[key] = { income: 0, categories: [] };
  return data.months[key];
}

function fmtMoney(n) {
  const neg = n < 0;
  let [intPart, decPart] = (Math.round(Math.abs(n) * 100) / 100).toFixed(2).split(".");
  intPart = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (neg ? "-" : "") + CONFIG.currency + intPart + "." + decPart;
}

function parseMoney(str) {
  if (str == null) return null;
  const cleaned = String(str).replace(/[^0-9.\-]/g, "");
  if (cleaned === "" || cleaned === "-" || cleaned === ".") return null;
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

function catSpent(cat) {
  return cat.transactions.reduce((s, t) => s + t.amount, 0);
}

function monthTotals(month) {
  return {
    income: month.income,
    planned: month.categories.reduce((s, c) => s + c.planned, 0),
    spent: month.categories.reduce((s, c) => s + catSpent(c), 0),
  };
}

// ---------- Scheduled events engine ----------
function advanceDate(date, repeat) {
  const d = new Date(date);
  if (repeat === "weekly") d.setDate(d.getDate() + 7);
  else if (repeat === "monthly") d.setMonth(d.getMonth() + 1);
  else if (repeat === "yearly") d.setFullYear(d.getFullYear() + 1);
  return d;
}

function getOccurrences(event, fromExclusive, toInclusive) {
  const dates = [];
  const start = new Date(event.startDate);
  if (event.repeat === "none") {
    const ts = start.getTime();
    if (ts > fromExclusive && ts <= toInclusive) dates.push(ts);
    return dates;
  }
  let d = new Date(start);
  while (d.getTime() <= fromExclusive) d = advanceDate(d, event.repeat);
  while (d.getTime() <= toInclusive) {
    if (event.endDate && d.getTime() > event.endDate) break;
    dates.push(d.getTime());
    d = advanceDate(d, event.repeat);
  }
  return dates;
}

function applyScheduledEvent(data, event, ts) {
  const key = monthKey(new Date(ts));
  const month = ensureMonth(data, key);
  if (event.type === "income") {
    month.income += event.amount;
  } else {
    const catName = event.categoryName || "Scheduled";
    let cat = month.categories.find((c) => c.name === catName);
    if (!cat) {
      cat = { id: uid(), name: catName, planned: 0, transactions: [] };
      month.categories.push(cat);
    }
    cat.transactions.push({ id: uid(), amount: event.amount, note: event.note || "", date: ts });
  }
}

function processScheduled(data) {
  if (!data.scheduled) { data.scheduled = []; return; }
  const now = Date.now();
  let changed = false;
  for (const event of data.scheduled) {
    const from = event.lastApplied != null ? event.lastApplied : event.startDate - 1;
    const hits = getOccurrences(event, from, now);
    for (const ts of hits) {
      applyScheduledEvent(data, event, ts);
      event.lastApplied = ts;
      changed = true;
    }
  }
  if (changed) saveData(data);
}

const COLORS = {
  green: Color.dynamic(new Color("1a7f37"), new Color("3fb950")),
  red: Color.dynamic(new Color("cf222e"), new Color("ff7b72")),
  gray: Color.dynamic(new Color("57606a"), new Color("8b949e")),
  accent: Color.dynamic(new Color("0969da"), new Color("58a6ff")),
};

// ---------- Input dialogs ----------
async function promptText(title, message, placeholder, initial) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addTextField(placeholder || "", initial != null ? String(initial) : "");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  const idx = await a.present();
  return idx === -1 ? null : a.textFieldValue(0);
}

async function promptNumber(title, message, initial) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addTextField("0.00", initial != null ? String(initial) : "");
  a.addAction("Save");
  a.addCancelAction("Cancel");
  const idx = await a.present();
  return idx === -1 ? null : parseMoney(a.textFieldValue(0));
}

async function confirmDelete(title, message) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  a.addDestructiveAction("Delete");
  a.addCancelAction("Cancel");
  return (await a.present()) === 0;
}

async function chooseAction(title, message, options) {
  const a = new Alert();
  a.title = title;
  if (message) a.message = message;
  for (const o of options) {
    if (o.destructive) a.addDestructiveAction(o.label);
    else a.addAction(o.label);
  }
  a.addCancelAction("Cancel");
  return await a.presentSheet();
}

// ---------- Scheduled events screens ----------
async function addScheduledEvent(data) {
  const typeIdx = await chooseAction("Event Type", "What kind of event?", [
    { label: "Income" },
    { label: "Expense" },
  ]);
  if (typeIdx === -1) return;
  const type = typeIdx === 0 ? "income" : "expense";

  let categoryName = null;
  if (type === "expense") {
    const cat = await promptText("Category", "Which budget category?", "e.g. Rent", "");
    if (!cat || !cat.trim()) return;
    categoryName = cat.trim();
  }

  const amount = await promptNumber("Amount", type === "income" ? "Income amount" : `Amount for ${categoryName}`, 0);
  if (amount == null) return;

  const note = await promptText("Note (optional)", "", type === "income" ? "e.g. Paycheck" : "e.g. Landlord", "");

  const dp = new DatePicker();
  dp.initialDate = new Date();
  const startDate = await dp.pickDate();
  if (!startDate) return;

  const repeatIdx = await chooseAction("Repeat", "How often does this occur?", [
    { label: "Once (no repeat)" },
    { label: "Weekly" },
    { label: "Monthly" },
    { label: "Yearly" },
  ]);
  if (repeatIdx === -1) return;
  const repeat = ["none", "weekly", "monthly", "yearly"][repeatIdx];

  let endDate = null;
  if (repeat !== "none") {
    const endIdx = await chooseAction("End Date", "Does this event stop at some point?", [
      { label: "No end date" },
      { label: "Set end date" },
    ]);
    if (endIdx === 1) {
      const edp = new DatePicker();
      edp.initialDate = new Date();
      const ed = await edp.pickDate();
      if (ed) endDate = ed.getTime();
    }
  }

  if (!data.scheduled) data.scheduled = [];
  data.scheduled.push({
    id: uid(),
    type,
    amount,
    note: (note || "").trim(),
    categoryName,
    startDate: startDate.getTime(),
    repeat,
    endDate,
    lastApplied: null,
  });
  saveData(data);
}

async function showScheduled(data) {
  if (!data.scheduled) data.scheduled = [];
  const table = new UITable();
  table.showSeparators = true;

  const df = new DateFormatter();
  df.useShortDateStyle();
  df.useNoTimeStyle();

  const repeatLabel = { none: "Once", weekly: "Weekly", monthly: "Monthly", yearly: "Yearly" };

  function render() {
    table.removeAllRows();

    const hdr = new UITableRow();
    hdr.isHeader = true;
    hdr.dismissOnSelect = false;
    hdr.addText("Scheduled Events");
    table.addRow(hdr);

    if (data.scheduled.length === 0) {
      const empty = new UITableRow();
      empty.dismissOnSelect = false;
      const c = empty.addText("No scheduled events", "Tap “Add Event” to schedule income or expenses");
      c.subtitleColor = COLORS.gray;
      table.addRow(empty);
    }

    for (const ev of data.scheduled) {
      const row = new UITableRow();
      row.dismissOnSelect = false;
      row.height = 52;
      const title = ev.note || (ev.type === "income" ? "Income" : ev.categoryName);
      const sub = `${repeatLabel[ev.repeat]} · ${ev.type === "income" ? "Income" : ev.categoryName} · from ${df.string(new Date(ev.startDate))}`;
      const left = row.addText(title, sub);
      left.widthWeight = 65;
      left.subtitleColor = COLORS.gray;
      const right = row.addText(fmtMoney(ev.amount));
      right.widthWeight = 35;
      right.rightAligned();
      right.titleColor = ev.type === "income" ? COLORS.green : COLORS.red;
      row.onSelect = async () => {
        const idx = await chooseAction(title, fmtMoney(ev.amount), [
          { label: "Delete", destructive: true },
        ]);
        if (idx === 0 && await confirmDelete("Delete scheduled event?", "Already-applied entries won't be removed.")) {
          data.scheduled = data.scheduled.filter((e) => e.id !== ev.id);
          saveData(data);
        }
        render();
        table.reload();
      };
      table.addRow(row);
    }

    const addRow = new UITableRow();
    addRow.dismissOnSelect = false;
    const addCell = addRow.addText("＋  Add Event");
    addCell.titleColor = COLORS.accent;
    addRow.onSelect = async () => {
      await addScheduledEvent(data);
      render();
      table.reload();
    };
    table.addRow(addRow);
  }

  render();
  await table.present(false);
}

// ---------- Overview screen ----------
async function showOverview(data, startKey) {
  let currentKey = startKey;
  const table = new UITable();
  table.showSeparators = true;

  function infoRow(label, value, valueColor) {
    const r = new UITableRow();
    r.dismissOnSelect = false;
    const l = r.addText(label);
    l.widthWeight = 60;
    const v = r.addText(value);
    v.widthWeight = 40;
    v.rightAligned();
    if (valueColor) v.titleColor = valueColor;
    return r;
  }

  function render() {
    table.removeAllRows();
    const month = ensureMonth(data, currentKey);
    const t = monthTotals(month);
    const remaining = t.income - t.spent;

    // Month navigation header
    const header = new UITableRow();
    header.dismissOnSelect = false;
    header.height = 58;
    const prev = header.addButton("‹");
    prev.widthWeight = 16;
    prev.onTap = () => { currentKey = shiftMonth(currentKey, -1); render(); table.reload(); };
    const title = header.addText(monthLabel(currentKey));
    title.widthWeight = 68;
    title.centerAligned();
    title.titleFont = Font.boldSystemFont(20);
    const next = header.addButton("›");
    next.widthWeight = 16;
    next.onTap = () => { currentKey = shiftMonth(currentKey, 1); render(); table.reload(); };
    table.addRow(header);

    // Income (tap to edit)
    const incomeRow = infoRow("Income", fmtMoney(t.income));
    incomeRow.onSelect = async () => {
      const n = await promptNumber("Monthly Income", "Expected income for " + monthLabel(currentKey), month.income);
      if (n != null) { month.income = n; saveData(data); render(); table.reload(); }
    };
    table.addRow(incomeRow);

    table.addRow(infoRow("Planned", fmtMoney(t.planned)));
    table.addRow(infoRow("Spent", fmtMoney(t.spent)));
    table.addRow(infoRow("Remaining", fmtMoney(remaining), remaining < 0 ? COLORS.red : COLORS.green));

    // Categories header
    const catHeader = new UITableRow();
    catHeader.isHeader = true;
    catHeader.dismissOnSelect = false;
    catHeader.addText("Categories");
    table.addRow(catHeader);

    if (month.categories.length === 0) {
      const empty = new UITableRow();
      empty.dismissOnSelect = false;
      const c = empty.addText("No categories yet", "Tap “Add Category” below to start planning");
      c.subtitleColor = COLORS.gray;
      table.addRow(empty);
    }

    for (const cat of month.categories) {
      const spent = catSpent(cat);
      const rem = cat.planned - spent;
      const row = new UITableRow();
      row.dismissOnSelect = false;
      row.height = 52;
      const name = row.addText(cat.name, `${fmtMoney(spent)} of ${fmtMoney(cat.planned)}`);
      name.widthWeight = 64;
      name.subtitleColor = COLORS.gray;
      const right = row.addText(fmtMoney(rem), rem < 0 ? "over budget" : "left");
      right.widthWeight = 36;
      right.rightAligned();
      right.titleColor = rem < 0 ? COLORS.red : COLORS.green;
      right.subtitleColor = COLORS.gray;
      row.onSelect = async () => {
        await showCategory(data, currentKey, cat.id);
        render();
        table.reload();
      };
      table.addRow(row);
    }

    // Add category
    const addRow = new UITableRow();
    addRow.dismissOnSelect = false;
    const addCell = addRow.addText("＋  Add Category");
    addCell.titleColor = COLORS.accent;
    addRow.onSelect = async () => {
      const name = await promptText("New Category", "What are you budgeting for?", "e.g. Groceries");
      if (name && name.trim()) {
        const planned = await promptNumber("Planned Amount", `Monthly budget for ${name.trim()}`, 0);
        month.categories.push({ id: uid(), name: name.trim(), planned: planned || 0, transactions: [] });
        saveData(data);
        render();
        table.reload();
      }
    };
    table.addRow(addRow);

    // Scheduled events
    const schedRow = new UITableRow();
    schedRow.dismissOnSelect = false;
    const schedCell = schedRow.addText("⏰  Scheduled Events");
    schedCell.titleColor = COLORS.accent;
    schedRow.onSelect = async () => {
      await showScheduled(data);
      render();
      table.reload();
    };
    table.addRow(schedRow);

    // Tools
    const toolsRow = new UITableRow();
    toolsRow.dismissOnSelect = false;
    const toolsCell = toolsRow.addText("⋯  Tools");
    toolsCell.titleColor = COLORS.gray;
    toolsRow.onSelect = async () => {
      const idx = await chooseAction("Tools", monthLabel(currentKey), [
        { label: "Copy categories from previous month" },
        { label: "Reset spending this month" },
        { label: "Delete this month", destructive: true },
      ]);
      if (idx === 0) {
        const prev = data.months[shiftMonth(currentKey, -1)];
        if (prev && prev.categories.length) {
          for (const c of prev.categories) {
            month.categories.push({ id: uid(), name: c.name, planned: c.planned, transactions: [] });
          }
          saveData(data);
        }
      } else if (idx === 1) {
        if (await confirmDelete("Reset spending?", "Clears all logged expenses for " + monthLabel(currentKey) + ". Planned amounts stay.")) {
          for (const c of month.categories) c.transactions = [];
          saveData(data);
        }
      } else if (idx === 2) {
        if (await confirmDelete("Delete this month?", "Removes all categories and expenses for " + monthLabel(currentKey) + ".")) {
          delete data.months[currentKey];
          saveData(data);
        }
      }
      ensureMonth(data, currentKey);
      render();
      table.reload();
    };
    table.addRow(toolsRow);
  }

  render();
  await table.present(true);
}

// ---------- Category detail screen ----------
async function showCategory(data, mKey, catId) {
  const month = data.months[mKey];
  const table = new UITable();
  table.showSeparators = true;

  const getCat = () => month.categories.find((c) => c.id === catId);

  function render() {
    table.removeAllRows();
    const cat = getCat();
    if (!cat) {
      const r = new UITableRow();
      r.dismissOnSelect = false;
      r.addText("Category deleted", "Swipe down to go back");
      table.addRow(r);
      return;
    }

    const spent = catSpent(cat);
    const rem = cat.planned - spent;

    const header = new UITableRow();
    header.isHeader = true;
    header.dismissOnSelect = false;
    header.height = 54;
    const h = header.addText(
      cat.name,
      `Planned ${fmtMoney(cat.planned)}  ·  Spent ${fmtMoney(spent)}  ·  ${rem < 0 ? "Over" : "Left"} ${fmtMoney(Math.abs(rem))}`
    );
    h.titleFont = Font.boldSystemFont(19);
    h.subtitleColor = rem < 0 ? COLORS.red : COLORS.gray;
    table.addRow(header);

    // Add expense
    const addRow = new UITableRow();
    addRow.dismissOnSelect = false;
    const addCell = addRow.addText("＋  Add Expense");
    addCell.titleColor = COLORS.accent;
    addRow.onSelect = async () => {
      const amt = await promptNumber("Add Expense", "Amount spent in " + cat.name, "");
      if (amt != null) {
        const note = await promptText("Note (optional)", "", "e.g. Safeway", "");
        cat.transactions.push({ id: uid(), amount: amt, note: (note || "").trim(), date: Date.now() });
        saveData(data);
        render();
        table.reload();
      }
    };
    table.addRow(addRow);

    // Edit planned
    const planRow = new UITableRow();
    planRow.dismissOnSelect = false;
    planRow.addText("Edit planned amount");
    planRow.onSelect = async () => {
      const n = await promptNumber("Planned Amount", cat.name, cat.planned);
      if (n != null) { cat.planned = n; saveData(data); render(); table.reload(); }
    };
    table.addRow(planRow);

    // Manage (rename / delete)
    const manageRow = new UITableRow();
    manageRow.dismissOnSelect = false;
    const manageCell = manageRow.addText("Rename / Delete category");
    manageCell.titleColor = COLORS.gray;
    manageRow.onSelect = async () => {
      const idx = await chooseAction(cat.name, "", [
        { label: "Rename" },
        { label: "Delete category", destructive: true },
      ]);
      if (idx === 0) {
        const nm = await promptText("Rename", "", "name", cat.name);
        if (nm && nm.trim()) { cat.name = nm.trim(); saveData(data); }
      } else if (idx === 1) {
        if (await confirmDelete("Delete " + cat.name + "?", "This removes the category and all its expenses.")) {
          month.categories = month.categories.filter((c) => c.id !== catId);
          saveData(data);
        }
      }
      render();
      table.reload();
    };
    table.addRow(manageRow);

    // Transactions header
    const txHeader = new UITableRow();
    txHeader.isHeader = true;
    txHeader.dismissOnSelect = false;
    txHeader.addText("Expenses");
    table.addRow(txHeader);

    if (cat.transactions.length === 0) {
      const empty = new UITableRow();
      empty.dismissOnSelect = false;
      const c = empty.addText("Nothing logged yet");
      c.titleColor = COLORS.gray;
      table.addRow(empty);
    }

    const df = new DateFormatter();
    df.useShortDateStyle();
    df.useNoTimeStyle();

    const txns = [...cat.transactions].sort((a, b) => b.date - a.date);
    for (const tx of txns) {
      const row = new UITableRow();
      row.dismissOnSelect = false;
      const left = row.addText(tx.note || "(no note)", df.string(new Date(tx.date)));
      left.widthWeight = 68;
      left.subtitleColor = COLORS.gray;
      const right = row.addText(fmtMoney(tx.amount));
      right.widthWeight = 32;
      right.rightAligned();
      row.onSelect = async () => {
        const idx = await chooseAction("Expense", `${fmtMoney(tx.amount)}${tx.note ? " · " + tx.note : ""}`, [
          { label: "Edit amount" },
          { label: "Edit note" },
          { label: "Delete", destructive: true },
        ]);
        if (idx === 0) {
          const n = await promptNumber("Edit amount", "", tx.amount);
          if (n != null) { tx.amount = n; saveData(data); }
        } else if (idx === 1) {
          const t = await promptText("Edit note", "", "note", tx.note);
          if (t != null) { tx.note = t.trim(); saveData(data); }
        } else if (idx === 2) {
          cat.transactions = cat.transactions.filter((x) => x.id !== tx.id);
          saveData(data);
        }
        render();
        table.reload();
      };
      table.addRow(row);
    }
  }

  render();
  await table.present(false);
}

// ---------- Main ----------
async function main() {
  const data = await loadData();
  if (!data.scheduled) data.scheduled = [];
  processScheduled(data);
  const startKey = monthKey(new Date());
  ensureMonth(data, startKey);
  saveData(data);
  await showOverview(data, startKey);
  Script.complete();
}

await main();
