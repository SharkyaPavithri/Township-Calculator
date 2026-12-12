import { existsSync, readFileSync } from "fs";
import { calculate, findProduct, validateRecipe, academyEffects, choicesForLevel } from "../main/resources/js/engine.js";
import { nextCatalogState } from "../main/resources/js/db.js";

const catalog = JSON.parse(readFileSync(new URL("../main/resources/data/catalog.json", import.meta.url), "utf8"));

function id(name) {
  const product = findProduct(catalog.products, name);
  if (!product) throw new Error(`Missing product ${name}`);
  return product.id;
}

function qty(result, name) {
  const line = result.lines.find((item) => item.productId === id(name));
  return line ? line.net : 0;
}

const sample = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{
    type: "plane",
    items: [
      { productId: id("Mint Chocolate Ice Cream"), qty: 2 },
      { productId: id("Cheese Burger"), qty: 3 },
      { productId: id("Sandwich"), qty: 3 },
      { productId: id("Table"), qty: 1 },
    ],
  }],
  inventory: {},
});

const expected = {
  Milk: 19,
  Wheat: 18,
  Cocoa: 6,
  Strawberry: 6,
  Mint: 4,
  Tomato: 3,
  Pine: 3,
  Sugarcane: 2,
  Cream: 2,
  Sugar: 2,
  Bread: 9,
  Cheese: 3,
  Butter: 3,
  Chocolate: 2,
};
let failed = 0;
for (const [name, value] of Object.entries(expected)) {
  const actual = qty(sample, name);
  if (actual !== value) {
    failed += 1;
    console.error(`FAIL ${name}: expected ${value}, got ${actual}`);
  }
}
if (qty(sample, "Mint Chocolate Ice Cream") !== 2) {
  failed += 1;
  console.error("FAIL ordered quaternary qty");
}

const deducted = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: sample.requested.length ? [{
    type: "plane",
    items: [
      { productId: id("Mint Chocolate Ice Cream"), qty: 2 },
      { productId: id("Cheese Burger"), qty: 3 },
      { productId: id("Sandwich"), qty: 3 },
      { productId: id("Table"), qty: 1 },
    ],
  }] : [],
  inventory: { [id("Milk")]: 10 },
});
if (qty(deducted, "Milk") !== 9 || qty(deducted, "Wheat") !== 18 || qty(deducted, "Cocoa") !== 6) {
  failed += 1;
  console.error("FAIL inventory deduction", qty(deducted, "Milk"), qty(deducted, "Wheat"), qty(deducted, "Cocoa"));
}

const bread = findProduct(catalog.products, "Bread");
const plain = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ type: "helicopter", items: [{ productId: bread.id, qty: 1 }] }],
});
const plainBread = plain.facilities.find((bucket) => bucket.facility.id === "bakery").jobs[0].secondsEach;
if (Math.abs(plainBread - bread.baseTimeSec) > 0.01) {
  failed += 1;
  console.error("FAIL base bread time", plainBread, bread.baseTimeSec);
}
const tenPercent = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ type: "helicopter", items: [{ productId: bread.id, qty: 1 }] }],
  timeReductions: { bakery: 0.1 },
});
const reducedBread = tenPercent.facilities.find((bucket) => bucket.facility.id === "bakery").jobs[0].secondsEach;
if (Math.abs(reducedBread - bread.baseTimeSec * 0.9) > 0.01) {
  failed += 1;
  console.error("FAIL 10% bakery reduction", reducedBread, bread.baseTimeSec * 0.9);
}
const bakery = {
  ...catalog.facilities.find((facility) => facility.id === "bakery"),
  level: 5,
  upgrades: [
    { level: 2, attribute: "time" },
    { level: 3, attribute: "coins" },
    { level: 5, attribute: "shelf" },
  ],
};
const level5 = academyEffects(bakery, 5);
if (level5.timeSteps !== 1 || level5.coinSteps !== 1 || level5.shelves !== 7) {
  failed += 1;
  console.error("FAIL academy steps", level5);
}
if (Math.abs(level5.timeReductionPct - 0.05) > 0.001 || Math.abs(level5.coinBonusPct - 0.05) > 0.001) {
  failed += 1;
  console.error("FAIL upgrade percents", level5.timeReductionPct, level5.coinBonusPct);
}
const twice = academyEffects({
  ...bakery,
  level: 4,
  upgrades: [
    { level: 2, attribute: "time" },
    { level: 3, attribute: "time" },
    { level: 4, attribute: "xp" },
  ],
}, 4);
if (Math.abs(twice.timeReductionPct - 0.1) > 0.001 || Math.abs(twice.xpBonusPct - 0.05) > 0.001) {
  failed += 1;
  console.error("FAIL stacked upgrade percents", twice);
}

