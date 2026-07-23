// ==========================================================================
// Gmail Inline Notes — shared helpers (common.js)
// Loaded before both content.js and popup.js so the storage layer and small
// utilities live in exactly one place.
// ==========================================================================

// --------------------------------------------------------------------------
// Storage wrappers — error handling on ALL storage operations.
// chrome.storage.local reports failures via chrome.runtime.lastError inside
// the callback; direct calls can also throw synchronously if the extension
// context has been invalidated (e.g. after a reload). Everything funnels
// through here so a single failure degrades gracefully instead of throwing.
// --------------------------------------------------------------------------
function storageGet(keys, cb) {
  try {
    chrome.storage.local.get(keys, (result) => {
      const err = chrome.runtime.lastError;
      if (err) {
        console.warn('[Gmail Notes] storage.get failed:', err.message);
        cb({});
        return;
      }
      cb(result || {});
    });
  } catch (e) {
    console.warn('[Gmail Notes] storage.get threw:', e);
    cb({});
  }
}

function storageSet(obj, cb) {
  try {
    chrome.storage.local.set(obj, () => {
      const err = chrome.runtime.lastError;
      if (err) console.warn('[Gmail Notes] storage.set failed:', err.message);
      if (cb) cb(!err);
    });
  } catch (e) {
    console.warn('[Gmail Notes] storage.set threw:', e);
    if (cb) cb(false);
  }
}

function storageRemove(key, cb) {
  try {
    chrome.storage.local.remove(key, () => {
      const err = chrome.runtime.lastError;
      if (err) console.warn('[Gmail Notes] storage.remove failed:', err.message);
      if (cb) cb(!err);
    });
  } catch (e) {
    console.warn('[Gmail Notes] storage.remove threw:', e);
    if (cb) cb(false);
  }
}

// --------------------------------------------------------------------------
// Escape user-entered text before it goes into innerHTML, so a note or tag
// containing <, >, ", ' or & can't break out of the markup it's placed in.
// --------------------------------------------------------------------------
function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Validate a hex color for use in an inline style; fall back to a safe default.
function safeColor(value, fallback) {
  fallback = fallback || '#1a73e8';
  return (typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) ? value : fallback;
}

// Alphabetical tag sort — returns a copy, never mutates the source array.
function sortTagsAlpha(tags) {
  return [...(tags || [])].sort((a, b) =>
    (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })
  );
}
