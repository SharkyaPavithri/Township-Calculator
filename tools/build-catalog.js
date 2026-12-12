import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const root = path.join(__dirname, "../../..");
const temp = path.join(process.env.TEMP || "/tmp", "township-docs");

function ensureExtracted() {
  const sheet = path.join(temp, "xlsx/xl/worksheets/sheet1.xml");
  if (fs.existsSync(sheet) && fs.existsSync(path.join(temp, "xlsx/xl/sharedStrings.xml"))) return;
  fs.mkdirSync(temp, { recursive: true });
  const xlsx = path.join(root, "Product Details.xlsx");
  const zip = path.join(temp, "xlsx.zip");
  fs.copyFileSync(xlsx, zip);
  execSync(`powershell -NoProfile -Command "Expand-Archive -Force '${zip.replace(/'/g, "''")}' '${path.join(temp, "xlsx").replace(/'/g, "''")}'"`, {
    stdio: "inherit",
  });
}

function decode(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function readStrings() {
  const ss = fs.readFileSync(path.join(temp, "xlsx/xl/sharedStrings.xml"), "utf8");
  const strings = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(ss))) {
    const parts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => decode(x[1]));
    strings.push(parts.join(""));
  }
  return strings;
}

function colIndex(col) {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function readRows(strings) {
  const sheet = fs.readFileSync(path.join(temp, "xlsx/xl/worksheets/sheet1.xml"), "utf8");
  const rows = [];
  const rowRe = /<row[^>]* r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
  let rm;
  while ((rm = rowRe.exec(sheet))) {
    const cells = {};
    const cellRe = /<c r="([A-Z]+)(\d+)"([^/>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm;
    while ((cm = cellRe.exec(rm[2]))) {
      const attrs = cm[3] || "";
      const inner = cm[4] || "";
      const t = / t="([^"]+)"/.exec(attrs);
      const type = t ? t[1] : "";
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
      if (!v) continue;
      const val = type === "s" ? strings[Number(v[1])] ?? "" : v[1];
      cells[colIndex(cm[1])] = String(val).trim();
    }
    rows.push(cells);
  }
  return rows;
}

const ALIAS = {
  cacao: "Cocoa",
  cocoa: "Cocoa",
  peper: "Pepper",
  pepper: "Pepper",
  olive: "Olives",
  olives: "Olives",
  lime: "Key Lime",
  "key lime": "Key Lime",
  milk: "Milk",
  chips: "Potato Chips",
  "banana bread": "Banana Bread",
  avacado: "Avocado",
  avocado: "Avocado",
  "french-fries": "French Fries",
  "french fries": "French Fries",
  "cheese burger": "Cheese Burger",
  cheeseburger: "Cheese Burger",
  dough: "Dough",
  "dough ": "Dough",
  pine: "Pine",
  honey: "Honey",
  grape: "Grape",
  mango: "Mango",
  aloe: "Aloe",
};

function canonical(name) {
  const trimmed = String(name || "").replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed === "~") return "";
  const key = trimmed.toLowerCase();
  return ALIAS[key] || trimmed;
}

function parseClock(text) {
  const hours = /(\d+)\s*h/.exec(text);
  const minutes = /(\d+)\s*m/.exec(text);
  const seconds = /(\d+)\s*s/.exec(text);
  return (hours ? Number(hours[1]) : 0) * 3600 + (minutes ? Number(minutes[1]) : 0) * 60 + (seconds ? Number(seconds[1]) : 0);
}

