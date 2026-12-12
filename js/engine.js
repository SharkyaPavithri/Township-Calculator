const TIER_ORDER = ["primary", "secondary", "tertiary", "quaternary"];

export function slug(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

export function formatDuration(totalSeconds, style = "short") {
  const seconds = Math.max(0, Math.round(totalSeconds || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (style === "clock") {
    return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
  }
  if (style === "minutes") {
    const mins = seconds / 60;
    const rounded = Number.isInteger(mins) ? String(mins) : mins.toFixed(1);
    return `${rounded} min`;
  }
  const parts = [];
  if (h) parts.push(`${h}h`);
  if (m) parts.push(`${m}m`);
  if (s || !parts.length) parts.push(`${s}s`);
  return parts.join(" ");
}

export function productMap(products) {
  return new Map(products.map((product) => [product.id, product]));
}

export function findProduct(products, nameOrId) {
  const key = slug(nameOrId);
  return products.find((product) => product.id === key || slug(product.name) === key);
}

function dfsCycle(products, productId, ingredients, visiting, visited) {
  if (visiting.has(productId)) return [productId];
  if (visited.has(productId)) return null;
  visiting.add(productId);
  const product = products.find((item) => item.id === productId);
  const list = ingredients || product?.ingredients || [];
  for (const ingredient of list) {
    const cycle = dfsCycle(products, ingredient.productId, null, visiting, visited);
    if (cycle) return cycle[0] === productId ? cycle : [productId, ...cycle];
  }
  visiting.delete(productId);
  visited.add(productId);
  return null;
}

export function findCycle(products, productId = null, ingredients = null) {
  if (productId) return dfsCycle(products, productId, ingredients, new Set(), new Set());
  const visited = new Set();
  for (const product of products) {
    const cycle = dfsCycle(products, product.id, null, new Set(), visited);
    if (cycle) return cycle;
  }
  return null;
}

export function categoryFromIngredients(products, ingredients) {
  if (!ingredients.length) return "primary";
  const ranks = { primary: 0, secondary: 1, tertiary: 2, quaternary: 3 };
  let highest = 0;
  for (const ingredient of ingredients) {
    const product = products.find((item) => item.id === ingredient.productId);
    if (!product) throw new Error("Choose an ingredient that already exists.");
    highest = Math.max(highest, ranks[product.category] ?? 0);
  }
  if (highest >= 2) return "quaternary";
  if (highest === 1) return "tertiary";
  return "secondary";
}

export function recomputeCategories(products) {
  const cycle = findCycle(products);
  if (cycle) {
    const labels = cycle.map((item) => products.find((product) => product.id === item)?.name || item);
    throw new Error(`Recipe loop: ${labels.join(" → ")}`);
  }
  for (let pass = 0; pass < 6; pass += 1) {
    let changed = false;
    for (const product of products) {
      const next = product.ingredients.length ? categoryFromIngredients(products, product.ingredients) : "primary";
      if (product.category !== next) {
        product.category = next;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return products;
}

export function validateRecipe(products, draft) {
  const name = String(draft.name || "").trim();
  if (!name) throw new Error("Enter a product name.");
  const id = draft.id || slug(name);
  if (products.some((product) => product.id !== id && slug(product.name) === slug(name))) {
    throw new Error("A product with this name already exists.");
  }
  const time = Number(draft.baseTimeSec);
  const yieldQty = Number(draft.yieldQty);
  if (!Number.isInteger(time) || time < 0) throw new Error("Production time must be zero or a positive whole number of seconds.");
  if (!Number.isInteger(yieldQty) || yieldQty < 1) throw new Error("Each batch must produce at least 1.");
  const ingredients = draft.ingredients || [];
  for (const ingredient of ingredients) {
    const qty = Number(ingredient.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new Error("Ingredient quantities must be whole numbers of 1 or more.");
    if (ingredient.productId === id) throw new Error("A product cannot use itself as an ingredient.");
  }
  const others = products.filter((product) => product.id !== id);
  const cycle = findCycle(others.concat([{ id, ingredients }]), id, ingredients);
  if (cycle) {
    const labels = cycle.map((item) => others.find((product) => product.id === item)?.name || draft.name || item);
    throw new Error(`This recipe loops (${labels.join(" → ")}). Remove the circular ingredient.`);
  }
  const category = ingredients.length ? categoryFromIngredients(others, ingredients) : "primary";
  if (draft.category && draft.category !== category) {
    throw new Error(`These ingredients belong in ${category} products.`);
  }
  return { id, name, category, ingredients };
}

function topo(products) {
  const map = productMap(products);
  const indegree = new Map(products.map((product) => [product.id, 0]));
  for (const product of products) {
    for (const ingredient of product.ingredients) {
      if (!map.has(ingredient.productId)) continue;
      indegree.set(product.id, (indegree.get(product.id) || 0) + 1);
    }
  }
  const queue = products.filter((product) => indegree.get(product.id) === 0).map((product) => product.id);
  const ordered = [];
  const seen = new Set();
  while (queue.length) {
    const id = queue.shift();
    if (seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
    for (const product of products) {
      if (product.ingredients.some((ingredient) => ingredient.productId === id)) {
        indegree.set(product.id, indegree.get(product.id) - 1);
        if (indegree.get(product.id) === 0) queue.push(product.id);
      }
    }
  }
  if (ordered.length !== products.length) {
    const cycle = findCycle(products);
    throw new Error(cycle ? `Recipe loop: ${cycle.join(" → ")}` : "Recipe loop detected.");
  }
  return ordered;
}

export const TIME_LEVELS = [2, 4, 6, 8, 11, 14, 17, 20, 23, 26];
export const SHELF_LEVELS = [5, 10];

export function isFeedMill(facility) {
  return facility?.id === "feed_mill" || facility?.name === "Feed Mill";
}

export function choicesForLevel(facility, level) {
  if (!facility || level < 2 || (facility.maxUpgrade && level > facility.maxUpgrade)) return [];
  if (facility.type === "train") {
    if (level <= 20 && level % 2 === 0) return ["time"];
    if (level <= 31) return ["xp"];
    return [];
  }
  if (facility.type === "island") {
    if (level <= 20 && level % 2 === 0) return ["time"];
    if (level <= 21 && level % 2 === 1) return ["chance2"];
    if (level <= 31) return ["chance3"];
    return [];
  }
  if (facility.type === "factory" && SHELF_LEVELS.includes(level)) return ["shelf"];
  if (facility.type === "factory" && isFeedMill(facility)) return ["time"];
  if (facility.type === "factory") {
    const choices = [];
    if (TIME_LEVELS.includes(level)) choices.push("time");
    choices.push("coins", "xp");
    return choices;
  }
  return [];
}

export function placeTracks(facility) {
  if (facility?.type === "train") return ["time", "xp"];
  if (facility?.type === "island") return ["time", "chance2", "chance3"];
  if (facility?.type === "factory" && isFeedMill(facility)) return ["time", "shelf"];
  if (facility?.type === "factory") return ["time", "coins", "xp", "shelf"];
  return [];
}

export function nextOffer(facility, attribute, fromLevel) {
  const max = facility?.maxUpgrade || fromLevel;
  for (let level = fromLevel; level <= max; level += 1) {
    if (choicesForLevel(facility, level).includes(attribute)) return level;
  }
  return null;
}

export function academyEffects(facility, level) {
  const max = facility?.maxUpgrade || 0;
  const requested = Math.round(Number(level ?? facility?.level) || 1);
  const current = Math.max(1, max ? Math.min(max, requested) : requested);
  let timeSteps = 0;
  let coinSteps = 0;
  let xpSteps = 0;
  let extraShelves = 0;
  let chance2Steps = 0;
  let chance3Steps = 0;
  for (const upgrade of facility?.upgrades || []) {
    if (upgrade.level > current) continue;
    if (upgrade.attribute === "time") timeSteps += 1;
    else if (upgrade.attribute === "coins") coinSteps += 1;
    else if (upgrade.attribute === "xp") xpSteps += 1;
    else if (upgrade.attribute === "shelf") extraShelves += 1;
    else if (upgrade.attribute === "chance") {
      chance2Steps += 1;
      chance3Steps += 1;
    } else if (upgrade.attribute === "chance2") chance2Steps += 1;
    else if (upgrade.attribute === "chance3") chance3Steps += 1;
  }
  chance2Steps = Math.min(10, chance2Steps);
  chance3Steps = Math.min(10, chance3Steps);
  const timeReductionPct = Math.min(0.5, timeSteps * 0.05);
  const baseShelves = facility?.type === "factory" ? (facility.baseShelves || 6) : 0;
  return {
    level: current,
    timeSteps,
    coinSteps,
    xpSteps,
    timeReductionPct,
    coinBonusPct: coinSteps * 0.05,
    xpBonusPct: xpSteps * 0.05,
    shelves: Math.min(8, baseShelves + extraShelves),
    chanceSteps: chance2Steps,
    chance2Steps,
    chance3Steps,
    chanceBonusPct: chance2Steps / 100,
  };
}

function adjustedSeconds(product, facility, effects, includeIslandTravel) {
  if (product.category === "primary" && facility?.type === "island" && !includeIslandTravel) return 0;
  if (product.category === "primary" && facility?.type === "mine") return 0;
  const reduction = facility?.type === "factory" || facility?.type === "island" || facility?.type === "train" ? effects.timeReductionPct : 0;
  return product.baseTimeSec * (1 - Math.min(0.95, Math.max(0, reduction)));
}

function fieldMakespan(jobs, fieldCount) {
  const slots = Array.from({ length: Math.max(1, fieldCount || 1) }, () => 0);
  const durations = [];
  for (const job of jobs) {
    for (let i = 0; i < job.qty; i += 1) durations.push(job.seconds);
  }
  durations.sort((a, b) => b - a);
  for (const duration of durations) {
    let index = 0;
    for (let i = 1; i < slots.length; i += 1) if (slots[i] < slots[index]) index = i;
    slots[index] += duration;
  }
  return durations.length ? Math.max(...slots) : 0;
}

export function calculate(input) {
  const products = input.products || [];
  const facilities = input.facilities || [];
  const facilityById = new Map(facilities.map((facility) => [facility.id, facility]));
  const map = productMap(products);
  const orders = input.orders || [];
  const inventory = { ...(input.inventory || {}) };
  const deductInventory = input.deductInventory !== false;
  const includeIslandTravel = !!input.includeIslandTravel;
  const fieldCount = Math.max(1, Number(input.fieldCount) || facilityById.get("field")?.fieldCount || 1);
  const animalCounts = { ...(input.animalCounts || {}) };
  const levels = { ...(input.levels || {}) };
  const timeReductions = { ...(input.timeReductions || {}) };

  const gross = new Map();
  const requested = [];
  for (const order of orders) {
    for (const item of order.items || []) {
      const qty = Math.round(Number(item.qty) || 0);
      if (qty < 0) throw new Error("Quantities cannot be negative.");
      if (!qty) continue;
      if (!map.has(item.productId)) throw new Error("One of the selected products is missing from the catalog.");
      gross.set(item.productId, (gross.get(item.productId) || 0) + qty);
    }
  }
  for (const [productId, qty] of gross) requested.push({ productId, qty });

  const orderedIds = topo(products);
  const pending = new Map(orderedIds.map((id) => [id, 0]));
  for (const item of requested) pending.set(item.productId, item.qty);

  const stockLeft = new Map();
  for (const product of products) {
    const have = Math.max(0, Math.round(Number(inventory[product.id]) || 0));
    stockLeft.set(product.id, deductInventory ? have : 0);
  }

  const lines = new Map();
  for (let index = orderedIds.length - 1; index >= 0; index -= 1) {
    const product = map.get(orderedIds[index]);
    const needed = pending.get(product.id) || 0;
    if (!needed) continue;
    const yieldQty = Math.max(1, product.yieldQty || 1);
    const explodedBatches = Math.ceil(needed / yieldQty);
    lines.set(product.id, {
      productId: product.id,
      gross: needed,
      fromBarn: 0,
      net: needed,
      batches: explodedBatches,
    });
    for (const ingredient of product.ingredients) {
      pending.set(ingredient.productId, (pending.get(ingredient.productId) || 0) + explodedBatches * ingredient.qty);
    }
  }

  for (const line of lines.values()) {
    const product = map.get(line.productId);
    const yieldQty = Math.max(1, product.yieldQty || 1);
    const have = stockLeft.get(line.productId) || 0;
    const used = Math.min(have, line.gross);
    line.fromBarn = used;
    line.net = Math.max(0, line.gross - used);
    line.batches = line.net > 0 ? Math.ceil(line.net / yieldQty) : 0;
    stockLeft.set(line.productId, have - used);
  }

  const facilityJobs = new Map();
  const tierTimes = { primary: 0, secondary: 0, tertiary: 0, quaternary: 0 };
  const fieldJobs = [];

  function effectsFor(facility) {
    const effects = academyEffects(facility, levels[facility?.id] || 0);
    if (facility && timeReductions[facility.id] != null) {
      effects.timeReductionPct = Math.min(0.95, Math.max(0, Number(timeReductions[facility.id]) || 0));
    }
    return effects;
  }

  for (const product of products) {
    const line = lines.get(product.id);
    if (!line || line.net <= 0) continue;
    const facility = facilityById.get(product.facilityId) || {
      id: product.facilityId,
      name: product.facilityName,
      type: "factory",
      baseShelves: 0,
      maxUpgrade: 0,
    };
    const effects = effectsFor(facility);
    const secondsEach = adjustedSeconds(product, facility, effects, includeIslandTravel);
    const herd = facility.type === "farm"
      ? Math.max(0, Math.round(Number(animalCounts[facility.id] ?? facility.animalCount ?? product.herdSize) || 0))
      : 0;
    let duration = 0;
    let note = "";
    if (facility.type === "field") {
      fieldJobs.push({ productId: product.id, qty: line.net, seconds: secondsEach });
    } else if (facility.type === "farm") {
      if (product.variable || !secondsEach) {
        note = "Variable yield. Time is not fixed in the source sheet.";
      } else if (herd <= 0) {
        note = "Add at least one animal to estimate time.";
      } else {
        duration = Math.ceil(line.net / herd) * secondsEach;
      }
    } else if (facility.type === "island") {
      duration = includeIslandTravel ? secondsEach : 0;
      note = includeIslandTravel ? "One voyage. The sheet does not fix how many items a ship carries." : "Island travel is excluded. Items are assumed to be ready.";
    } else if (facility.type === "mine" || !secondsEach) {
      duration = 0;
      note = facility.type === "mine" ? "Mine time is not listed in the source sheet." : "";
    } else {
      duration = line.batches * secondsEach;
      if (effects.shelves && line.batches > effects.shelves) {
        note = `Needs ${line.batches} batches but this factory has ${effects.shelves} shelves. Collect finished goods between batches.`;
      }
    }
    const job = {
      ...line,
      name: product.name,
      category: product.category,
      facilityId: facility.id,
      facilityName: facility.name,
      facilityType: facility.type,
      secondsEach,
      duration,
      herd,
      yieldQty: product.yieldQty || 1,
      note,
      image: product.image,
    };
    if (!facilityJobs.has(facility.id)) {
      facilityJobs.set(facility.id, {
        facility,
        effects,
        jobs: [],
        duration: 0,
        tierDuration: { primary: 0, secondary: 0, tertiary: 0, quaternary: 0 },
      });
    }
    const bucket = facilityJobs.get(facility.id);
    bucket.jobs.push(job);
    if (facility.type === "island") bucket.voyage = Math.max(bucket.voyage || 0, secondsEach);
    else if (facility.type !== "field") bucket.tierDuration[product.category] += duration;
  }

  if (fieldJobs.length) {
    const field = facilityById.get("field") || { id: "field", name: "Field", type: "field", maxUpgrade: 0, baseShelves: 0 };
    const makespan = fieldMakespan(fieldJobs, fieldCount);
    const bucket = facilityJobs.get("field") || {
      facility: field,
      effects: effectsFor(field),
      jobs: [],
      duration: 0,
      tierDuration: { primary: 0, secondary: 0, tertiary: 0, quaternary: 0 },
    };
    bucket.tierDuration.primary = makespan;
    facilityJobs.set("field", bucket);
    for (const job of bucket.jobs) job.parallelFields = fieldCount;
  }

  for (const bucket of facilityJobs.values()) {
    if (bucket.facility.type === "island") {
      bucket.tierDuration.primary = includeIslandTravel ? bucket.voyage || 0 : 0;
    }
    bucket.duration = TIER_ORDER.reduce((sum, tier) => sum + (bucket.tierDuration[tier] || 0), 0);
    for (const tier of TIER_ORDER) {
      tierTimes[tier] = Math.max(tierTimes[tier], bucket.tierDuration[tier] || 0);
    }
  }

  const totalSeconds = TIER_ORDER.reduce((sum, tier) => sum + (tierTimes[tier] || 0), 0);
  const byCategory = {};
  for (const tier of TIER_ORDER) {
    byCategory[tier] = [...lines.values()]
      .filter((line) => line.gross > 0 && map.get(line.productId)?.category === tier)
      .map((line) => ({
        ...line,
        name: map.get(line.productId).name,
        image: map.get(line.productId).image,
        facilityName: map.get(line.productId).facilityName,
      }))
      .sort((a, b) => (map.get(a.productId).order ?? 0) - (map.get(b.productId).order ?? 0));
  }

  return {
    requested,
    lines: [...lines.values()].filter((line) => line.gross > 0),
    byCategory,
    facilities: [...facilityJobs.values()].sort((a, b) => (a.facility.order ?? 0) - (b.facility.order ?? 0)),
    tierTimes,
    totalSeconds,
    fieldCount,
  };
}
