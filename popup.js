// ==========================================================================
// Gmail Inline Notes — popup (popup.js)
// Search across saved notes and manage tags. Storage/escaping/sort helpers
// come from common.js (loaded first in popup.html).
// ==========================================================================

document.addEventListener('DOMContentLoaded', () => {
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const tagList = document.getElementById('tag-list');
  const newTagInput = document.getElementById('new-tag-input');
  const newTagColor = document.getElementById('new-tag-color');
  const addTagBtn = document.getElementById('add-tag-btn');
  const cancelEditBtn = document.getElementById('cancel-edit-btn');

  let allData = {};
  let tags = [];
  let editingTagId = null; // Tracks whether we are editing an existing tag.

  // Tab switching
  document.querySelectorAll('.tab').forEach(tab => {
    tab.onclick = () => {
      document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.target).classList.add('active');
    };
  });

  function loadData() {
    storageGet(null, (data) => {
      allData = data;
      tags = data['g_custom_tags'] || [];
      renderSearch();
      renderTags();
    });
  }

  // --- SEARCH ---------------------------------------------------------------
  function getNotes() {
    return Object.keys(allData)
      .filter(key => key !== 'g_custom_tags' && allData[key])
      .map(key => {
        const raw = allData[key];
        // Legacy notes were stored as a bare string; normalize them so they
        // still show up (and are searchable) here.
        if (typeof raw === 'string') {
          return { id: key, text: raw, sender: '', subject: '', tagId: null };
        }
        return { id: key, ...raw };
      });
  }

  function renderSearch() {
    const query = searchInput.value.toLowerCase();
    searchResults.innerHTML = '';

    getNotes().forEach(note => {
      const text = note.text || '';
      const sender = note.sender || '';
      const subject = note.subject || '';
      const matchedTag = tags.find(t => t.id === note.tagId);
      const tagName = matchedTag ? matchedTag.name : '';

      const haystack = `${text} ${sender} ${subject} ${tagName}`.toLowerCase();
      if (!haystack.includes(query)) return;

      const tagBg = matchedTag ? safeColor(matchedTag.color) : '#eeeeee';

      const div = document.createElement('div');
      div.className = 'result-card';
      div.innerHTML = `
        ${tagName ? `<div class="res-tag" style="background:${tagBg}40">${escapeHtml(tagName)}</div>` : ''}
        <div class="res-text">${escapeHtml(text)}</div>
        <div class="res-meta"><strong>Sender:</strong> ${escapeHtml(sender)}</div>
        <div class="res-meta"><strong>Subject:</strong> ${escapeHtml(subject)}</div>
      `;
      div.onclick = () => {
        chrome.tabs.create({ url: `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(note.id)}` });
      };
      searchResults.appendChild(div);
    });

    if (searchResults.innerHTML === '') {
      searchResults.innerHTML = '<div class="res-meta">No notes found.</div>';
    }
  }

  searchInput.addEventListener('input', renderSearch);

  // --- TAG MANAGEMENT -------------------------------------------------------
  function resetEditState() {
    editingTagId = null;
    newTagInput.value = '';
    newTagColor.value = '#1a73e8';
    addTagBtn.innerText = 'Add';
    cancelEditBtn.style.display = 'none';
  }

  function renderTags() {
    tagList.innerHTML = '';
    // Alphabetical ordering in the tag manager.
    sortTagsAlpha(tags).forEach(tag => {
      const color = safeColor(tag.color);
      const div = document.createElement('div');
      div.className = 'tag-item';
      div.innerHTML = `
        <div style="display:flex; align-items:center; gap:8px;">
          <div style="width:12px; height:12px; border-radius:50%; background-color:${color}; border:1px solid #ccc;"></div>
          <span>${escapeHtml(tag.name)}</span>
        </div>
        <div>
          <button class="btn-edit">Edit</button>
          <button class="btn-delete">X</button>
        </div>
      `;

      div.querySelector('.btn-delete').onclick = () => {
        if (confirm(`Delete tag "${tag.name}"?`)) {
          tags = tags.filter(t => t.id !== tag.id);
          storageSet({ 'g_custom_tags': tags }, () => {
            if (editingTagId === tag.id) resetEditState();
            loadData();
          });
        }
      };

      div.querySelector('.btn-edit').onclick = () => {
        editingTagId = tag.id;
        newTagInput.value = tag.name;
        newTagColor.value = safeColor(tag.color);
        addTagBtn.innerText = 'Update';
        cancelEditBtn.style.display = 'inline-block';
      };

      tagList.appendChild(div);
    });
  }

  cancelEditBtn.onclick = resetEditState;

  addTagBtn.onclick = () => {
    const name = newTagInput.value.trim();
    const color = safeColor(newTagColor.value);
    if (!name) return;

    if (editingTagId) {
      const tagIndex = tags.findIndex(t => t.id === editingTagId);
      if (tagIndex !== -1) {
        tags[tagIndex].name = name;
        tags[tagIndex].color = color;
      }
    } else {
      tags.push({ id: 't_' + Date.now(), name: name, color: color });
    }

    storageSet({ 'g_custom_tags': tags }, () => {
      resetEditState();
      loadData();
    });
  };

  loadData();
});
