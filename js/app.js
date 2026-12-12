import {
  academyEffects,
  calculate,
  categoryFromIngredients,
  choicesForLevel,
  findProduct,
  nextOffer,
  placeTracks,
  formatDuration,
  recomputeCategories,
  validateRecipe,
} from "./engine.js";
import {
  ensureSeed,
  hashPassword,
  resetTown,
  saveFacilities,
  saveInventory,
  saveOrders,
  savePlan,
  saveProducts,
  saveProfile,
  saveSettings,
  verifyPassword,
} from "./db.js";

const app = document.getElementById("app");
const ORDER_TYPES = [
  { id: "orders", label: "Orders" },
  { id: "plane", label: "Plane" },
];
const UPGRADE_LABELS = {
  time: "−5% time",
  coins: "+5% coins",
  xp: "+5% XP",
  shelf: "+1 shelf",
  chance: "+1% rarer goods",
  chance2: "+1% 2nd fruit",
  chance3: "+1% 3rd fruit",
  none: "No bonus this level",
};
const CATEGORIES = ["primary", "secondary", "tertiary", "quaternary"];

const state = {
  data: null,
  view: "home",
  saveProgress: null,
  orderType: "orders",
  pendingUpgrade: null,
  facilityId: "",
  search: "",
  category: "all",
  barnScope: "all",
  productFacility: "all",
  result: null,
  form: null,
  toast: "",
  error: "",
  welcomePane: "in",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]));
}

function bySheet(a, b) {
  return (a.order ?? 0) - (b.order ?? 0);
}

function nextOrder(records) {
  return records.reduce((max, item) => Math.max(max, item.order || 0), 0) + 1;
}

function productById(id) {
  return state.data.products.find((product) => product.id === id);
}

function facilityById(id) {
  return state.data.facilities.find((facility) => facility.id === id);
}

function thumb(product, className = "") {
  const src = product?.imageData || product?.image;
  if (!src) return `<span class="ph ${className}">${escapeHtml((product?.name || "?").slice(0, 1))}</span>`;
  return `<img src="${escapeHtml(src)}" alt="">`;
}

function toast(message) {
  state.toast = message;
  render();
  setTimeout(() => {
    if (state.toast === message) {
      state.toast = "";
      const node = document.querySelector(".toast");
      if (node) node.remove();
    }
  }, 2400);
}

function applyTheme() {
  document.documentElement.classList.toggle("dark", state.data.settings.theme === "dark");
}

function orderCount(type = null) {
  const types = type ? [type] : ORDER_TYPES.map((item) => item.id);
  return types.reduce((sum, key) => sum + (state.data.orders[key] || []).reduce((inner, item) => inner + item.qty, 0), 0);
}

function qtyOf(type, productId) {
  return state.data.orders[type]?.find((item) => item.productId === productId)?.qty || 0;
}

function paintProductQty(productId) {
  const qty = qtyOf(state.orderType, productId);
  const plus = document.querySelector(`button[data-action="qty"][data-delta="1"][data-id="${productId}"]`);
  const card = plus?.closest(".product");
  if (!card) return false;
  card.querySelector(".minus")?.classList.toggle("idle", !qty);
  const badge = plus.querySelector(".qty-badge");
  if (badge) {
    badge.textContent = qty || 0;
    badge.classList.toggle("idle", !qty);
  }
  return true;
}

function paintOrderCount() {
  const calc = document.querySelector("[data-action=\"calculate\"]");
  if (calc) calc.textContent = `Calculate ${orderCount()}`;
  document.querySelectorAll("[data-action=\"order-type\"]").forEach((button) => {
    const type = button.dataset.type;
    const label = ORDER_TYPES.find((item) => item.id === type)?.label || type;
    const count = orderCount(type);
    button.textContent = `${label}${count ? ` ${count}` : ""}`;
  });
}

function madeOf(productId) {
  return state.data.orders.progress?.[productId] || 0;
}

function barnUsed() {
  return Object.values(state.data.inventory || {}).reduce((sum, qty) => sum + (Number(qty) || 0), 0);
}

function barnCapacity() {
  return Math.max(1, Number(state.data.settings.barnCapacity) || 485);
}

function planeSentence(result) {
  if (!result?.planeLimitSec) return "";
  const spare = result.planeLimitSec - result.totalSeconds;
  const style = state.data.settings.timeStyle;
  if (spare >= 0) return `The food is ready ${formatDuration(spare, style)} before the plane leaves.`;
  return `The plane leaves ${formatDuration(-spare, style)} before the food is ready.`;
}

function phoneAlert(title, body) {
  const bridge = window.Town;
  if (bridge?.notifyNow) bridge.notifyNow(title, body);
}

function phoneSchedule(id, title, body, delayMs) {
  const bridge = window.Town;
  if (bridge?.scheduleDone && delayMs > 0) bridge.scheduleDone(String(id), title, body, Math.round(delayMs));
}

function alertFactories(result) {
  const running = (result?.facilities || []).filter((bucket) => bucket.duration > 0 && bucket.jobs?.some((job) => job.net > 0));
  if (!running.length) return;
  const style = state.data.settings.timeStyle;
  const body = running.map((bucket) => `${bucket.facility.name} ${formatDuration(bucket.duration, style)}`).join(", ");
  phoneAlert("Factories still running", body);
  running.forEach((bucket, index) => {
    phoneSchedule(index + 1, `${bucket.facility.name} is done`, "That factory finished the goods in this order.", bucket.duration * 1000);
  });
}

function tierReady(tier) {
  const index = CATEGORIES.indexOf(tier);
  if (index <= 0) return true;
  const lines = state.plan?.lines || [];
  return CATEGORIES.slice(0, index).every((earlier) => lines.filter((line) => line.category === earlier).every((line) => madeOf(line.productId) >= line.net));
}

async function boot() {
  state.data = await ensureSeed();
  state.plan = state.data.plan;
  applyTheme();
  const profile = state.data.profile;
  if (!profile) state.view = "welcome";
  else if (sessionStorage.getItem("township-away") === "yes") state.view = "lock";
  else state.view = "home";
  if (!state.facilityId) {
    const first = state.data.facilities.find((facility) => facility.type === "factory");
    state.facilityId = first?.id || state.data.facilities[0]?.id || "";
  }
  render();
  saveOntoThisPhone();
}

function saveOntoThisPhone() {
  if (location.hostname === "appassets.androidplatform.net") return;
  if (!("serviceWorker" in navigator)) {
    state.saveProgress = { done: 0, total: 0, failed: true };
    paintSaveStatus();
    return;
  }
  navigator.storage?.persist?.().catch(() => {});
  navigator.serviceWorker.addEventListener("message", (event) => {
    if (event.data?.type !== "cache") return;
    state.saveProgress = event.data;
    paintSaveStatus();
  });
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).catch(() => {
    state.saveProgress = { done: 0, total: 0, failed: true };
    paintSaveStatus();
  });
}

function paintSaveStatus() {
  const node = document.getElementById("save-status");
  if (!node || !state.saveProgress) return;
  const progress = state.saveProgress;
  if (progress.failed) {
    node.className = "note warn";
    node.textContent = "This page is open, but the offline copy needs the secure address. On the phone’s Wi-Fi, open https://192.168.1.3:4174 and accept the certificate warning. Keep that page open until it says the phone has the full copy.";
    return;
  }
  if (progress.done >= progress.total && progress.total > 0) {
    node.className = "note";
    node.textContent = "This browser copy is saved on the device. The installable app is Township Calc.";
    return;
  }
  node.className = "note";
  node.textContent = `Saving onto this phone (${progress.done} of ${progress.total}). Keep this page open. The computer still has to stay on until this finishes.`;
}

