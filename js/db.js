const DB_NAME = "township-calc";
const DB_VERSION = 1;
const STORES = ["meta", "profile", "settings", "products", "facilities", "inventory", "orders"];

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function withStore(db, name, mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const result = fn(tx.objectStore(name));
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getAll(db, store) {
  return withStore(db, store, "readonly", (objectStore) => requestToPromise(objectStore.getAll()));
}

async function put(db, store, value) {
  return withStore(db, store, "readwrite", (objectStore) => objectStore.put(value));
}

async function clearAndPut(db, store, records) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const objectStore = tx.objectStore(store);
    objectStore.clear();
    for (const record of records) objectStore.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadCatalog() {
  const response = await fetch("data/catalog.json");
  if (!response.ok) throw new Error("The product catalog could not be loaded.");
  return response.json();
}

function emptyOrders() {
  return { orders: [], plane: [], planeLimitSec: 0, progress: {} };
}

function defaultSettings() {
  return {
    id: "app",
    theme: localStorage.getItem("township-theme") || "light",
    timeStyle: "short",
    deductInventory: true,
    includeIslandTravel: false,
    barnCapacity: 485,
  };
}

async function readState(db) {
  const [profiles, settingsRows, products, facilities, stockRows, orderRows] = await Promise.all([
    getAll(db, "profile"),
    getAll(db, "settings"),
    getAll(db, "products"),
    getAll(db, "facilities"),
    getAll(db, "inventory"),
    getAll(db, "orders"),
  ]);
  const orders = emptyOrders();
  for (const row of orderRows) {
    if (row.id === "progress") {
      orders.progress = row.made || {};
      continue;
    }
    if (row.id === "plane") orders.planeLimitSec = row.limitSec || 0;
    if (row.id === "helicopter" || row.id === "train" || row.id === "orders") {
      orders.orders = orders.orders.concat(row.items || []);
    } else if (row.items) orders[row.id] = row.items;
  }
  const inventory = {};
  for (const row of stockRows) inventory[row.id] = row.qty || 0;
  const planRow = await withStore(db, "meta", "readonly", (store) => requestToPromise(store.get("plan")));
  return {
    profile: profiles[0] || null,
    settings: { ...defaultSettings(), ...(settingsRows[0] || {}) },
    products,
    facilities,
    inventory,
    orders,
    plan: planRow?.plan || null,
  };
}

function freshFacilities(catalog, previous = [], keepProgress = false) {
  const previousById = new Map(previous.map((facility) => [facility.id, facility]));
  return catalog.facilities.map((facility) => {
    const saved = previousById.get(facility.id);
    return {
      ...facility,
      level: keepProgress ? (saved?.level || 1) : 1,
      upgrades: keepProgress ? (saved?.upgrades || []) : [],
      timeReductionPct: 0,
      manualTimeCut: false,
      animalCount: saved?.animalCount || facility.animalCount || 0,
      fieldCount: saved?.fieldCount || facility.fieldCount || (facility.id === "field" ? 15 : 0),
    };
  });
}

async function seed(db, catalog) {
  await clearAndPut(db, "products", catalog.products);
  await clearAndPut(db, "facilities", freshFacilities(catalog));
  await clearAndPut(db, "inventory", []);
  await clearAndPut(db, "orders", [
    { id: "orders", items: [] },
    { id: "plane", items: [], limitSec: 0 },
  ]);
  await put(db, "meta", { id: "catalog", version: catalog.version });
  const settings = await getAll(db, "settings");
  if (!settings.length) await put(db, "settings", defaultSettings());
}

export function nextCatalogState(catalog, existingProducts = [], existingFacilities = []) {
  const known = new Set(catalog.products.map((product) => product.id));
  let nextOrder = catalog.products.reduce((max, product) => Math.max(max, product.order || 0), 0);
  const custom = existingProducts.filter((product) => product.custom && !known.has(product.id)).map((product) => {
    nextOrder += 1;
    return { ...product, order: nextOrder };
  });
  const knownFacilities = new Set(catalog.facilities.map((facility) => facility.id));
  let nextFacility = catalog.facilities.reduce((max, facility) => Math.max(max, facility.order || 0), 0);
  const customFacilities = existingFacilities.filter((facility) => !knownFacilities.has(facility.id)).map((facility) => {
    nextFacility += 1;
    return { ...facility, order: nextFacility, level: facility.level || 1, upgrades: facility.upgrades || [] };
  });
  return {
    products: catalog.products.concat(custom),
    facilities: freshFacilities(catalog, existingFacilities, true).concat(customFacilities),
    preservedStores: ["inventory", "orders", "settings", "profile", "plan"],
  };
}

async function refreshCatalog(db, catalog) {
  const [existingProducts, existingFacilities] = await Promise.all([
    getAll(db, "products"),
    getAll(db, "facilities"),
  ]);
  const next = nextCatalogState(catalog, existingProducts, existingFacilities);
  await clearAndPut(db, "products", next.products);
  await clearAndPut(db, "facilities", next.facilities);
  await put(db, "meta", { id: "catalog", version: catalog.version });
}

export async function ensureSeed() {
  const db = await openDb();
  const catalog = await loadCatalog();
  const meta = await withStore(db, "meta", "readonly", (store) => requestToPromise(store.get("catalog")));
  const products = await getAll(db, "products");
  if (!products.length) await seed(db, catalog);
  else if (meta?.version !== catalog.version) await refreshCatalog(db, catalog);
  return readState(db);
}

export async function resetTown() {
  const db = await openDb();
  const catalog = await loadCatalog();
  await seed(db, catalog);
  return readState(db);
}

export async function saveProfile(profile) {
  const db = await openDb();
  await put(db, "profile", profile);
}

export async function saveSettings(settings) {
  const db = await openDb();
  await put(db, "settings", { ...settings, id: "app" });
  localStorage.setItem("township-theme", settings.theme || "light");
}

export async function saveProducts(products) {
  const db = await openDb();
  await clearAndPut(db, "products", products);
}

export async function saveFacilities(facilities) {
  const db = await openDb();
  await clearAndPut(db, "facilities", facilities);
}

export async function saveInventory(inventory) {
  const db = await openDb();
  const records = Object.entries(inventory)
    .filter(([, qty]) => qty > 0)
    .map(([id, qty]) => ({ id, qty }));
  await clearAndPut(db, "inventory", records);
}

export async function saveOrders(orders) {
  const db = await openDb();
  await clearAndPut(db, "orders", [
    { id: "orders", items: orders.orders || [] },
    { id: "plane", items: orders.plane || [], limitSec: orders.planeLimitSec || 0 },
    { id: "progress", made: orders.progress || {} },
  ]);
}

export async function savePlan(plan) {
  const db = await openDb();
  await put(db, "meta", { id: "plan", plan });
}

export async function hashPassword(password, saltB64) {
  const salt = saltB64 ? bytesFromB64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 120000, hash: "SHA-256" },
    key,
    256,
  );
  return { hash: bytesToB64(new Uint8Array(bits)), salt: bytesToB64(salt) };
}

export async function verifyPassword(password, profile) {
  if (!profile?.passwordHash) return true;
  const next = await hashPassword(password, profile.passwordSalt);
  return next.hash === profile.passwordHash;
}

function bytesToB64(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function bytesFromB64(value) {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}
