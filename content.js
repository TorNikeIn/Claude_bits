// ==========================================================================
// Gmail Inline Notes — content script (content.js)
// Injects note badges into Gmail message rows and owns the note editor modal.
// Shared storage/escaping/sort helpers come from common.js (loaded first).
// ==========================================================================

const DEFAULT_TAGS = [
  { id: "t_followup", name: "Follow Up", color: "#1a73e8" },
  { id: "t_waiting", name: "Waiting", color: "#f29900" },
  { id: "t_completed", name: "Completed", color: "#188038" },
  { id: "t_important", name: "Important", color: "#d93025" }
];

const MAX_NOTE_LEN = 100;

// --------------------------------------------------------------------------
// Gmail selectors — multiple fallbacks for newer Gmail layouts.
// The primary selectors are the stable classic ones; fallbacks only kick in
// when the primary matches nothing, and every candidate row is still gated by
// the subject-element check, so an over-broad fallback can't inject a badge
// into the wrong place.
// --------------------------------------------------------------------------
const ROW_SELECTORS = [
  'tr.zA',
  'div[role="main"] tr[role="row"]',
  'div[gh="tl"] tr'
];

const SUBJECT_SELECTORS = ['.bog', '.y6 span', '.y6'];

function getRows() {
  for (const sel of ROW_SELECTORS) {
    let nodes;
    try {
      nodes = document.querySelectorAll(sel);
    } catch (e) {
      continue;
    }
    if (nodes && nodes.length) return Array.from(nodes);
  }
  return [];
}

function getSubjectElement(row) {
  for (const sel of SUBJECT_SELECTORS) {
    const el = row.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function getEmailId(row) {
  return row.getAttribute('data-legacy-last-message-id') ||
         row.getAttribute('data-legacy-message-id') ||
         row.id;
}

// --------------------------------------------------------------------------
// Small view helpers
// --------------------------------------------------------------------------
function formatDate(timestamp) {
  if (!timestamp) return "N/A";
  return new Date(timestamp).toLocaleString();
}

// Contrast so solid tag colors stay readable (incl. Gmail Dark Mode).
function getContrastYIQ(hexcolor) {
  if (!hexcolor) return '#202124';
  hexcolor = hexcolor.replace("#", "");
  const r = parseInt(hexcolor.substr(0, 2), 16);
  const g = parseInt(hexcolor.substr(2, 2), 16);
  const b = parseInt(hexcolor.substr(4, 2), 16);
  const yiq = ((r * 299) + (g * 587) + (b * 114)) / 1000;
  return (yiq >= 128) ? '#202124' : '#ffffff';
}

// --------------------------------------------------------------------------
// Note editor modal
// --------------------------------------------------------------------------
function openNoteModal(emailId, existingData, tags, emailMetadata) {
  // Never stack modals — remove any that are already open.
  document.querySelectorAll('.g-note-modal-overlay').forEach(el => el.remove());

  const overlay = document.createElement('div');
  overlay.className = 'g-note-modal-overlay';

  const modal = document.createElement('div');
  modal.className = 'g-note-modal';

  // Alphabetical dropdown; tag names/ids are escaped before hitting innerHTML.
  let tagOptions = `<option value="">-- No Tag --</option>`;
  sortTagsAlpha(tags).forEach(tag => {
    const selected = existingData?.tagId === tag.id ? 'selected' : '';
    tagOptions += `<option value="${escapeHtml(tag.id)}" ${selected}>${escapeHtml(tag.name)}</option>`;
  });

  let timestampHtml = '';
  if (existingData?.createdAt) {
    timestampHtml = `
      <div class="timestamps">
        <div>Created: ${formatDate(existingData.createdAt)}</div>
        <div>Last edited: ${formatDate(existingData.updatedAt)}</div>
      </div>
    `;
  }

  // Note text is set via .value below (not interpolated), so a note
  // containing </textarea> or other markup can't break the modal.
  modal.innerHTML = `
    <h3>${existingData ? 'Edit Note' : 'Add Note'}</h3>
    <textarea maxlength="${MAX_NOTE_LEN}" placeholder="Enter your note here..."></textarea>
    <div class="g-note-charcount"><span class="cc-current">0</span>/${MAX_NOTE_LEN}</div>
    <select id="note-tag-select">${tagOptions}</select>
    ${timestampHtml}
    <div class="btn-group">
      ${existingData ? '<button class="btn-delete">Delete</button>' : ''}
      <button class="btn-cancel">Cancel</button>
      <button class="btn-save">Save</button>
    </div>
  `;

  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  const textarea = modal.querySelector('textarea');
  const counterEl = modal.querySelector('.cc-current');
  textarea.value = existingData?.text || '';

  // Live character counter.
  const updateCounter = () => {
    const len = textarea.value.length;
    counterEl.textContent = len;
    counterEl.parentElement.classList.toggle('at-limit', len >= MAX_NOTE_LEN);
  };
  textarea.addEventListener('input', updateCounter);
  updateCounter();
  textarea.focus();

  // Single close path that also tears down the document-level key listener,
  // so it can't accumulate across repeated opens.
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const close = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };
  document.addEventListener('keydown', onKey);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });

  modal.querySelector('.btn-cancel').onclick = close;

  if (existingData) {
    modal.querySelector('.btn-delete').onclick = () => {
      storageRemove(emailId, () => { close(); renderNotes(); });
    };
  }

  modal.querySelector('.btn-save').onclick = () => {
    const text = textarea.value.trim();
    const tagId = modal.querySelector('select').value;

    if (text === "") {
      storageRemove(emailId, () => { close(); renderNotes(); });
      return;
    }

    const now = Date.now();
    const noteObject = {
      text: text.substring(0, MAX_NOTE_LEN),
      tagId: tagId || null,
      createdAt: existingData?.createdAt || now,
      updatedAt: now,
      sender: emailMetadata.sender,
      subject: emailMetadata.subject
    };

    const dataToSave = {};
    dataToSave[emailId] = noteObject;
    storageSet(dataToSave, () => { close(); renderNotes(); });
  };
}

