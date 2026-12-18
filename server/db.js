// In-memory MongoDB-compatible collection store (data resets when server restarts).
// Buffers (uploaded documents) are preserved without JSON serialization loss.

function cloneValue(v) {
  if (v === null || v === undefined || typeof v !== "object") return v;
  if (Buffer.isBuffer(v)) return Buffer.from(v);
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(cloneValue);
  const out = {};
  for (const k of Object.keys(v)) out[k] = cloneValue(v[k]);
  return out;
}

function getPath(obj, dotPath) {
  if (!dotPath.includes(".")) return obj?.[dotPath];
  const parts = dotPath.split(".");
  let cur = obj;
  for (const p of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setPath(obj, dotPath, value) {
  if (!dotPath.includes(".")) {
    obj[dotPath] = value;
    return;
  }
  const parts = dotPath.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!cur[p] || typeof cur[p] !== "object") cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

function matchCondition(val, cond) {
  if (cond === null || cond === undefined) return val === cond;
  if (typeof cond !== "object" || Array.isArray(cond) || cond instanceof RegExp) {
    if (cond instanceof RegExp) return typeof val === "string" && cond.test(val);
    return val === cond;
  }
  const keys = Object.keys(cond);
  const hasOp = keys.some((k) => k.startsWith("$"));
  if (!hasOp) return JSON.stringify(val) === JSON.stringify(cond);

  for (const op of keys) {
    const target = cond[op];
    if (op === "$eq" && val !== target) return false;
    else if (op === "$ne" && val === target) return false;
    else if (op === "$in" && !(Array.isArray(target) && target.includes(val))) return false;
    else if (op === "$nin" && Array.isArray(target) && target.includes(val)) return false;
    else if (op === "$gt" && !(val !== undefined && val !== null && val > target)) return false;
    else if (op === "$gte" && !(val !== undefined && val !== null && val >= target)) return false;
    else if (op === "$lt" && !(val !== undefined && val !== null && val < target)) return false;
    else if (op === "$lte" && !(val !== undefined && val !== null && val <= target)) return false;
    else if (op === "$regex") {
      const rx = target instanceof RegExp ? target : new RegExp(target, cond.$options || "");
      if (typeof val !== "string" || !rx.test(val)) return false;
    } else if (op === "$options") {
      // handled alongside $regex
    } else if (op === "$exists") {
      const exists = val !== undefined;
      if (Boolean(target) !== exists) return false;
    }
  }
  return true;
}

function matches(doc, filter) {
  if (!filter) return true;
  for (const key of Object.keys(filter)) {
    const cond = filter[key];
    if (key === "$or") {
      if (!Array.isArray(cond) || !cond.some((sub) => matches(doc, sub))) return false;
    } else if (key === "$and") {
      if (!Array.isArray(cond) || !cond.every((sub) => matches(doc, sub))) return false;
    } else {
      const val = getPath(doc, key);
      if (!matchCondition(val, cond)) return false;
    }
  }
  return true;
}

function applyProjection(doc, projection) {
  if (!doc) return null;
  const copy = cloneValue(doc);
  if (!projection || Object.keys(projection).length === 0) return copy;
  const entries = Object.entries(projection);
  const inclusions = entries.filter(([k, v]) => k !== "_id" && v);
  if (inclusions.length > 0) {
    const out = {};
    if (projection._id !== 0 && copy._id !== undefined) out._id = copy._id;
    for (const [k] of inclusions) {
      if (Object.prototype.hasOwnProperty.call(copy, k)) out[k] = copy[k];
    }
    return out;
  }
  for (const [k, v] of entries) {
    if (!v) delete copy[k];
  }
  return copy;
}

function applyUpdate(doc, update, isInsert = false) {
  if (!update) return;
  if (update.$set) {
    for (const [k, v] of Object.entries(update.$set)) {
      setPath(doc, k, cloneValue(v));
    }
  }
  if (isInsert && update.$setOnInsert) {
    for (const [k, v] of Object.entries(update.$setOnInsert)) {
      setPath(doc, k, cloneValue(v));
    }
  }
  if (update.$inc) {
    for (const [k, v] of Object.entries(update.$inc)) {
      const prev = Number(getPath(doc, k) || 0);
      setPath(doc, k, prev + Number(v));
    }
  }
  if (update.$push) {
    for (const [k, v] of Object.entries(update.$push)) {
      const arr = getPath(doc, k);
      if (Array.isArray(arr)) arr.push(cloneValue(v));
      else setPath(doc, k, [cloneValue(v)]);
    }
  }
}

function sortDocs(docs, sortSpec) {
  if (!sortSpec || sortSpec.length === 0) return docs;
  const specs = Array.isArray(sortSpec) ? sortSpec : Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of specs) {
      const av = getPath(a, field);
      const bv = getPath(b, field);
      if (av === bv) continue;
      if (av === undefined || av === null) return dir >= 0 ? -1 : 1;
      if (bv === undefined || bv === null) return dir >= 0 ? 1 : -1;
      if (av < bv) return dir >= 0 ? -1 : 1;
      if (av > bv) return dir >= 0 ? 1 : -1;
    }
    return 0;
  });
}