const CORRECT_TIME = Object.fromEntries([
  ["Peach", "4h"], ["Watermelon", "4h"], ["Plum", "4h"],
  ["Grapes", "7h"], ["Olives", "7h"], ["Key Lime", "7h"],
  ["Fish", "8h"], ["Shrimp", "8h"], ["Lobster", "8h"],
  ["Banana", "9h"], ["Coconut", "9h"], ["Pineapple", "9h"],
  ["Avocado", "10h"], ["Mango", "10h"], ["Aloe", "10h"],
  ["Bread", "5m"], ["Cookies", "15m"], ["Bagel", "30m"], ["Potato Bread", "1h"],
  ["Mushroom Turnover", "1h 15m"], ["Banana Bread", "1h 30m"], ["Pizza", "2h"],
  ["Seafood Pizza", "2h 30m"], ["Apple Strudel", "3h"],
  ["Cream", "15m"], ["Cheese", "30m"], ["Butter", "1h"], ["Yogurt", "1h 30m"],
  ["Peach Yogurt", "2h"], ["Plant Milk", "3h"], ["Tofu", "4h"],
  ["Sugar", "20m"], ["Syrup", "40m"], ["Caramel", "1h 30m"], ["Honey Caramel", "2h 30m"],
  ["Cotton Fabric", "30m"], ["Yarn", "40m"], ["Silk Fabric", "1h 30m"], ["Nylon Thread", "2h"],
  ["Shirt", "1h"], ["Sweater", "1h 30m"], ["Coat", "2h"], ["Hat", "2h 30m"],
  ["Tyrolean Hat", "2h 45m"], ["Dress", "3h"], ["Evening Gown", "3h 30m"], ["Suit", "4h"],
  ["Canapé", "15m"], ["Popcorn", "30m"], ["Granola", "40m"], ["Puffed Rice", "45m"],
  ["Corn Chips", "1h"], ["Glazed Bacon", "1h 20m"], ["Dried Mushrooms", "1h 45m"], ["Potato Chips", "2h"],
  ["Milkshake", "14m 15s"], ["Cheese Burger", "28m 30s"], ["Sandwich", "38m"],
  ["Fish Burger", "42m 45s"], ["Baked Potato", "47m 30s"], ["French-fries", "57m"],
  ["Paper", "1h 25m"], ["Glue", "1h 54m"], ["Paper Towel", "2h 22m"], ["Wallpaper", "2h 51m"], ["Book", "3h 19m"],
  ["Ice Cream Cone", "28m 30s"], ["Mint Chocolate Ice Cream", "57m"], ["Popsicle", "1h 25m"],
  ["Pineapple Sorbet", "2h 22m"], ["Frozen Yogurt", "2h 51m"], ["Ice Cream Bar", "3h 48m"],
  ["Muffin", "28m 30s"], ["Brownie", "38m"], ["Cupcake", "57m"], ["Honey Gingerbread", "57m"],
  ["Donut", "1h 25m"], ["Coconut Macaroon", "1h 25m"], ["Key Lime Pie", "1h 54m"], ["Cheese Cake", "2h 51m"],
  ["Strawberry Jam", "1h 25m"], ["Peach Marmalade", "2h 22m"], ["Watermelon Jam", "2h 51m"],
  ["Grape Jelly", "3h 19m"], ["Plum Jam", "3h 48m"],
  ["Rubber", "57m"], ["Plastic", "1h 25m"], ["Dumbbell", "2h 51m"],
  ["Dough", "28m 30s"], ["Frozen Vegetables", "1h 25m"], ["Dumplings", "3h 19m"],
  ["Plastic Bottle", "1h 25m"], ["Shuttlecock", "38m"], ["Toys", "42m 45s"], ["Ball", "1h 54m"], ["Inflatable Boat", "2h 22m"],
  ["Scrub Brush", "1h 54m"], ["Soap Dispenser", "2h 13m"], ["Clothesline & Clothespins", "2h 41m"],
  ["Plunger", "3h"], ["Feather Duster", "3h 19m"],
  ["Jelly Beans", "1h 54m"], ["Chocolate", "2h 22m"], ["Toffee", "2h 51m"],
  ["Candy Cane", "3h 48m"], ["Honey Marshmallow", "4h 16m"], ["Lollipop", "4h 45m"],
  ["Burrito", "57m"], ["Taco", "1h 25m"], ["Chili Sauce", "1h 54m"], ["Nachos", "2h 51m"],
  ["Eraser", "1h 54m"], ["Sticky Notes", "2h 22m"], ["Bulletin Board", "2h 41m"], ["Highlighter Pen", "3h"],
  ["Chair", "2h 51m"], ["Table", "3h 48m"], ["Couch", "5h 42m"],
  ["Flip Flops", "1h 25m"], ["Sandals", "1h 54m"], ["Pendant", "30m"],
].map(([name, text]) => [canonical(name), parseClock(text)]));
CORRECT_TIME.Grape = CORRECT_TIME.Grapes;
CORRECT_TIME.Canape = CORRECT_TIME.Canapé;
CORRECT_TIME["Honey Ginger Bread"] = CORRECT_TIME["Honey Gingerbread"];