function shell(content, showNav = true) {
  const installed = location.hostname === "appassets.androidplatform.net";
  const saved = installed
    ? ""
    : (state.saveProgress
      ? `<p id="save-status" class="note"></p>`
      : `<p id="save-status" class="note">Preparing a full copy on this phone. Keep this page open.</p>`);
  return `${saved}${content}${showNav ? tabbar() : ""}${state.toast ? `<div class="toast">${escapeHtml(state.toast)}</div>` : ""}`;
}

function tabbar() {
  const tabs = [
    ["home", "Home", iconHome()],
    ["orders", "Orders", iconOrders()],
    ["barn", "Barn", iconBarn()],
    ["facilities", "Town", iconTown()],
    ["settings", "Settings", iconGear()],
  ];
  return `<nav class="tabbar">${tabs.map(([id, label, icon]) => `
    <button type="button" data-action="nav" data-view="${id}" class="${state.view === id ? "on" : ""}">${icon}${label}</button>
  `).join("")}</nav>`;
}

function captureRails() {
  return [...document.querySelectorAll(".place")].map((place, index) => ({
    key: place.querySelector("h2, h3")?.textContent || String(index),
    left: place.querySelector(".rail")?.scrollLeft || 0,
  }));
}

function restoreRails(saved) {
  if (!saved?.length) return;
  [...document.querySelectorAll(".place")].forEach((place, index) => {
    const key = place.querySelector("h2, h3")?.textContent || String(index);
    const match = saved.find((item) => item.key === key);
    const rail = place.querySelector(".rail");
    if (rail && match) rail.scrollLeft = match.left;
  });
}

function render() {
  const active = document.activeElement;
  const focusId = active?.id || "";
  const caret = active && "selectionStart" in active ? active.selectionStart : null;
  const rails = captureRails();
  const top = window.scrollY;
  const views = {
    welcome: renderWelcome,
    lock: renderLock,
    home: renderHome,
    orders: renderOrders,
    results: renderResults,
    make: renderMake,
    barn: renderBarn,
    facilities: renderFacilities,
    products: renderProducts,
    form: renderForm,
    settings: renderSettings,
  };
  const page = (views[state.view] || renderHome)();
  const bare = state.view === "welcome" || state.view === "lock" || state.view === "orders";
  app.innerHTML = shell(page, !bare);
  paintSaveStatus();
  restoreRails(rails);
  window.scrollTo(0, top);
  if (focusId) {
    const next = document.getElementById(focusId);
    if (next) {
      next.focus({ preventScroll: true });
      if (caret != null && next.setSelectionRange) next.setSelectionRange(caret, caret);
    }
  }
}

function renderWelcome() {
  const pane = state.welcomePane === "register";
  const preview = state.pendingProfileImage || state.data.profile?.imageData || "images/layouts/Township_App_Logo.png";
  return `<main class="screen auth">
    <img class="auth-logo" src="images/layouts/Township_App_Logo.png" alt="Township Calc">
    <p class="eyebrow">Township Calc</p>
    <h1>${pane ? "Create your town" : "Sign in"}</h1>
    <p class="sub">${pane ? "Your name and picture stay on this phone. There is no password." : "Open your town on this phone. There is no password. The order keeps running if you log out."}</p>
    ${pane ? `<form id="register" class="card form">
      <img class="avatar auth-avatar" src="${escapeHtml(preview)}" alt="">
      <label>Name <input name="name" required maxlength="40" autocomplete="name" placeholder="Your name"></label>
      <label>Your picture <input name="profileImage" type="file" accept="image/*"></label>
      <label>Town level <input name="level" type="number" min="1" value="1" inputmode="numeric"></label>
      <label>Contact number <input name="contact" inputmode="tel" maxlength="20" autocomplete="tel"></label>
      <p class="error" id="form-error">${escapeHtml(state.error)}</p>
      <button class="btn green wide" type="submit">Enter town</button>
      <button class="btn ghost wide" type="button" data-action="welcome-in">Back to sign in</button>
    </form>` : `<div class="card stack">
      <button class="btn green wide" type="button" data-action="guest">Sign in as guest</button>
      <button class="btn wide" type="button" data-action="show-register">Create a profile</button>
      <label class="btn ghost wide" style="text-align:center">Restore a backup <input id="import-file-welcome" type="file" accept="application/json,.json" hidden></label>
    </div>`}
  </main>`;
}

function renderLock() {
  const profile = state.data.profile;
  const picture = profile.imageData || "images/layouts/Township_App_Logo.png";
  return `<main class="screen auth">
    <img class="avatar auth-avatar" src="${escapeHtml(picture)}" alt="">
    <p class="eyebrow">Welcome back</p>
    <h1>${escapeHtml(profile.name || "Player")}</h1>
    <p class="sub">Your order is still counting on this phone. Sign in to keep playing. There is no password.</p>
    <div class="card stack">
      <button class="btn green wide" type="button" data-action="resume">Sign in</button>
    </div>
  </main>`;
}

function renderHome() {
  const profile = state.data.profile;
  const open = orderCount();
  const activePlan = state.result || state.plan;
  const time = activePlan?.totalSeconds ? formatDuration(activePlan.totalSeconds, state.data.settings.timeStyle) : "No plan yet";
  return `<main class="screen">
    <header class="hero">
      ${profile.imageData ? `<img class="avatar" src="${escapeHtml(profile.imageData)}" alt="">` : ""}
      <p class="eyebrow">Town level ${escapeHtml(profile.gameLevel || 1)}</p>
      <h1>${escapeHtml(profile.name || "Guest")}</h1>
      <p class="sub">${profile.clan ? escapeHtml(profile.clan) + " · " : ""}${open ? `${open} items are waiting in your orders.` : "Pick products from each place, then calculate the full list."}</p>
      <p class="stat">${escapeHtml(time)}</p>
    </header>
    ${state.askUnlock ? `<section class="panel" style="margin-bottom:12px">
      <h2>Town level ${state.data.profile.gameLevel}</h2>
      <p class="sub">What unlocked? New products and places are added at the bottom of the list.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn green" type="button" data-action="add-unlocked-product">Add product</button>
        <button class="btn" type="button" data-action="add-unlocked-place">Add place</button>
        <button class="btn ghost" type="button" data-action="dismiss-unlock">Not now</button>
      </div>
    </section>` : ""}
    <section class="cards home">
      <button class="card action" type="button" data-action="level-up"><h2>Level up</h2><p>Town level goes up by 1. Then add whatever just unlocked.</p></button>
      <button class="card action" type="button" data-action="nav" data-view="orders"><h2>New order</h2><p>Helicopter and train orders share one list. Plane orders ask for a time limit.</p></button>
      <button class="card action" type="button" data-action="nav" data-view="make"><h2>Make the order</h2><p>Tick goods as you collect them, from crops through the last factory.</p></button>
      <button class="card action" type="button" data-action="logout"><h2>Log out</h2><p>The order keeps running and the phone still alerts you.</p></button>
      <button class="card action" type="button" data-action="nav" data-view="barn"><h2>Barn</h2><p>Enter what you already have so those items drop out of the plan.</p></button>
      <button class="card action" type="button" data-action="nav" data-view="facilities"><h2>Academy</h2><p>Factories, the Feed Mill, trains, and islands. Choose one bonus, then upgrade.</p></button>
    </section>
    <section class="panel" style="margin-top:12px">
      <h2>Catalog</h2>
      <p class="sub">${state.data.products.length} products across four tiers, stored on this device.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" type="button" data-action="nav" data-view="products">Browse products</button>
        <button class="btn green" type="button" data-action="new-product">Add product</button>
      </div>
    </section>
  </main>`;
}