function takeEveryUpgrade(facility) {
  const upgrades = [];
  for (let level = 2; level <= facility.maxUpgrade; level += 1) {
    const [attribute] = choicesForLevel(facility, level);
    if (attribute) upgrades.push({ level, attribute });
  }
  return academyEffects({ ...facility, level: facility.maxUpgrade, upgrades }, facility.maxUpgrade);
}
const feedMill = takeEveryUpgrade({ id: "feed_mill", name: "Feed Mill", type: "factory", maxUpgrade: 13, baseShelves: 6 });
if (Math.abs(feedMill.timeReductionPct - 0.5) > 0.001 || feedMill.shelves !== 8) {
  failed += 1;
  console.error("FAIL feed mill cap", feedMill);
}
const trainCap = takeEveryUpgrade({ id: "train_1", name: "First Train", type: "train", maxUpgrade: 31 });
if (Math.abs(trainCap.timeReductionPct - 0.5) > 0.001 || Math.abs(trainCap.xpBonusPct - 1) > 0.001) {
  failed += 1;
  console.error("FAIL train cap", trainCap);
}
const islandCap = takeEveryUpgrade({ id: "fruits_isle", name: "Fruits Isle", type: "island", maxUpgrade: 31 });
if (Math.abs(islandCap.timeReductionPct - 0.5) > 0.001 || islandCap.chance2Steps !== 10 || islandCap.chance3Steps !== 10) {
  failed += 1;
  console.error("FAIL island cap", islandCap);
}
const dairyLevel = choicesForLevel({ id: "dairy", name: "Dairy", type: "factory", maxUpgrade: 53 }, 3);
if (dairyLevel.includes("time") || !dairyLevel.includes("coins") || !dairyLevel.includes("xp")) {
  failed += 1;
  console.error("FAIL factory level 3 choices", dairyLevel);
}
if (findProduct(catalog.products, "Bread").baseTimeSec !== 300) {
  failed += 1;
  console.error("FAIL bread duration", findProduct(catalog.products, "Bread").baseTimeSec);
}
if (catalog.facilities[0]?.name !== "Field") {
  failed += 1;
  console.error("FAIL facility order", catalog.facilities.slice(0, 5).map((facility) => facility.name));
}
const bakeryProducts = catalog.products.filter((product) => product.facilityId === "bakery");
const bakeryOrders = bakeryProducts.map((product) => product.order);
if (bakeryOrders.some((order, index) => index && order < bakeryOrders[index - 1])) {
  failed += 1;
  console.error("FAIL bakery product order", bakeryProducts.map((product) => product.name));
}
const combined = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{
    items: [
      { productId: id("Cheese Burger"), qty: 1 },
      { productId: id("Sandwich"), qty: 1 },
      { productId: id("Wheat"), qty: 3 },
    ],
  }],
});
if (qty(combined, "Wheat") !== 9 || qty(combined, "Bread") !== 3) {
  failed += 1;
  console.error("FAIL combined wheat", qty(combined, "Wheat"), qty(combined, "Bread"));
}
const wheatLeft = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: combined.requested.length ? [{
    items: [
      { productId: id("Cheese Burger"), qty: 1 },
      { productId: id("Sandwich"), qty: 1 },
      { productId: id("Wheat"), qty: 3 },
    ],
  }] : [],
  inventory: { [id("Wheat")]: 3 },
});
if (qty(wheatLeft, "Wheat") !== 6) {
  failed += 1;
  console.error("FAIL barn deducted at the end", qty(wheatLeft, "Wheat"));
}
const breadCovered = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{
    items: [
      { productId: id("Cheese Burger"), qty: 1 },
      { productId: id("Sandwich"), qty: 1 },
      { productId: id("Wheat"), qty: 3 },
    ],
  }],
  inventory: { [id("Bread")]: 3 },
});
if (qty(breadCovered, "Bread") !== 0 || qty(breadCovered, "Wheat") !== 9) {
  failed += 1;
  console.error("FAIL barn bread does not shrink wheat", qty(breadCovered, "Bread"), qty(breadCovered, "Wheat"));
}

let cycleBlocked = false;
try {
  const a = { id: "loop_a", name: "Loop A", ingredients: [{ productId: "loop_b", qty: 1 }] };
  const b = { id: "loop_b", name: "Loop B", category: "secondary", ingredients: [{ productId: "wheat", qty: 1 }], baseTimeSec: 10, yieldQty: 1 };
  validateRecipe(catalog.products.concat([b]), { ...a, baseTimeSec: 10, yieldQty: 1, category: "tertiary" });
} catch (error) {
  cycleBlocked = /loop/i.test(error.message);
}
if (!cycleBlocked) {
  const products = catalog.products.concat([
    { id: "loop_a", name: "Loop A", category: "secondary", facilityId: "bakery", ingredients: [{ productId: "loop_b", qty: 1 }], baseTimeSec: 5, yieldQty: 1 },
    { id: "loop_b", name: "Loop B", category: "secondary", facilityId: "bakery", ingredients: [{ productId: "loop_a", qty: 1 }], baseTimeSec: 5, yieldQty: 1 },
  ]);
  let threw = false;
  try {
    calculate({ products, facilities: catalog.facilities, orders: [{ items: [{ productId: "loop_a", qty: 1 }] }] });
  } catch (error) {
    threw = /loop/i.test(error.message);
  }
  if (!threw) {
    failed += 1;
    console.error("FAIL cycle was not rejected");
  }
}