// --------------------------------------------------------------------------
// Rendering
// A per-row signature lets us skip DOM work for rows whose note state hasn't
// changed; existing badges are updated in place rather than removed/recreated.
// --------------------------------------------------------------------------
function computeSignature(noteData, matchedTag) {
  if (!noteData) return 'empty';
  const tagPart = matchedTag
    ? `${matchedTag.id}:${matchedTag.name}:${matchedTag.color}`
    : (noteData.tagId ? `orphan:${noteData.tagId}` : 'none');
  return [noteData.text, noteData.updatedAt, tagPart].join('|');
}

function applyNoteAppearance(noteBtn, noteData, matchedTag) {
  if (noteData) {
    noteBtn.className = 'g-custom-note has-note';

    let tagPrefix = "";
    if (noteData.tagId && matchedTag) {
      tagPrefix = `[${matchedTag.name}] `;
      const bgColor = matchedTag.color || '#f1d200';
      const textColor = getContrastYIQ(bgColor);
      noteBtn.style.setProperty('background-color', bgColor, 'important');
      noteBtn.style.setProperty('border-color', bgColor, 'important');
      noteBtn.style.setProperty('color', textColor, 'important');
    } else {
      noteBtn.style.removeProperty('background-color');
      noteBtn.style.removeProperty('border-color');
      noteBtn.style.removeProperty('color');
    }

    // innerText (not innerHTML) — note content is always treated as text.
    noteBtn.innerText = tagPrefix + noteData.text;
    noteBtn.title = `Created: ${formatDate(noteData.createdAt)}\nClick to edit`;
  } else {
    noteBtn.className = 'g-custom-note add-note';
    noteBtn.innerText = "+ Note";
    noteBtn.title = "Click to add note";
    noteBtn.style.removeProperty('background-color');
    noteBtn.style.removeProperty('border-color');
    noteBtn.style.removeProperty('color');
  }
}

function renderNotes() {
  const rows = getRows();
  if (!rows.length) return;

  storageGet(null, (storageResult) => {
    let tags = storageResult['g_custom_tags'];
    if (!tags) {
      tags = DEFAULT_TAGS;
      storageSet({ 'g_custom_tags': tags });
    }

    rows.forEach(row => {
      const emailId = getEmailId(row);
      if (!emailId) return;

      const subjectTextElement = getSubjectElement(row);
      if (!subjectTextElement) return;

      const container = subjectTextElement.parentElement;
      if (!container) return;

      let noteData = storageResult[emailId];

      // Migrate legacy string-only notes to the structured shape.
      if (typeof noteData === 'string') {
        noteData = {
          text: noteData,
          tagId: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          sender: "Unknown (Legacy Note)",
          subject: subjectTextElement.innerText || "Unknown"
        };
        const migrateData = {};
        migrateData[emailId] = noteData;
        storageSet(migrateData);
      }

      const matchedTag = noteData && noteData.tagId
        ? tags.find(t => t.id === noteData.tagId)
        : null;

      const signature = computeSignature(noteData, matchedTag);
      let noteBtn = container.querySelector('.g-custom-note');

      // Skip untouched rows.
      if (noteBtn && noteBtn.dataset.gnoteSig === signature) return;

      if (!noteBtn) {
        noteBtn = document.createElement('span');
        container.appendChild(noteBtn);
      }

      applyNoteAppearance(noteBtn, noteData, matchedTag);
      noteBtn.dataset.gnoteSig = signature;

      noteBtn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();

        const senderEl = row.querySelector('.yX .yW span') || row.querySelector('.yW');
        const emailMetadata = {
          sender: senderEl ? (senderEl.getAttribute('email') || senderEl.innerText) : "Unknown",
          subject: subjectTextElement.innerText || "No Subject"
        };

        openNoteModal(emailId, noteData, tags, emailMetadata);
      };
    });
  });
}

// --------------------------------------------------------------------------
// Scheduling
// Debounce + one render per animation frame. We ignore mutations that are
// only our own badge insertions so we don't re-render in response to our own
// DOM writes, and we re-render on storage changes so edits made in the popup
// (e.g. renaming a tag) reflect live without needing a Gmail DOM change.
// --------------------------------------------------------------------------
let renderTimer = null;
let frameQueued = false;

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => {
    if (frameQueued) return; // a frame is already pending; it will use current state
    frameQueued = true;
    requestAnimationFrame(() => {
      frameQueued = false;
      renderNotes();
    });
  }, 250);
}

function isOwnNote(node) {
  return node &&
         node.nodeType === 1 &&
         node.classList &&
         node.classList.contains('g-custom-note');
}

const observer = new MutationObserver((mutations) => {
  const relevant = mutations.some(m => {
    if (isOwnNote(m.target)) return false;
    const added = Array.from(m.addedNodes);
    if (added.length && added.every(isOwnNote)) return false;
    return true;
  });
  if (relevant) scheduleRender();
});

observer.observe(document.body, { childList: true, subtree: true });

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local') scheduleRender();
  });
}

setTimeout(renderNotes, 1500);