function renderOrders() {
  const query = state.search.trim().toLowerCase();
  const places = state.data.facilities.filter((facility) => facility.type !== "train").slice().sort(bySheet);
  const limit = state.data.orders.planeLimitSec || 0;
  const limitHours = Math.floor(limit / 3600);
  const limitMinutes = Math.floor((limit % 3600) / 60);
  const sections = places.map((facility) => {
    const products = state.data.products
      .filter((product) => product.facilityId === facility.id)
      .filter((product) => !query || product.name.toLowerCase().includes(query) || facility.name.toLowerCase().includes(query))
      .sort(bySheet);
    if (!products.length) return "";
    return `<section class="place">
      <h2>${escapeHtml(facility.name)}</h2>
      <div class="rail">
        ${products.map((product) => {
          const qty = qtyOf(state.orderType, product.id);
          return `<div class="product">
            <button class="minus ${qty ? "" : "idle"}" type="button" data-action="qty" data-delta="-1" data-id="${product.id}" aria-label="Remove one ${escapeHtml(product.name)}">−</button>
            <button type="button" data-action="qty" data-delta="1" data-id="${product.id}">
              <span class="qty-badge ${qty ? "" : "idle"}">${qty || 0}</span>
              ${thumb(product)}
              <span>${escapeHtml(product.name)}</span>
            </button>
          </div>`;
        }).join("")}
      </div>
    </section>`;
  }).join("");
  return `<main class="screen picking">
    <header class="topbar">
      <div>
        <p class="eyebrow">Tap to add, minus to remove</p>
        <h1>Orders</h1>
      </div>
      <button class="btn ghost" type="button" data-action="nav" data-view="home">Close</button>
    </header>
    <div class="segments">
      ${ORDER_TYPES.map((type) => `<button type="button" data-action="order-type" data-type="${type.id}" class="${state.orderType === type.id ? "on" : ""}">${type.label} ${orderCount(type.id) || ""}</button>`).join("")}
    </div>
    ${state.orderType === "plane" ? `<div class="panel form" style="margin-bottom:12px">
      <p class="sub">Plane orders need a time limit. Helicopter and train orders do not.</p>
      <div class="inline">
        <label>Hours <input id="plane-hours" data-action="plane-limit" data-part="hours" type="number" min="0" value="${limitHours}"></label>
        <label>Minutes <input id="plane-minutes" data-action="plane-limit" data-part="minutes" type="number" min="0" max="59" value="${limitMinutes}"></label>
      </div>
    </div>` : `<p class="note">Helicopter and train orders are one list. They have no time limit.</p>`}
    <label style="margin:10px 0"><input id="search" data-action="search" value="${escapeHtml(state.search)}" placeholder="Search a product or place"></label>
    ${sections || `<p class="note">No products match.</p>`}
    <div class="panel dock">
      <div class="btn-row">
        <button class="btn ghost" type="button" data-action="clear-order">Clear</button>
        <button class="btn green" type="button" data-action="calculate">Calculate ${orderCount()}</button>
      </div>
    </div>
  </main>`;
}

function recipeLines(product, batches) {
  return (product?.ingredients || []).map((ingredient) => {
    const item = productById(ingredient.productId);
    const nested = (item?.ingredients || []).map((part) => {
      const child = productById(part.productId);
      return `${part.qty * ingredient.qty * batches} ${child?.name || part.productId}`;
    });
    return {
      text: `${ingredient.qty * batches} ${item?.name || ingredient.productId}`,
      nested,
    };
  });
}

function renderMake() {
  const plan = state.plan || state.data.plan;
  if (!plan?.lines?.length) {
    return `<main class="screen"><header class="topbar"><div><h1>Make the order</h1></div></header><p class="note">Calculate an order first. The list of what to prepare shows up here, and it keeps going if you log out.</p></main>`;
  }
  const style = state.data.settings.timeStyle;
  const sections = CATEGORIES.map((tier) => {
    const lines = plan.lines.filter((line) => line.category === tier && line.net > 0);
    if (!lines.length) return "";
    const open = tierReady(tier);
    const places = [];
    for (const line of lines) {
      let place = places.find((item) => item.id === line.facilityId);
      if (!place) {
        place = { id: line.facilityId, name: line.facilityName, lines: [] };
        places.push(place);
      }
      place.lines.push(line);
    }
    return `<section class="tier-block">
      <h2><span class="badge ${tier}">${tier}</span></h2>
      ${open ? "" : `<p class="note">Finish the earlier goods before these.</p>`}
      ${places.map((place) => `<section class="place">
        <h3>${escapeHtml(place.name)}</h3>
        <div class="rail">
          ${place.lines.map((line) => {
            const product = productById(line.productId);
            const made = Math.min(line.net, madeOf(line.productId));
            const done = made >= line.net;
            return `<div class="product ${done ? "done" : ""}">
              <button class="minus ${made && open ? "" : "idle"}" type="button" data-action="make" data-delta="-1" data-id="${line.productId}" aria-label="Undo one ${escapeHtml(line.name)}">−</button>
              <button type="button" data-action="make" data-delta="1" data-id="${line.productId}" ${!open || done ? "disabled" : ""}>
                <span class="qty-badge">${made}/${line.net}</span>
                ${thumb(product)}
                <span>${escapeHtml(line.name)}</span>
              </button>
            </div>`;
          }).join("")}
        </div>
      </section>`).join("")}
    </section>`;
  }).join("");
  return `<main class="screen">
    <header class="topbar">
      <div>
        <p class="eyebrow">Tap once for each one you collect</p>
        <h1>${escapeHtml(formatDuration(plan.totalSeconds || 0, style))}</h1>
      </div>
      <button class="btn ghost" type="button" data-action="nav" data-view="orders">Orders</button>
    </header>
    ${planeSentence(plan) ? `<p class="note ${plan.totalSeconds > plan.planeLimitSec ? "warn" : ""}">${escapeHtml(planeSentence(plan))}</p>` : ""}
    <p class="note">Ingredients are added up first, then the barn is taken off once. Tick from primary goods through quaternary. Barn ${barnUsed()} / ${barnCapacity()}.</p>
    ${sections}
  </main>`;
}

function renderResults() {
  const result = state.result;
  if (!result) return renderOrders();
  const style = state.data.settings.timeStyle;
  const places = result.facilities.filter((bucket) => bucket.jobs.some((job) => job.net > 0));
  const over = result.planeLimitSec && result.totalSeconds > result.planeLimitSec;
  return `<main class="screen">
    <header class="topbar">
      <div>
        <p class="eyebrow">Still to produce</p>
        <h1>${escapeHtml(formatDuration(result.totalSeconds, style))}</h1>
      </div>
      <button class="btn ghost" type="button" data-action="nav" data-view="orders">Back</button>
    </header>
    <p class="note">Identical ingredients are added together first. Barn stock is taken off once, at the end. Only what is still missing is listed. ${result.fieldCount} field plots are used for crops.</p>
    ${planeSentence(result) ? `<p class="note ${result.totalSeconds > result.planeLimitSec ? "warn" : ""}">${escapeHtml(planeSentence(result))}</p>` : ""}
    ${places.map((bucket) => `
      <section class="panel" style="margin-top:12px">
        <h2>${escapeHtml(bucket.facility.name)}</h2>
        <p class="sub">${escapeHtml(formatDuration(bucket.duration, style))}${rewardText(bucket.effects, bucket.facility) ? ` · ${escapeHtml(rewardText(bucket.effects, bucket.facility))}` : ""}</p>
        <div class="list" style="margin-top:10px">
          ${bucket.jobs.filter((job) => job.net > 0).sort((a, b) => (productById(a.productId)?.order ?? 0) - (productById(b.productId)?.order ?? 0)).map((job) => {
            const product = productById(job.productId);
            const parts = recipeLines(product, job.batches || 0);
            return `<article class="row">
              ${thumb(product)}
              <div>
                <strong>${escapeHtml(job.name)}</strong>
                <small>Make ${job.net}${job.fromBarn ? ` · ${job.fromBarn} already in the barn` : ""}</small>
                ${parts.length ? `<small>Ingredients: ${escapeHtml(parts.map((part) => part.text).join(", "))}</small>` : ""}
                ${parts.some((part) => part.nested.length) ? `<small>Sub-ingredients: ${escapeHtml(parts.flatMap((part) => part.nested).join(", "))}</small>` : ""}
                ${job.note ? `<small>${escapeHtml(job.note)}</small>` : ""}
              </div>
              <strong>${job.net}</strong>
            </article>`;
          }).join("")}
        </div>
      </section>`).join("") || `<p class="note">The barn already covers this order.</p>`}
  </main>`;
}