function slug(s) {
  return canonical(s)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

const IMAGE_SLUG = {
  cocoa: "cacao",
  honey: "honeycomb",
  pine: "pine_tree",
  grape: "grapes",
  cheese_cake: "cheesecake",
  honey_ginger_bread: "honey_gingerbread",
  cheese_burger: "cheeseburger",
};

function indexImages() {
  const base = path.join(root, "src/main/resources/images");
  const map = new Map();
  for (const dirent of fs.readdirSync(base, { withFileTypes: true })) {
    if (!dirent.isDirectory() || dirent.name === "layouts") continue;
    for (const file of fs.readdirSync(path.join(base, dirent.name))) {
      if (!file.endsWith(".png")) continue;
      const fileSlug = file.replace(/\.png$/, "");
      map.set(fileSlug, `images/${dirent.name}/${file}`.replace(/\\/g, "/"));
    }
  }
  return map;
}

const TIERS = [
  { category: "quaternary", name: 1, qty: 2, h: 3, m: 4, s: 5 },
  { category: "tertiary", name: 6, qty: 7, h: 8, m: 9, s: 10 },
  { category: "secondary", name: 11, qty: 12, h: 13, m: 14, s: 15 },
  { category: "primary", name: 16, qty: 17, h: 18, m: 19, s: 20 },
];

const ISLAND_HOURS = {
  "Fruits Isle": 4,
  "Olivia Isle": 7,
  "Tropica Isle": 9,
  "Fisherman's Isle": 8,
  "Bonita Isle": 10,
};

const FARM_IDS = new Set(["cow_shed", "chicken_coop", "sheep_farm", "apiary", "pig_farm", "duck_feeder"]);

function num(value) {
  if (value == null || value === "" || value === "~") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function readDuration(row, tier) {
  const raw = [row[tier.h], row[tier.m], row[tier.s]];
  if (raw.every((v) => v == null || v === "")) return null;
  if (raw.some((v) => v === "~")) return { seconds: 0, variable: true };
  const h = num(row[tier.h]) || 0;
  const m = num(row[tier.m]) || 0;
  const s = num(row[tier.s]) || 0;
  return { seconds: h * 3600 + m * 60 + s, variable: false };
}

function facilityType(name) {
  if (!name) return "factory";
  if (name === "Field") return "field";
  if (name === "Mine") return "mine";
  if (name.endsWith("Isle")) return "island";
  if (FARM_IDS.has(slug(name))) return "farm";
  return "factory";
}

function maxUpgrade(name, type) {
  if (type === "factory" && name === "Feed Mill") return 13;
  if (type === "factory") return 53;
  if (type === "island" || type === "train") return 31;
  return 0;
}

ensureExtracted();
const images = indexImages();
const rows = readRows(readStrings()).slice(3);

const products = [];
const byName = new Map();
const locationOrder = [];
let facility = null;
let active = null;
const skipped = [];

function imageFor(name) {
  const id = slug(name);
  const key = IMAGE_SLUG[id] || id;
  return images.get(key) || "";
}

function addProduct(def) {
  const existing = byName.get(def.name);
  if (existing) {
    skipped.push(def.name);
    active = null;
    return null;
  }
  const product = {
    id: slug(def.name),
    name: def.name,
    category: def.category,
    facilityId: slug(def.facility),
    facilityName: def.facility,
    baseTimeSec: def.baseTimeSec,
    yieldQty: def.yieldQty,
    herdSize: def.herdSize || 0,
    variable: !!def.variable,
    chance: def.chance || "",
    image: imageFor(def.name),
    ingredients: [],
    custom: false,
    order: products.length,
  };
  products.push(product);
  byName.set(def.name, product);
  active = product;
  return product;
}

function addIngredient(product, name, qty) {
  const c = canonical(name);
  if (!c || !product || c === product.name) return;
  const q = num(qty);
  if (q == null || q <= 0) return;
  const prev = product.ingredients.find((i) => i.name === c);
  if (prev) prev.qty += q;
  else product.ingredients.push({ name: c, qty: q });
}

for (const row of rows) {
  if (row[0]) {
    facility = row[0];
    if (facility !== "Location" && !locationOrder.includes(facility)) locationOrder.push(facility);
    active = null;
  }
  if (!facility) continue;

  let header = null;
  for (const tier of TIERS) {
    const name = canonical(row[tier.name]);
    const duration = readDuration(row, tier);
    if (name && duration) {
      header = { tier, name, duration };
      break;
    }
  }

  if (header) {
    const type = facilityType(facility);
    let baseTimeSec = header.duration.seconds;
    let chance = "";
    if (type === "island") {
      baseTimeSec = (ISLAND_HOURS[facility] || 0) * 3600;
      const seen = products.filter((p) => p.facilityName === facility).length;
      chance = ["high", "average", "low"][seen] || "low";
    }
    const qty = num(row[header.tier.qty]);
    const isHerd = type === "farm";
    const product = addProduct({
      name: header.name,
      category: header.tier.category,
      facility,
      baseTimeSec,
      yieldQty: !isHerd && type !== "field" && type !== "island" ? qty || 1 : 1,
      herdSize: isHerd && qty ? qty : 0,
      variable: header.duration.variable || (type === "island" && row[header.tier.qty] === "~"),
      chance,
    });
    if (!product) continue;
    for (const tier of TIERS) {
      if (tier === header.tier) continue;
      addIngredient(product, row[tier.name], row[tier.qty]);
    }
    continue;
  }

  if (!active) continue;
  for (const tier of TIERS) addIngredient(active, row[tier.name], row[tier.qty]);
}

for (const product of products) {
  product.ingredients = product.ingredients.map((ing) => {
    let target = byName.get(ing.name);
    if (!target) {
      const ore = /ore$/i.test(ing.name);
      target = {
        id: slug(ing.name),
        name: ing.name,
        category: "primary",
        facilityId: ore ? "mine" : "field",
        facilityName: ore ? "Mine" : "Field",
        baseTimeSec: 0,
        yieldQty: 1,
        herdSize: 0,
        variable: false,
        chance: "",
        image: imageFor(ing.name),
        ingredients: [],
        custom: false,
        order: products.length,
      };
      products.push(target);
      byName.set(ing.name, target);
    }
    return { productId: target.id, qty: ing.qty };
  });
}

function ingredientCategory(product, guard = new Set()) {
  if (!product.ingredients.length) return "primary";
  if (guard.has(product.id)) return "primary";
  guard.add(product.id);
  const cats = product.ingredients.map((ing) => {
    const item = products.find((p) => p.id === ing.productId);
    return ingredientCategory(item, guard);
  });
  guard.delete(product.id);
  if (cats.includes("tertiary") || cats.includes("quaternary")) return "quaternary";
  if (cats.includes("secondary")) return "tertiary";
  return "secondary";
}

for (const product of products) {
  if (!product.ingredients.length) product.category = "primary";
  else product.category = ingredientCategory(product);
  if (CORRECT_TIME[product.name] != null) {
    product.baseTimeSec = CORRECT_TIME[product.name];
    product.variable = false;
  }
}

const missedTimes = Object.keys(CORRECT_TIME).filter((name) => !byName.has(name));

const facilityMap = new Map();
function ensureFacility(id, name, type, extra = {}) {
  if (facilityMap.has(id)) return facilityMap.get(id);
  const facilityRecord = {
    id,
    name,
    type,
    maxUpgrade: maxUpgrade(name, type),
    baseShelves: type === "factory" ? 6 : 0,
    order: locationOrder.indexOf(name) >= 0 ? locationOrder.indexOf(name) : 500 + facilityMap.size,
    ...extra,
  };
  facilityMap.set(id, facilityRecord);
  return facilityRecord;
}

for (const product of products) {
  const type = facilityType(product.facilityName);
  const record = ensureFacility(product.facilityId, product.facilityName, type);
  if (product.herdSize) record.animalCount = product.herdSize;
  if (type === "island") record.travelTimeSec = product.baseTimeSec;
}
const field = ensureFacility("field", "Field", "field", { fieldCount: 15 });
field.order = locationOrder.indexOf("Field") >= 0 ? locationOrder.indexOf("Field") : field.order;
if (!facilityMap.has("mine")) ensureFacility("mine", "Mine", "mine");
ensureFacility("train_1", "First Train", "train");
ensureFacility("train_2", "Second Train", "train");
ensureFacility("train_3", "Third Train", "train");

const missingImages = products.filter((p) => !p.image).map((p) => p.name);
if (missedTimes.length || missingImages.length) {
  if (missedTimes.length) console.error("Durations in Township 2.docx do not match a spreadsheet product:", missedTimes.join(", "));
  if (missingImages.length) console.error("Products have no picture:", missingImages.join(", "));
  process.exit(1);
}
const catalog = {
  version: 6,
  products,
  facilities: [...facilityMap.values()].sort((a, b) => a.order - b.order),
};

const catalogPath = path.join(root, "src/main/resources/data");
fs.mkdirSync(catalogPath, { recursive: true });
fs.writeFileSync(path.join(catalogPath, "catalog.json"), JSON.stringify(catalog, null, 2));

const counts = products.reduce((acc, p) => {
  acc[p.category] = (acc[p.category] || 0) + 1;
  return acc;
}, {});
console.log("products", products.length, counts);
console.log("facilities", catalog.facilities.length);
console.log("skipped duplicate headers", [...new Set(skipped)].join(", ") || "(none)");
console.log("missing images", missingImages.join(", ") || "(none)");
console.log("durations not matched", missedTimes.join(", ") || "(none)");
console.log("location order", catalog.facilities.map((item) => item.name).join(" > "));