const heavyItems = catalog.products
  .filter((product) => product.category === "quaternary" || product.category === "tertiary")
  .slice(0, 24)
  .map((product) => ({ productId: product.id, qty: 2 }));
const started = performance.now();
calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ type: "plane", items: heavyItems }],
});
const elapsed = performance.now() - started;
if (elapsed > 200) {
  failed += 1;
  console.error("FAIL calculation slower than 200ms", elapsed);
}

const shared = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ items: [{ productId: id("Cheese"), qty: 2 }, { productId: id("Butter"), qty: 1 }] }],
  inventory: { [id("Milk")]: 5 },
});
if (qty(shared, "Milk") !== 2 || qty(shared, "Cheese") !== 2 || qty(shared, "Butter") !== 1) {
  failed += 1;
  console.error("FAIL shared milk deducted once", qty(shared, "Milk"), qty(shared, "Cheese"), qty(shared, "Butter"));
}
const covered = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ items: [{ productId: id("Milk"), qty: 4 }] }],
  inventory: { [id("Milk")]: 100 },
});
if (qty(covered, "Milk") !== 0 || covered.lines.some((line) => line.net < 0 || line.fromBarn > line.gross)) {
  failed += 1;
  console.error("FAIL barn cannot leave a negative quantity");
}
const feed = calculate({
  products: catalog.products,
  facilities: catalog.facilities,
  orders: [{ items: [{ productId: id("Cow Feed"), qty: 4 }] }],
});
if (qty(feed, "Cow Feed") !== 4 || qty(feed, "Wheat") !== 4 || qty(feed, "Corn") !== 2) {
  failed += 1;
  console.error("FAIL feed mill yield", qty(feed, "Cow Feed"), qty(feed, "Wheat"), qty(feed, "Corn"));
}
for (const tier of ["primary", "secondary", "tertiary", "quaternary"]) {
  if (!sample.byCategory[tier]?.length) {
    failed += 1;
    console.error("FAIL sample missing tier", tier);
  }
}
const timedBakery = catalog.facilities.map((facility) => facility.id === "bakery"
  ? { ...facility, level: 2, upgrades: [{ level: 2, attribute: "time" }] }
  : facility);
const timed = calculate({
  products: catalog.products,
  facilities: timedBakery,
  orders: [{ items: [{ productId: id("Bread"), qty: 1 }] }],
  levels: { bakery: 2 },
});
const timedBread = timed.facilities.find((bucket) => bucket.facility.id === "bakery").jobs[0].secondsEach;
if (Math.abs(timedBread - 285) > 0.01) {
  failed += 1;
  console.error("FAIL academy time changes the factory", timedBread);
}
const resources = new URL("../main/resources/", import.meta.url);
for (const product of catalog.products) {
  if (!product.image || !existsSync(new URL(product.image, resources))) {
    failed += 1;
    console.error("FAIL missing picture", product.name, product.image);
  }
}
const migrated = nextCatalogState(catalog, [
  { id: "lemonade", name: "Lemonade", custom: true, order: 1 },
], [
  { id: "bakery", level: 12, upgrades: [{ level: 2, attribute: "time" }], animalCount: 0 },
  { id: "lemonade_stand", name: "Lemon Stand", type: "factory", level: 4, upgrades: [{ level: 2, attribute: "xp" }] },
]);
const keptBakery = migrated.facilities.find((facility) => facility.id === "bakery");
if (keptBakery.level !== 12 || keptBakery.upgrades.length !== 1 || !migrated.products.some((product) => product.id === "lemonade")) {
  failed += 1;
  console.error("FAIL catalog migration dropped the town", keptBakery, migrated.products.at(-1));
}
for (const store of ["inventory", "orders", "settings", "profile", "plan"]) {
  if (!migrated.preservedStores.includes(store)) {
    failed += 1;
    console.error("FAIL migration would rewrite", store);
  }
}

if (failed) {
  console.error(`${failed} acceptance checks failed`);
  process.exit(1);
}
console.log("acceptance checks passed");
console.log("sample primary net", Object.fromEntries(["Milk", "Wheat", "Cocoa", "Strawberry", "Mint", "Tomato", "Pine", "Sugarcane"].map((name) => [name, qty(sample, name)])));