class MemoryCollection {
  constructor() {
    this.docs = [];
  }

  find(filter = {}, { sort = null, skip = 0, limit = 0, projection = null } = {}) {
    let rows = this.docs.filter((d) => matches(d, filter));
    if (sort) rows = sortDocs(rows, sort);
    if (skip) rows = rows.slice(skip);
    if (limit) rows = rows.slice(0, limit);
    return rows.map((d) => applyProjection(d, projection));
  }

  findOne(filter = {}, projection = null) {
    const doc = this.docs.find((d) => matches(d, filter));
    return doc ? applyProjection(doc, projection) : null;
  }

  insertOne(doc) {
    const copy = cloneValue(doc);
    this.docs.push(copy);
    return applyProjection(copy);
  }

  updateOne(filter, update, { upsert = false } = {}) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      applyUpdate(this.docs[idx], update, false);
      return { matchedCount: 1, modifiedCount: 1 };
    }
    if (upsert) {
      const base = {};
      for (const [k, v] of Object.entries(filter || {})) {
        if (!k.startsWith("$") && (v === null || typeof v !== "object")) base[k] = v;
      }
      applyUpdate(base, update, true);
      this.docs.push(base);
      return { matchedCount: 0, modifiedCount: 1, upsertedCount: 1 };
    }
    return { matchedCount: 0, modifiedCount: 0 };
  }

  updateMany(filter, update) {
    let count = 0;
    for (const d of this.docs) {
      if (matches(d, filter)) {
        applyUpdate(d, update, false);
        count += 1;
      }
    }
    return { matchedCount: count, modifiedCount: count };
  }

  findOneAndUpdate(filter, update, { upsert = false, returnAfter = true, projection = null } = {}) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      const before = applyProjection(this.docs[idx], projection);
      applyUpdate(this.docs[idx], update, false);
      return returnAfter ? applyProjection(this.docs[idx], projection) : before;
    }
    if (upsert) {
      const base = {};
      for (const [k, v] of Object.entries(filter || {})) {
        if (!k.startsWith("$") && (v === null || typeof v !== "object")) base[k] = v;
      }
      applyUpdate(base, update, true);
      this.docs.push(base);
      return returnAfter ? applyProjection(base, projection) : null;
    }
    return null;
  }

  countDocuments(filter = {}) {
    let n = 0;
    for (const d of this.docs) if (matches(d, filter)) n += 1;
    return n;
  }

  deleteOne(filter) {
    const idx = this.docs.findIndex((d) => matches(d, filter));
    if (idx >= 0) {
      this.docs.splice(idx, 1);
      return { deletedCount: 1 };
    }
    return { deletedCount: 0 };
  }
}

const collections = new Map();
const db = new Proxy(
  {},
  {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      if (!collections.has(prop)) collections.set(prop, new MemoryCollection());
      return collections.get(prop);
    },
  },
);

module.exports = { db, escapeRegex: (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") };