function placeShelves(products) {
  const places = [];
  for (const product of products) {
    let place = places.find((item) => item.id === product.facilityId);
    if (!place) {
      const facility = state.data.facilities.find((item) => item.id === product.facilityId);
      place = { id: product.facilityId, name: product.facilityName || facility?.name || "Town", order: facility?.order ?? 9999, products: [] };
      places.push(place);
    }
    place.products.push(product);
  }
  places.sort((a, b) => a.order - b.order);
  for (const place of places) place.products.sort(bySheet);
  return places;
}

function renderBarn() {
  const query = state.search.trim().toLowerCase();
  const products = state.data.products.filter((product) => {
    if (state.barnScope !== "all" && product.category !== state.barnScope) return false;
    if (!query) return true;
    return product.name.toLowerCase().includes(query);
  });
  const used = barnUsed();
  const capacity = barnCapacity();
  const shelves = placeShelves(products).map((place) => `<section class="place">
    <h2>${escapeHtml(place.name)}</h2>
    <div class="rail barn-rail">
      ${place.products.map((product) => `<div class="product">
        ${thumb(product)}
        <span>${escapeHtml(product.name)}</span>
        <input type="number" min="0" step="1" value="${state.data.inventory[product.id] || 0}" data-action="stock" data-id="${product.id}" aria-label="${escapeHtml(product.name)} in barn">
      </div>`).join("")}
    </div>
  </section>`).join("");
  return `<main class="screen">
    <img class="banner" src="images/layouts/barn.png" alt="">
    <header class="topbar"><div><p class="eyebrow">Top shelf first, same order as the barn</p><h1 id="barn-title">Barn ${used} / ${capacity}</h1></div></header>
    <p id="barn-warn" class="note warn ${used > capacity ? "" : "hidden"}">The barn holds ${capacity}. The quantities entered are over that.</p>
    <div class="chips">
      <button type="button" class="chip ${state.barnScope === "all" ? "on" : ""}" data-action="barn-scope" data-scope="all">All</button>
      ${CATEGORIES.map((tier) => `<button type="button" class="chip ${state.barnScope === tier ? "on" : ""}" data-action="barn-scope" data-scope="${tier}">${tier}</button>`).join("")}
    </div>
    <label style="margin:10px 0"><input id="search" data-action="search" value="${escapeHtml(state.search)}" placeholder="Search the barn"></label>
    ${shelves || `<p class="note">No products match.</p>`}
  </main>`;
}

function renderFacilities() {
  const places = state.data.facilities.filter((facility) => facility.type === "factory" || facility.type === "train" || facility.type === "island").slice().sort(bySheet);
  return `<main class="screen">
    <img class="banner" src="images/layouts/academy_of_industry_view.png" alt="">
    <header class="topbar"><div><p class="eyebrow">Academy of Industry</p><h1>Your town</h1></div></header>
    <p class="note">Choose one bonus, then press Upgrade. A dim bonus tells you the level that opens it. Factories reach −50% time, 8 shelves, +100% coins, and +100% XP. The Feed Mill reaches −50% time at level 13. Trains and islands reach −50% time at level 21 and finish at level 31.</p>
    <div class="list" style="margin-top:12px">${places.map(renderFacility).join("")}</div>
  </main>`;
}

function rewardText(effects, facility) {
  if (!effects) return "";
  const parts = [];
  if (effects.timeSteps) parts.push(`−${effects.timeSteps * 5}% time`);
  if (effects.coinSteps) parts.push(`+${effects.coinSteps * 5}% coins`);
  if (effects.xpSteps) parts.push(`+${effects.xpSteps * 5}% XP`);
  if (facility?.type === "factory") parts.push(`${effects.shelves} shelves`);
  if (effects.chance2Steps) parts.push(`+${effects.chance2Steps}% 2nd fruit`);
  if (effects.chance3Steps) parts.push(`+${effects.chance3Steps}% 3rd fruit`);
  return parts.join(" · ");
}

const UPGRADE_COPY = {
  time: "Goods here will take 5% less time to produce.",
  coins: "Goods here will earn 5% more coins when you fill orders.",
  xp: "Goods here will earn 5% more experience when you fill orders.",
  shelf: "This place gains 1 shelf.",
  chance2: "The 2nd fruit is 1% more likely.",
  chance3: "The 3rd fruit is 1% more likely.",
};

function renderUpgradePicker(facility) {
  const pending = state.pendingUpgrade;
  if (!pending || pending.facilityId !== facility.id) return "";
  const effects = academyEffects(facility, facility.level || 1);
  const tiles = placeTracks(facility).map((attribute) => {
    const open = pending.choices.includes(attribute);
    const selected = pending.selected === attribute;
    const later = nextOffer(facility, attribute, pending.level + 1);
    const note = open ? "" : (later ? `Unlock by upgrading to level ${later}` : "Already at the maximum");
    const shown = attribute === "coins" ? `+${effects.coinSteps * 5}%` : attribute === "xp" ? `+${effects.xpSteps * 5}%` : attribute === "time" ? `−${effects.timeSteps * 5}%` : attribute === "shelf" ? `${effects.shelves}` : attribute === "chance2" ? `+${effects.chance2Steps}%` : `+${effects.chance3Steps}%`;
    return `<button type="button" class="ability ${selected ? "on" : ""} ${open ? "" : "locked"}" data-action="${open ? "select-upgrade" : "upgrade-locked"}" data-attribute="${attribute}" data-note="${escapeHtml(note)}"><strong>${shown}</strong><small>${escapeHtml(UPGRADE_LABELS[attribute] || attribute)}</small>${note ? `<small>${escapeHtml(note)}</small>` : ""}</button>`;
  }).join("");
  return `<div class="upgrade-picks">
    <div class="ability-row">${tiles}</div>
    ${pending.selected ? `<p class="sub">${escapeHtml(UPGRADE_COPY[pending.selected] || "")}</p>` : `<p class="sub">Choose 1. The others stay locked until their level.</p>`}
    <button class="btn green" type="button" data-action="confirm-upgrade" ${pending.selected ? "" : "disabled"}>Upgrade</button>
  </div>`;
}

