const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// The desktop app keeps data in %APPDATA%\Phone Bridge\data (set via PB_DATA_DIR);
// running `node server.js` directly uses ./data.
const DATA_DIR = process.env.PB_DATA_DIR || path.join(__dirname, '..', 'data');
const FILES_DIR = path.join(DATA_DIR, 'files');
const ITEMS_FILE = path.join(DATA_DIR, 'items.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');

fs.mkdirSync(FILES_DIR, { recursive: true });

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

// ---- config ----
const defaults = {
  token: null,
  port: 8787,
  copyToClipboard: true,
  notifications: true,
  maxUploadMB: 200,
};
const config = { ...defaults, ...readJson(CONFIG_FILE, {}) };
if (!config.token) config.token = crypto.randomBytes(16).toString('hex');
writeJson(CONFIG_FILE, config);

// ---- items ----
let items = readJson(ITEMS_FILE, []);

function newId() {
  return Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
}

function save() {
  writeJson(ITEMS_FILE, items);
}

function list() {
  return items;
}

function get(id) {
  return items.find((i) => i.id === id);
}

function add(item) {
  const full = { id: item.id || newId(), time: new Date().toISOString(), ...item };
  items.unshift(full);
  save();
  return full;
}

function filePath(item) {
  return path.join(FILES_DIR, item.stored);
}

function remove(id) {
  const item = get(id);
  if (!item) return false;
  if (item.stored) fs.rm(filePath(item), { force: true }, () => {});
  items = items.filter((i) => i.id !== id);
  save();
  return true;
}

function clear() {
  for (const item of items) if (item.stored) fs.rm(filePath(item), { force: true }, () => {});
  items = [];
  save();
}

function saveConfig() {
  writeJson(CONFIG_FILE, config);
}

module.exports = { config, saveConfig, list, get, add, remove, clear, newId, filePath, FILES_DIR, DATA_DIR };