function renderFacility(facility) {
  const effects = academyEffects(facility, facility.level || 1);
  let extra = "";
  if (facility.type === "field") {
    extra = `<label>Field plots <input type="number" min="1" value="${facility.fieldCount || 1}" data-action="fields" data-id="${facility.id}"></label>`;
  } else if (facility.type === "farm") {
    extra = `<label>Animals <input type="number" min="0" value="${facility.animalCount || 0}" data-action="animals" data-id="${facility.id}"></label>`;
  } else if (facility.maxUpgrade) {
    const summary = rewardText(effects, facility);
    extra = `<div class="stepper">
      <button type="button" data-action="level" data-id="${facility.id}" data-delta="-1" aria-label="Lower ${escapeHtml(facility.name)} level">−</button>
      <span class="star" aria-label="Level ${effects.level}">${effects.level}</span>
      <button class="btn green" type="button" data-action="open-upgrade" data-id="${facility.id}">Upgrade</button>
    </div>
    <small>Level ${effects.level} of ${facility.maxUpgrade}${summary ? ` · ${summary}` : ""}</small>
    ${renderUpgradePicker(facility)}`;
  }
  return `<article class="card"><h3>${escapeHtml(facility.name)}</h3><p class="sub">${escapeHtml(facility.type)}</p>${extra}</article>`;
}

function renderProducts() {
  const query = state.search.trim().toLowerCase();
  const facility = state.productFacility;
  const products = state.data.products.filter((product) => {
    if (state.category !== "all" && product.category !== state.category) return false;
    if (facility !== "all" && product.facilityId !== facility) return false;
    if (!query) return true;
    return product.name.toLowerCase().includes(query);
  }).sort(bySheet);
  return `<main class="screen">
    <header class="topbar">
      <div><p class="eyebrow">${products.length} shown</p><h1>Products</h1></div>
      <button class="btn green" type="button" data-action="new-product">Add</button>
    </header>
    <div class="chips">
      <button type="button" class="chip ${state.category === "all" ? "on" : ""}" data-action="category" data-category="all">All</button>
      ${CATEGORIES.map((tier) => `<button type="button" class="chip ${state.category === tier ? "on" : ""}" data-action="category" data-category="${tier}">${tier}</button>`).join("")}
    </div>
    <div class="chips" style="margin-top:8px">
      <button type="button" class="chip ${state.productFacility === "all" ? "on" : ""}" data-action="facility-filter" data-id="all">Every place</button>
      ${state.data.facilities.filter((item) => item.type !== "train").slice().sort(bySheet).map((item) => `<button type="button" class="chip ${state.productFacility === item.id ? "on" : ""}" data-action="facility-filter" data-id="${item.id}">${escapeHtml(item.name)}</button>`).join("")}
    </div>
    <label style="margin:10px 0"><input id="search" data-action="search" value="${escapeHtml(state.search)}" placeholder="Search by name"></label>
    ${placeShelves(products).map((place) => `<section class="place">
      <h2>${escapeHtml(place.name)}</h2>
      <div class="rail">
        ${place.products.map((product) => `<button class="product" type="button" data-action="edit-product" data-id="${product.id}">
          ${thumb(product)}
          <span>${escapeHtml(product.name)}</span>
        </button>`).join("")}
      </div>
    </section>`).join("") || `<p class="note">No products match.</p>`}
  </main>`;
}

function renderForm() {
  const draft = state.form;
  const hours = Math.floor((draft.baseTimeSec || 0) / 3600);
  const minutes = Math.floor(((draft.baseTimeSec || 0) % 3600) / 60);
  const seconds = (draft.baseTimeSec || 0) % 60;
  const ingredientOptions = (selected) => state.data.products
    .filter((product) => product.id !== draft.id)
    .map((product) => `<option value="${product.id}" ${product.id === selected ? "selected" : ""}>${escapeHtml(product.name)}</option>`)
    .join("");
  return `<main class="screen">
    <header class="topbar">
      <div><p class="eyebrow">${draft.id ? "Edit recipe" : "New recipe"}</p><h1>${escapeHtml(draft.name || "Product")}</h1></div>
      <button class="btn ghost" type="button" data-action="nav" data-view="products">Close</button>
    </header>
    <form id="product-form" class="form panel">
      <div style="display:flex;gap:12px;align-items:center">${thumb(draft)}<label>Picture <input name="image" type="file" accept="image/*"></label></div>
      <label>Name <input name="name" required value="${escapeHtml(draft.name || "")}"></label>
      <label>Made at
        <select name="facilityId">${state.data.facilities.filter((item) => item.type !== "train").slice().sort(bySheet).map((item) => `<option value="${item.id}" ${item.id === draft.facilityId ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}<option value="__new__">Add a new place below</option></select>
      </label>
      <label>New factory name <input name="newFacility" placeholder="Only if you chose Add a new factory"></label>
      <div class="inline">
        <label>Hours <input name="hours" type="number" min="0" value="${hours}"></label>
        <label>Minutes <input name="minutes" type="number" min="0" max="59" value="${minutes}"></label>
        <label>Seconds <input name="seconds" type="number" min="0" max="59" value="${seconds}"></label>
      </div>
      <label>Units per batch <input name="yieldQty" type="number" min="1" value="${draft.yieldQty || 1}"></label>
      <div class="list" id="ingredient-list">
        ${(draft.ingredients || []).map((ingredient, index) => `<div class="inline">
          <label>Ingredient
            <select data-ingredient="${index}">${ingredientOptions(ingredient.productId)}</select>
          </label>
          <label>Qty <input data-iqty="${index}" type="number" min="1" value="${ingredient.qty}"></label>
          <button class="btn ghost" type="button" data-action="drop-ingredient" data-index="${index}">Remove</button>
        </div>`).join("")}
      </div>
      <button class="btn" type="button" data-action="add-ingredient">Add ingredient</button>
      <p class="error">${escapeHtml(state.error)}</p>
      <div class="btn-row">
        ${draft.id ? `<button class="btn danger" type="button" data-action="delete-product">Delete</button>` : ""}
        <button class="btn green" type="submit">Save product</button>
      </div>
    </form>
  </main>`;
}

function renderSettings() {
  const settings = state.data.settings;
  const profile = state.data.profile;
  return `<main class="screen">
    <img class="banner avatar" src="${profile.imageData || "images/layouts/Township_App_Logo.png"}" alt="">
    <header class="topbar"><div><p class="eyebrow">On this device</p><h1>Settings</h1></div></header>
    <form id="settings-form" class="form">
      <section class="panel form">
        <h2>Player</h2>
        <label>Name <input name="name" value="${escapeHtml(profile.name || "")}"></label>
        <label>Contact number <input name="contact" value="${escapeHtml(profile.contact || "")}"></label>
        <label>Town level <input name="gameLevel" type="number" min="1" value="${profile.gameLevel || 1}"></label>
        <label>Clan <input name="clan" value="${escapeHtml(profile.clan || "")}" placeholder="Clan name"></label>
        <label>Your picture <input name="profileImage" type="file" accept="image/*"></label>
        <label>Barn capacity <input name="barnCapacity" type="number" min="1" value="${settings.barnCapacity || 485}"></label>
      </section>
      <section class="panel form">
        <h2>Fields and animals</h2>
        ${state.data.facilities.filter((facility) => facility.type === "field").map((facility) => `<label>${escapeHtml(facility.name)} plots <input type="number" min="1" value="${facility.fieldCount || 1}" data-action="fields" data-id="${facility.id}"></label>`).join("")}
        ${state.data.facilities.filter((facility) => facility.type === "farm").map((facility) => `<label>${escapeHtml(facility.name)} <input type="number" min="0" value="${facility.animalCount || 0}" data-action="animals" data-id="${facility.id}"></label>`).join("")}
      </section>
      <section class="panel form">
        <h2>Display</h2>
        <label class="check"><input name="dark" type="checkbox" ${settings.theme === "dark" ? "checked" : ""}> Dark mode</label>
        <label>Time format
          <select name="timeStyle">
            <option value="short" ${settings.timeStyle === "short" ? "selected" : ""}>1h 25m 10s</option>
            <option value="clock" ${settings.timeStyle === "clock" ? "selected" : ""}>01:25:10</option>
            <option value="minutes" ${settings.timeStyle === "minutes" ? "selected" : ""}>Minutes</option>
          </select>
        </label>
        <label class="check"><input name="deductInventory" type="checkbox" ${settings.deductInventory ? "checked" : ""}> Subtract barn stock after the full list is combined</label>
        <label class="check"><input name="includeIslandTravel" type="checkbox" ${settings.includeIslandTravel ? "checked" : ""}> Include one island voyage in the timer</label>
      </section>
      <button class="btn green" type="submit">Save settings</button>
    </form>
    <section class="panel" style="margin-top:12px">
      <h2>Backup</h2>
      <p class="sub">Save a file before you uninstall. Installing an update of Township Calc keeps the town. Uninstalling deletes it. Import puts the file back, including Academy levels, barn counts, orders, and settings.</p>
      <div class="btn-row" style="margin-top:12px">
        <button class="btn" type="button" data-action="export">Export</button>
        <label class="btn" style="text-align:center">Import <input id="import-file" type="file" accept="application/json" hidden></label>
      </div>
      <button class="btn danger wide" style="margin-top:12px" type="button" data-action="reset">Reset products and town</button>
      <button class="btn wide" style="margin-top:12px" type="button" data-action="logout">Log out</button>
    </section>
  </main>`;
}

function captureForm() {
  const root = document.getElementById("product-form");
  if (!root || !state.form) return state.form;
  const data = new FormData(root);
  const ingredients = (state.form.ingredients || []).map((ingredient, index) => ({
    productId: root.querySelector(`[data-ingredient="${index}"]`)?.value || ingredient.productId,
    qty: Math.max(1, Math.round(Number(root.querySelector(`[data-iqty="${index}"]`)?.value) || ingredient.qty || 1)),
  }));
  return {
    ...state.form,
    name: data.get("name"),
    facilityId: data.get("facilityId"),
    newFacility: data.get("newFacility"),
    baseTimeSec: (Number(data.get("hours")) || 0) * 3600 + (Number(data.get("minutes")) || 0) * 60 + (Number(data.get("seconds")) || 0),
    yieldQty: Math.max(1, Math.round(Number(data.get("yieldQty")) || 1)),
    ingredients,
  };
}

async function saveProduct(event) {
  event.preventDefault();
  state.form = captureForm();
  state.error = "";
  try {
    let facilityId = state.form.facilityId;
    let facilityName = facilityById(facilityId)?.name || "";
    if (facilityId === "__new__") {
      const name = String(state.form.newFacility || "").trim();
      if (!name) throw new Error("Name the new factory.");
      facilityId = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      facilityName = name;
      if (!facilityById(facilityId)) {
        state.data.facilities.push({
          id: facilityId,
          name,
          type: "factory",
          maxUpgrade: 53,
          baseShelves: 6,
          level: 1,
          upgrades: [],
          order: nextOrder(state.data.facilities),
          timeReductionPct: 0,
          manualTimeCut: false,
          animalCount: 0,
          fieldCount: 0,
        });
        await saveFacilities(state.data.facilities);
      }
    }
    const draft = {
      id: state.form.id,
      name: state.form.name,
      baseTimeSec: Math.round(state.form.baseTimeSec),
      yieldQty: state.form.yieldQty,
      ingredients: state.form.ingredients,
      category: state.form.ingredients.length ? categoryFromIngredients(state.data.products.filter((product) => product.id !== state.form.id), state.form.ingredients) : "primary",
    };
    const valid = validateRecipe(state.data.products, draft);
    const previous = state.form.id ? productById(state.form.id) : null;
    const product = {
      ...(previous || {}),
      id: valid.id,
      name: valid.name,
      category: valid.category,
      facilityId,
      facilityName,
      baseTimeSec: draft.baseTimeSec,
      yieldQty: draft.yieldQty,
      ingredients: valid.ingredients,
      image: state.form.image || previous?.image || "",
      imageData: state.form.imageData || previous?.imageData || "",
      herdSize: 0,
      variable: false,
      chance: "",
      custom: previous ? previous.custom : true,
      order: previous?.order ?? nextOrder(state.data.products),
    };
    const products = state.data.products.filter((item) => item.id !== product.id);
    products.push(product);
    products.sort(bySheet);
    recomputeCategories(products);
    state.data.products = products;
    await saveProducts(products);
    state.view = "products";
    state.form = null;
    state.error = "";
    toast("Product saved");
  } catch (error) {
    state.error = error.message;
    render();
  }
}

function downloadBackup() {
  const payload = JSON.stringify(state.data, null, 2);
  if (window.Town?.saveBackup) {
    window.Town.saveBackup(payload);
    toast("Backup saved in Downloads");
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
  link.download = "township-town.json";
  link.click();
  URL.revokeObjectURL(link.href);
  toast("Backup file downloaded");
}

async function onClick(event) {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;
  if (action === "nav") {
    state.view = target.dataset.view;
    state.error = "";
    state.search = "";
    render();
  } else if (action === "guest") {
    state.data.profile = { id: "local", name: "Guest", contact: "", gameLevel: 1, guest: true };
    await saveProfile(state.data.profile);
    sessionStorage.removeItem("township-away");
    state.view = "home";
    render();
  } else if (action === "show-register") {
    state.welcomePane = "register";
    state.view = "welcome";
    render();
  } else if (action === "welcome-in") {
    state.welcomePane = "in";
    state.error = "";
    render();
  } else if (action === "order-type") {
    state.orderType = target.dataset.type;
    render();
  } else if (action === "facility") {
    state.facilityId = target.dataset.id;
    render();
  } else if (action === "facility-filter") {
    state.productFacility = target.dataset.id;
    render();
  } else if (action === "category") {
    state.category = target.dataset.category;
    render();
  } else if (action === "barn-scope") {
    state.barnScope = target.dataset.scope;
    render();
  } else if (action === "qty") {
    const items = state.data.orders[state.orderType];
    const found = items.find((item) => item.productId === target.dataset.id);
    const delta = Number(target.dataset.delta);
    if (!found && delta > 0) items.push({ productId: target.dataset.id, qty: delta });
    else if (found) {
      found.qty += delta;
      if (found.qty <= 0) items.splice(items.indexOf(found), 1);
    }
    await saveOrders(state.data.orders);
    if (!paintProductQty(target.dataset.id)) render();
    else paintOrderCount();
  } else if (action === "clear-order") {
    state.data.orders[state.orderType] = [];
    await saveOrders(state.data.orders);
    toast(`${state.orderType} order cleared`);
  } else if (action === "calculate") {
    runCalculation();
  } else if (action === "sample") {
    const names = ["Mint Chocolate Ice Cream", "Cheese Burger", "Sandwich", "Table"];
    const qtys = [2, 3, 3, 1];
    state.data.orders.plane = names.map((name, index) => ({ productId: findProduct(state.data.products, name).id, qty: qtys[index] }));
    state.data.orders.planeLimitSec = 24 * 3600;
    state.orderType = "plane";
    await saveOrders(state.data.orders);
    runCalculation();
  } else if (action === "new-product") {
    openForm(null);
  } else if (action === "edit-product") {
    openForm(productById(target.dataset.id));
  } else if (action === "add-ingredient") {
    state.form = captureForm();
    const first = state.data.products.find((product) => product.id !== state.form.id);
    state.form.ingredients.push({ productId: first?.id, qty: 1 });
    render();
  } else if (action === "drop-ingredient") {
    state.form = captureForm();
    state.form.ingredients.splice(Number(target.dataset.index), 1);
    render();
  } else if (action === "delete-product") {
    const used = state.data.products.filter((product) => product.ingredients.some((ingredient) => ingredient.productId === state.form.id));
    if (used.length) {
      state.error = `Remove it from ${used.slice(0, 3).map((product) => product.name).join(", ")} first.`;
      render();
      return;
    }
    if (!window.confirm("Delete this product from the catalog?")) return;
    state.data.products = state.data.products.filter((product) => product.id !== state.form.id);
    await saveProducts(state.data.products);
    state.view = "products";
    state.form = null;
    toast("Product deleted");
  } else if (action === "level-up") {
    state.data.profile.gameLevel = Math.max(1, (state.data.profile.gameLevel || 1) + 1);
    await saveProfile(state.data.profile);
    state.askUnlock = true;
    state.view = "home";
    render();
  } else if (action === "add-unlocked-product") {
    state.askUnlock = false;
    openForm(null);
  } else if (action === "add-unlocked-place") {
    state.askUnlock = false;
    openForm(null);
    state.form.facilityId = "__new__";
    render();
  } else if (action === "dismiss-unlock") {
    state.askUnlock = false;
    render();
  } else if (action === "logout") {
    sessionStorage.setItem("township-away", "yes");
    const running = state.result || state.plan;
    if (running) alertFactories(state.result || { facilities: state.plan.facilities || [], totalSeconds: state.plan.totalSeconds });
    state.view = "lock";
    render();
  } else if (action === "resume") {
    sessionStorage.removeItem("township-away");
    state.view = "home";
    render();
  } else if (action === "make") {
    await tickMade(target);
  } else if (action === "open-upgrade") {
    const facility = facilityById(target.dataset.id);
    const next = (facility.level || 1) + 1;
    if (facility.maxUpgrade && next > facility.maxUpgrade) {
      toast(`${facility.name} is already at the maximum`);
      return;
    }
    state.pendingUpgrade = { facilityId: facility.id, level: next, choices: choicesForLevel(facility, next), selected: null };
    render();
  } else if (action === "select-upgrade") {
    if (!state.pendingUpgrade) return;
    state.pendingUpgrade.selected = target.dataset.attribute;
    render();
  } else if (action === "confirm-upgrade") {
    const pending = state.pendingUpgrade;
    const facility = facilityById(pending?.facilityId);
    if (!facility || !pending.selected) return;
    facility.level = pending.level;
    facility.upgrades = (facility.upgrades || []).filter((upgrade) => upgrade.level !== pending.level);
    if (pending.selected !== "none") facility.upgrades.push({ level: pending.level, attribute: pending.selected });
    state.pendingUpgrade = null;
    await saveFacilities(state.data.facilities);
    toast(`${facility.name} is level ${facility.level} · ${UPGRADE_LABELS[pending.selected] || pending.selected}`);
    render();
  } else if (action === "level") {
    const facility = facilityById(target.dataset.id);
    const delta = Number(target.dataset.delta);
    const current = facility.level || 1;
    if (delta < 0) {
      const previous = Math.max(1, current - 1);
      facility.upgrades = (facility.upgrades || []).filter((upgrade) => upgrade.level <= previous);
      facility.level = previous;
      state.pendingUpgrade = null;
      await saveFacilities(state.data.facilities);
      render();
      return;
    }
    const next = current + 1;
    if (facility.maxUpgrade && next > facility.maxUpgrade) return;
    const choices = choicesForLevel(facility, next);
    state.pendingUpgrade = { facilityId: facility.id, level: next, choices: choices.length ? choices : ["none"] };
    render();
  } else if (action === "pick-upgrade") {
    const pending = state.pendingUpgrade;
    const facility = facilityById(pending?.facilityId);
    if (!facility) return;
    const attribute = target.dataset.attribute;
    facility.level = pending.level;
    facility.upgrades = (facility.upgrades || []).filter((upgrade) => upgrade.level !== pending.level);
    if (attribute && attribute !== "none") facility.upgrades.push({ level: pending.level, attribute });
    state.pendingUpgrade = null;
    await saveFacilities(state.data.facilities);
    const picked = UPGRADE_LABELS[attribute] || attribute;
    toast(`${facility.name} is level ${facility.level}${attribute === "none" ? "" : ` · ${picked}`}`);
    render();
  } else if (action === "upgrade-locked") {
    toast(target.dataset.note || "That bonus is not available at this level");
  } else if (action === "export") {
    downloadBackup();
  } else if (action === "reset") {
    if (!window.confirm("Reset the catalog, barn, orders, and upgrades on this device?")) return;
    const profile = state.data.profile;
    state.data = await resetTown();
    state.data.profile = profile;
    state.result = null;
    state.plan = null;
    toast("Town reset to the spreadsheet catalog");
    render();
  }
}

async function tickMade(target) {
  const plan = state.plan || state.data.plan;
  const line = plan?.lines?.find((item) => item.productId === target.dataset.id);
  if (!line) return;
  if (!tierReady(line.category)) {
    toast("Finish the earlier goods first");
    return;
  }
  const made = madeOf(line.productId);
  const delta = Number(target.dataset.delta);
  if (delta > 0 && made >= line.net) return;
  if (delta < 0 && made <= 0) return;
  if (delta < 0 && made >= line.net && !window.confirm(`${line.name} is complete. Reduce it?`)) return;
  const next = Math.max(0, Math.min(line.net, made + delta));
  state.data.orders.progress = state.data.orders.progress || {};
  state.data.orders.progress[line.productId] = next;
  const stock = Math.max(0, (state.data.inventory[line.productId] || 0) + (next - made));
  if (stock) state.data.inventory[line.productId] = stock;
  else delete state.data.inventory[line.productId];
  await saveOrders(state.data.orders);
  await saveInventory(state.data.inventory);
  if (next >= line.net && made < line.net) {
    phoneAlert(`${line.name} is complete`, `You prepared all ${line.net}. That item is locked.`);
    toast(`${line.name} is complete`);
  }
  render();
}

function openForm(product) {
  state.error = "";
  state.form = product ? {
    ...product,
    ingredients: product.ingredients.map((ingredient) => ({ ...ingredient })),
  } : {
    name: "",
    facilityId: state.data.facilities.find((facility) => facility.type === "factory")?.id,
    baseTimeSec: 60,
    yieldQty: 1,
    ingredients: [],
    image: "",
    imageData: "",
  };
  state.view = "form";
  render();
}

async function runCalculation() {
  const orders = ORDER_TYPES.map((type) => ({ type: type.id, items: state.data.orders[type.id] || [] }))
    .filter((order) => order.items.length);
  if (!orders.length) {
    toast("Tap a few products first");
    return;
  }
  if ((state.data.orders.plane || []).length && !(state.data.orders.planeLimitSec > 0)) {
    toast("Set a time limit for the plane order");
    return;
  }
  try {
    const field = facilityById("field");
    state.result = calculate({
      products: state.data.products,
      facilities: state.data.facilities,
      orders,
      inventory: state.data.inventory,
      deductInventory: state.data.settings.deductInventory,
      includeIslandTravel: state.data.settings.includeIslandTravel,
      fieldCount: field?.fieldCount || 1,
      animalCounts: Object.fromEntries(state.data.facilities.filter((facility) => facility.type === "farm").map((facility) => [facility.id, facility.animalCount || 0])),
      levels: Object.fromEntries(state.data.facilities.map((facility) => [facility.id, facility.level || 1])),
      timeReductions: Object.fromEntries(state.data.facilities.filter((facility) => facility.manualTimeCut).map((facility) => [facility.id, facility.timeReductionPct || 0])),
    });
    state.result.planeLimitSec = (state.data.orders.plane || []).length ? state.data.orders.planeLimitSec : 0;
    state.data.orders.progress = {};
    state.plan = {
      lines: state.result.lines.filter((line) => line.net > 0).map((line) => {
        const product = productById(line.productId);
        return {
          productId: line.productId,
          net: line.net,
          category: product?.category,
          name: product?.name || line.productId,
          facilityId: product?.facilityId,
          facilityName: product?.facilityName,
        };
      }),
      totalSeconds: state.result.totalSeconds,
      planeLimitSec: state.result.planeLimitSec,
      facilities: state.result.facilities.map((bucket) => ({
        facility: { id: bucket.facility.id, name: bucket.facility.name },
        duration: bucket.duration,
        jobs: bucket.jobs.filter((job) => job.net > 0).map((job) => ({ net: job.net })),
      })),
    };
    await saveOrders(state.data.orders);
    await savePlan(state.plan);
    alertFactories(state.result);
    state.view = "make";
    state.error = "";
    render();
  } catch (error) {
    toast(error.message);
  }
}

function onInput(event) {
  const target = event.target;
  if (target.dataset.action === "search") {
    state.search = target.value;
    render();
  }
}

async function onChange(event) {
  const target = event.target;
  if (target.dataset.action === "stock") {
    const qty = Math.max(0, Math.round(Number(target.value) || 0));
    if (qty) state.data.inventory[target.dataset.id] = qty;
    else delete state.data.inventory[target.dataset.id];
    target.value = qty;
    await saveInventory(state.data.inventory);
    const title = document.getElementById("barn-title");
    const warn = document.getElementById("barn-warn");
    if (title) title.textContent = `Barn ${barnUsed()} / ${barnCapacity()}`;
    if (warn) warn.classList.toggle("hidden", barnUsed() <= barnCapacity());
  } else if (target.dataset.action === "fields") {
    const facility = facilityById(target.dataset.id);
    facility.fieldCount = Math.max(1, Math.round(Number(target.value) || 1));
    await saveFacilities(state.data.facilities);
  } else if (target.dataset.action === "animals") {
    const facility = facilityById(target.dataset.id);
    facility.animalCount = Math.max(0, Math.round(Number(target.value) || 0));
    await saveFacilities(state.data.facilities);
  } else if (target.dataset.action === "plane-limit") {
    const hours = Math.max(0, Math.round(Number(document.getElementById("plane-hours")?.value) || 0));
    const minutes = Math.max(0, Math.min(59, Math.round(Number(document.getElementById("plane-minutes")?.value) || 0)));
    state.data.orders.planeLimitSec = hours * 3600 + minutes * 60;
    await saveOrders(state.data.orders);
  } else if (target.id?.startsWith("import-file")) {
    const file = target.files?.[0];
    if (!file) return;
    try {
      const imported = JSON.parse(await file.text());
      if (!imported.products || !imported.facilities) throw new Error("That file is not a town backup.");
      state.data.products = imported.products;
      state.data.facilities = imported.facilities;
      state.data.inventory = imported.inventory || {};
      state.data.orders = {
        orders: imported.orders?.orders || imported.orders?.helicopter || [],
        plane: imported.orders?.plane || [],
        planeLimitSec: imported.orders?.planeLimitSec || 0,
        progress: imported.orders?.progress || {},
      };
      if (imported.orders?.train) state.data.orders.orders = state.data.orders.orders.concat(imported.orders.train);
      if (imported.settings) state.data.settings = { ...state.data.settings, ...imported.settings, id: "app" };
      if (imported.profile) state.data.profile = imported.profile;
      if (imported.plan) {
        state.data.plan = imported.plan;
        state.plan = imported.plan;
        await savePlan(imported.plan);
      }
      await saveProducts(state.data.products);
      await saveFacilities(state.data.facilities);
      await saveInventory(state.data.inventory);
      await saveOrders(state.data.orders);
      await saveSettings(state.data.settings);
      if (state.data.profile) await saveProfile(state.data.profile);
      applyTheme();
      sessionStorage.removeItem("township-away");
      state.view = "home";
      toast("Backup imported");
      render();
    } catch (error) {
      toast(error.message);
    }
  } else if ((target.name === "image" || target.name === "profileImage") && target.files?.[0]) {
    const file = target.files[0];
    const kind = target.name;
    const reader = new FileReader();
    reader.onload = async () => {
      if (kind === "profileImage") {
        state.data.profile = state.data.profile || { id: "local", name: "Player", guest: true, gameLevel: 1 };
        state.data.profile.imageData = reader.result;
        if (state.data.profile.name) await saveProfile(state.data.profile);
        else state.pendingProfileImage = reader.result;
      } else {
        state.form = captureForm();
        state.form.imageData = reader.result;
      }
      render();
    };
    reader.readAsDataURL(file);
  }
}

async function onSubmit(event) {
  if (event.target.id === "register") {
    event.preventDefault();
    const data = new FormData(event.target);
    state.data.profile = {
      id: "local",
      name: String(data.get("name") || "Player").trim(),
      contact: String(data.get("contact") || "").trim(),
      gameLevel: Math.max(1, Math.round(Number(data.get("level")) || 1)),
      guest: false,
      imageData: state.pendingProfileImage || state.data.profile?.imageData || "",
    };
    await saveProfile(state.data.profile);
    sessionStorage.removeItem("township-away");
    state.view = "home";
    state.error = "";
    toast("Profile saved on this device");
  } else if (event.target.id === "unlock") {
    event.preventDefault();
    const password = new FormData(event.target).get("password");
    const ok = await verifyPassword(String(password || ""), state.data.profile);
    if (!ok) {
      state.error = "That password does not match.";
      render();
      return;
    }
    sessionStorage.setItem("township-unlocked", "yes");
    state.view = "home";
    state.error = "";
    render();
  } else if (event.target.id === "product-form") {
    await saveProduct(event);
  } else if (event.target.id === "settings-form") {
    event.preventDefault();
    const data = new FormData(event.target);
    state.data.settings = {
      id: "app",
      theme: data.get("dark") ? "dark" : "light",
      timeStyle: data.get("timeStyle") || "short",
      deductInventory: !!data.get("deductInventory"),
      includeIslandTravel: !!data.get("includeIslandTravel"),
      barnCapacity: Math.max(1, Math.round(Number(data.get("barnCapacity")) || 485)),
    };
    state.data.profile = {
      ...state.data.profile,
      name: String(data.get("name") || "Guest").trim(),
      contact: String(data.get("contact") || "").trim(),
      clan: String(data.get("clan") || "").trim(),
      gameLevel: Math.max(1, Math.round(Number(data.get("gameLevel")) || 1)),
    };
    await saveSettings(state.data.settings);
    await saveProfile(state.data.profile);
    applyTheme();
    toast("Settings saved");
  }
}

document.addEventListener("focusin", (event) => {
  if (event.target.matches?.("input, select, textarea")) {
    setTimeout(() => event.target.scrollIntoView({ block: "center", inline: "nearest" }), 280);
  }
});
app.addEventListener("click", (event) => {
  onClick(event).catch((error) => toast(error.message));
});
app.addEventListener("input", onInput);
app.addEventListener("change", (event) => {
  onChange(event).catch((error) => toast(error.message));
});
app.addEventListener("submit", (event) => {
  onSubmit(event).catch((error) => {
    state.error = error.message;
    render();
  });
});

boot().catch((error) => {
  app.textContent = error.message;
});

function iconHome() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6H10v6H5a1 1 0 0 1-1-1z"/></svg>`;
}
function iconOrders() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`;
}
function iconBarn() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 10 12 3l9 7v10H3z"/><path d="M9 20v-6h6v6"/></svg>`;
}
function iconTown() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18M5 21V8l7-4 7 4v13M9 21v-4h6v4"/></svg>`;
}
function iconGear() {
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>`;
}
