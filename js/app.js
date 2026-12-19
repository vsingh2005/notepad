/**
 * Ringo's Notepad: Application UI Controller & User Interaction
 * Real-Time Yjs CRDT Collaboration • Link Hub • Pristine Media Attachments
 */

(function () {

  function debounce(fn, delay = 125) {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), delay); };
  }

  function reconcileChildren(parent, nodes) {
    nodes.forEach((node, index) => {
      if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] || null);
    });
    while (parent.children.length > nodes.length) parent.lastElementChild.remove();
  }

  const linkCardCache = new Map();
  const attachmentCardCache = new Map();
  const attachmentUrls = new Map();
  function cachedCard(cache, item, factory) {
    const signature = JSON.stringify([item, isReadOnlyMode, window.AuthIdentity?.currentUser]);
    let entry = cache.get(item.id);
    if (!entry || entry.signature !== signature || entry.blob !== item.blob) {
      entry = {signature, blob: item.blob, node: factory(item)};
      cache.set(item.id, entry);
    }
    return entry.node;
  }
  function pruneCards(cache, items) {
    const ids = new Set(items.map(item => item.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
  }

  let editorFrame = null;
  function scheduleEditorDecorations() {
    if (editorFrame !== null) return;
    editorFrame = requestAnimationFrame(() => {
      editorFrame = null;
      updateTextStats(paperTextarea.value);
      updateAuthorBackdrop();
      renderRemoteCursors();
    });
  }

  function patchAuthorMarkup(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const old = Array.from(authorHighlightsBackdrop.childNodes);
    const next = Array.from(template.content.childNodes);
    let prefix = 0;
    while (prefix < old.length && prefix < next.length && old[prefix].isEqualNode(next[prefix])) prefix++;
    let suffix = 0;
    while (suffix < old.length - prefix && suffix < next.length - prefix &&
           old[old.length - 1 - suffix].isEqualNode(next[next.length - 1 - suffix])) suffix++;
    for (let i = prefix; i < old.length - suffix; i++) old[i].remove();
    const anchor = suffix ? old[old.length - suffix] : null;
    for (let i = prefix; i < next.length - suffix; i++) authorHighlightsBackdrop.insertBefore(next[i], anchor);
  }

  const loadedFonts = new Set();
  function loadSelectedFont(key) {
    const families = {mono: 'JetBrains+Mono:wght@400;600;700', serif: 'Lora:ital,wght@0,400;0,600;1,400',
      handwriting: 'Caveat:wght@400;600;700', outfit: 'Outfit:wght@400;500;600;700',
      slab: 'Roboto+Slab:wght@400;600;700', dyslexic: 'Comic+Neue:wght@400;700'};
    if (!families[key] || loadedFonts.has(key)) return;
    loadedFonts.add(key);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${families[key]}&display=swap`;
    document.head.appendChild(link);
  }

  // SVG Icon Templates (Clean modern vector icons)
  const ICONS = {
    link: `<svg class="icon" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>`,
    externalLink: `<svg class="icon" viewBox="0 0 24 24"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg>`,
    copy: `<svg class="icon" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>`,
    check: `<svg class="icon" viewBox="0 0 24 24" style="stroke: #10b981;"><polyline points="20 6 9 17 4 12"></polyline></svg>`,
    trash: `<svg class="icon" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>`,
    pin: `<svg class="icon" viewBox="0 0 24 24"><path d="M12 2l3 6 6 1-4.5 4.5 1 6.5-5.5-3.5-5.5 3.5 1-6.5L3 9l6-1z"></path></svg>`,
    pinFilled: `<svg class="icon" viewBox="0 0 24 24" style="fill: currentColor;"><path d="M12 2l3 6 6 1-4.5 4.5 1 6.5-5.5-3.5-5.5 3.5 1-6.5L3 9l6-1z"></path></svg>`,
    globe: `<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`,
    paperclip: `<svg class="icon" viewBox="0 0 24 24"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path></svg>`,
    image: `<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>`,
    video: `<svg class="icon" viewBox="0 0 24 24"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>`,
    audio: `<svg class="icon" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>`,
    file: `<svg class="icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>`,
    download: `<svg class="icon" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>`,
    eye: `<svg class="icon" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>`,
    play: `<svg class="icon" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`,
    drag: `<svg class="icon icon-drag" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5"></circle><circle cx="15" cy="6" r="1.5"></circle><circle cx="9" cy="12" r="1.5"></circle><circle cx="15" cy="12" r="1.5"></circle><circle cx="9" cy="18" r="1.5"></circle><circle cx="15" cy="18" r="1.5"></circle></svg>`
  };

  const MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB limit (WebRTC LAN P2P direct streaming)

  // DOM Elements
  const quickPasteInput = document.getElementById('quick-paste-input');
  const btnPasteClipboard = document.getElementById('btn-paste-clipboard');
  const btnAddLink = document.getElementById('btn-add-link');
  const linkCardsContainer = document.getElementById('link-cards-container');
  const emptyLinksPlaceholder = document.getElementById('empty-links-placeholder');
  const linkCountBadge = document.getElementById('link-count-badge');
  const linkListTitleCount = document.getElementById('link-list-title-count');
  const paperTextarea = document.getElementById('paper-textarea');
  const paperMarkdownPreview = document.getElementById('paper-markdown-preview');
  const remoteCursorsLayer = document.getElementById('remote-cursors-layer');
  
  // Navigation Tabs
  const tabNotepad = document.getElementById('tab-notepad');
  const tabLinks = document.getElementById('tab-links');
  const tabSplit = document.getElementById('tab-split');
  const tabAttachments = document.getElementById('tab-attachments');
  const linkListView = document.getElementById('link-list-view');
  const rawNotepadView = document.getElementById('raw-notepad-view');
  const attachmentsView = document.getElementById('attachments-view');

  // Link Filtering & Search Elements
  const linkSearchInput = document.getElementById('link-search-input');
  const btnClearLinkSearch = document.getElementById('btn-clear-link-search');
  const linkFilterChips = document.getElementById('link-filter-chips');
  const btnToggleGrouping = document.getElementById('btn-toggle-grouping');
  const activeTagsBar = document.getElementById('active-tags-bar');

  // Notes Toolbar Elements
  const notesPagesTabs = document.getElementById('notes-pages-tabs');
  const btnAddNotePage = document.getElementById('btn-add-note-page');
  const btnModeEdit = document.getElementById('btn-mode-edit');
  const btnModePreview = document.getElementById('btn-mode-preview');
  const typingIndicator = document.getElementById('typing-indicator');
  const typingText = document.getElementById('typing-text');
  const activePeersAvatars = document.getElementById('active-peers-avatars');
  const pageLockStatusPill = document.getElementById('page-lock-status-pill');
  const btnRelockPage = document.getElementById('btn-relock-page');
  const notepadEditorWrap = document.querySelector('.notepad-editor-wrap');

  // Passkey-Protected Pages & In-Sheet Locked Screen Elements
  const newPageModal = document.getElementById('new-page-modal');
  const btnCloseNewPageModal = document.getElementById('btn-close-new-page-modal');
  const inputNewPageTitle = document.getElementById('input-new-page-title');
  const checkNewPageLock = document.getElementById('check-new-page-lock');
  const newPageLockFields = document.getElementById('new-page-lock-fields');
  const inputNewPageKey = document.getElementById('input-new-page-key');
  const btnGeneratePageKey = document.getElementById('btn-generate-page-key');
  const btnCancelNewPage = document.getElementById('btn-cancel-new-page');
  const btnConfirmNewPage = document.getElementById('btn-confirm-new-page');

  const pageLockedScreen = document.getElementById('page-locked-screen');
  const lockedScreenPageTitle = document.getElementById('locked-screen-page-title');
  const lockedKeyForm = document.getElementById('locked-key-form');
  const inputUnlockKey = document.getElementById('input-unlock-key');
  const btnToggleUnlockKeyVis = document.getElementById('btn-toggle-unlock-key-vis');
  const lockedErrorMsg = document.getElementById('locked-error-msg');
  const btnSubmitUnlockKey = document.getElementById('btn-submit-unlock-key');

  // Attachments Elements
  const attachmentCountBadge = document.getElementById('attachment-count-badge');
  const attachmentsTitleCount = document.getElementById('attachments-title-count');
  const btnUploadAttachments = document.getElementById('btn-upload-attachments');
  const btnDownloadAllAttachments = document.getElementById('btn-download-all-attachments');
  const btnClearAllAttachments = document.getElementById('btn-clear-all-attachments');
  const attachmentFileInput = document.getElementById('attachment-file-input');
  const attachmentSearchInput = document.getElementById('attachment-search-input');
  const attachmentsCardsGrid = document.getElementById('attachments-cards-grid');
  const emptyAttachmentsPlaceholder = document.getElementById('empty-attachments-placeholder');
  const btnHeaderAttach = document.getElementById('btn-header-attach');
  const transferProgressContainer = document.getElementById('transfer-progress-container');
  const transferProgressFill = document.getElementById('transfer-progress-fill');
  const transferProgressText = document.getElementById('transfer-progress-text');

  // Lightbox Modal
  const mediaLightboxModal = document.getElementById('media-lightbox-modal');
  const lightboxFilename = document.getElementById('lightbox-filename');
  const lightboxFilemeta = document.getElementById('lightbox-filemeta');
  const lightboxDownloadBtn = document.getElementById('lightbox-download-btn');
  const lightboxCloseBtn = document.getElementById('lightbox-close-btn');
  const lightboxContentWrap = document.getElementById('lightbox-content-wrap');

  // Drag Overlay
  const globalDragOverlay = document.getElementById('global-drag-overlay');

  // Status & Popover Elements
  const syncStatusContainer = document.getElementById('sync-status-container');
  const syncStatusDot = document.getElementById('sync-status-dot');
  const syncStatusText = document.getElementById('sync-status-text');
  const connectionPopover = document.getElementById('connection-popover');
  const btnClosePopover = document.getElementById('btn-close-popover');
  const popoverBrokerVal = document.getElementById('popover-broker-val');
  const popoverHealthVal = document.getElementById('popover-health-val');
  const popoverTimeVal = document.getElementById('popover-time-val');
  const popoverDeviceCount = document.getElementById('popover-device-count');
  const popoverPeersList = document.getElementById('popover-peers-list');
  const inputMyDeviceName = document.getElementById('input-my-device-name');
  const btnSaveDeviceName = document.getElementById('btn-save-device-name');

  // Batch Action Buttons for Links
  const btnOpenUnread = document.getElementById('btn-open-unread');
  const btnOpenAll = document.getElementById('btn-open-all');
  const btnCopyAll = document.getElementById('btn-copy-all');
  const btnClearCompleted = document.getElementById('btn-clear-completed');
  const btnClearAll = document.getElementById('btn-clear-all');

  // Footer Stats
  const statLinkCount = document.getElementById('stat-link-count');
  const statWordCount = document.getElementById('stat-word-count');
  const statCharCount = document.getElementById('stat-char-count');
  const statAttachmentCount = document.getElementById('stat-attachment-count');
  const statDeviceName = document.getElementById('stat-device-name');

  // Appearance Selectors
  const selectTheme = document.getElementById('select-theme');
  const selectFont = document.getElementById('select-font');
  const selectRuling = document.getElementById('select-ruling');
  const btnToggleAmbience = document.getElementById('btn-toggle-ambience');

  // Share & Shortcuts Modals
  const shareModal = document.getElementById('share-modal');
  const btnShareRoom = document.getElementById('btn-share-room');
  const btnCloseModal = document.getElementById('btn-close-modal');
  const shareUrlInput = document.getElementById('share-url-input');
  const btnCopyShareUrl = document.getElementById('btn-copy-share-url');
  const shareReadonlyInput = document.getElementById('share-readonly-input');
  const btnCopyReadonlyUrl = document.getElementById('btn-copy-readonly-url');
  const qrCodeBox = document.getElementById('qr-code-box');

  const shortcutsModal = document.getElementById('shortcuts-modal');
  const btnOpenShortcuts = document.getElementById('btn-open-shortcuts');
  const btnCloseShortcuts = document.getElementById('btn-close-shortcuts');

  // Authorship Highlighting & WebCrypto Identity Elements
  const btnToggleAuthorHighlights = document.getElementById('btn-toggle-author-highlights');
  const authorHighlightsToggleText = document.getElementById('author-highlights-toggle-text');
  const authorHighlightsBackdrop = document.getElementById('author-highlights-backdrop');
  const popoverUserIdentityChip = document.getElementById('popover-user-identity-chip');
  const popoverUserColorDot = document.getElementById('popover-user-color-dot');
  const popoverUserTag = document.getElementById('popover-user-tag');
  const btnOpenIdentityModal = document.getElementById('btn-open-identity-modal');
  const identityModal = document.getElementById('identity-modal');
  const btnCloseIdentityModal = document.getElementById('btn-close-identity-modal');
  const modalIdentityAvatar = document.getElementById('modal-identity-avatar');
  const modalIdentityTag = document.getElementById('modal-identity-tag');
  const modalInputUsername = document.getElementById('modal-input-username');
  const modalBtnSaveUsername = document.getElementById('modal-btn-save-username');
  const identityQrContainer = document.getElementById('identity-qr-container');
  const btnCopyIdentityBundle = document.getElementById('btn-copy-identity-bundle');
  const btnImportIdentityPrompt = document.getElementById('btn-import-identity-prompt');

  const toastContainer = document.getElementById('toast-container');
  const readonlyBanner = document.getElementById('readonly-banner');

  // State
  let currentLinks = [];
  let currentAttachments = [];
  let activeLinkFilter = 'all'; // all, unread, visited, pinned
  let activeTagFilter = null;
  let linkSearchQuery = '';
  let isGroupingByDay = false;
  let activeAttachmentFilter = 'all';
  let attachmentSearchQuery = '';
  let isReadOnlyMode = false;
  let noteEditorMode = 'edit'; // edit, preview
  let activeNotePageId = 'p_main';

  let draggedCardId = null;
  let authorHighlightsEnabled = true;
  try {
    const savedAh = localStorage.getItem('ringo_author_highlights');
    if (savedAh !== null) authorHighlightsEnabled = (savedAh === 'true');
  } catch (e) {}

  // Passkey-protected pages in-memory unlocked keys
  const unlockedPageKeys = new Map();

  const PageCrypto = {
    generateSalt() {
      const arr = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(arr);
      } else {
        for (let i = 0; i < 16; i++) arr[i] = Math.floor(Math.random() * 256);
      }
      return Array.from(arr).map(b => b.toString(16).padStart(2, '0')).join('');
    },

    generatePasskey() {
      const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
      const bytes = crypto.getRandomValues(new Uint8Array(12));
      const out = Array.from(bytes, b => chars[b % chars.length]).join('');
      return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
    },

    // Legacy (v1) pages only stored a salted SHA-256 of the passkey. Kept so those
    // pages can still be unlocked once and upgraded to real encryption.
    async hashKey(salt, key) {
      if (!key) return '';
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${key.trim()}`));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    },

    toB64(u8) {
      let bin = '';
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return btoa(bin);
    },

    fromB64(b64) {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return u8;
    },

    // v2 pages: the passkey is stretched with PBKDF2 into an AES-GCM key, and the
    // page body is stored only as ciphertext. Nobody without the key can read it.
    async deriveKey(salt, key) {
      const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(key.trim()), 'PBKDF2', false, ['deriveKey']);
      return crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 310000 },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    },

    async encrypt(cryptoKey, text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, new TextEncoder().encode(text));
      return { iv: this.toB64(iv), ct: this.toB64(new Uint8Array(ct)) };
    },

    async decrypt(cryptoKey, blob) {
      if (!blob || !blob.iv || !blob.ct) return '';
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.fromB64(blob.iv) }, cryptoKey, this.fromB64(blob.ct));
      return new TextDecoder().decode(pt);
    },

    CHECK_TEXT: 'ringo-page-key-ok',

    async makeCheck(cryptoKey) {
      return this.encrypt(cryptoKey, this.CHECK_TEXT);
    },

    // Returns the AES key if the passkey is right, otherwise null.
    async unlock(page, key) {
      if (!page || !key) return null;
      if (page.enc === 2) {
        try {
          const cryptoKey = await this.deriveKey(page.salt, key);
          const check = await this.decrypt(cryptoKey, page.check);
          return check === this.CHECK_TEXT ? cryptoKey : null;
        } catch (e) {
          return null;
        }
      }
      // Legacy page: verify against the old hash, then upgrade it in place
      const legacyOk = page.keyHash && (await this.hashKey(page.salt, key)) === page.keyHash;
      if (!legacyOk) return null;
      const cryptoKey = await this.deriveKey(page.salt, key);
      const plain = window.syncEngine.getNoteText(page.id) || '';
      window.syncEngine.setEncryptedNote(page.id, await this.encrypt(cryptoKey, plain));
      window.syncEngine.setNoteText('', page.id);
      window.syncEngine.updatePageMeta(page.id, { enc: 2, check: await this.makeCheck(cryptoKey), keyHash: undefined });
      return cryptoKey;
    }
  };

  // pageId -> AES-GCM CryptoKey for protected pages unlocked on this device
  const pageCryptoKeys = new Map();
  let encryptedSaveTimer = null;

  function getPageMeta(pageId) {
    if (!window.syncEngine) return null;
    return window.syncEngine.getPagesMeta().find(p => p && p.id === pageId) || null;
  }

  function isEncryptedPage(pageId) {
    const page = getPageMeta(pageId);
    return !!(page && page.isLocked && page.enc === 2);
  }

  async function readEncryptedPage(pageId) {
    const cryptoKey = pageCryptoKeys.get(pageId);
    if (!cryptoKey) return '';
    try {
      return await PageCrypto.decrypt(cryptoKey, window.syncEngine.getEncryptedNote(pageId));
    } catch (e) {
      console.warn('[PageCrypto] Could not decrypt page', pageId, e);
      return '';
    }
  }

  function scheduleEncryptedSave(pageId, text) {
    clearTimeout(encryptedSaveTimer);
    encryptedSaveTimer = setTimeout(async () => {
      const cryptoKey = pageCryptoKeys.get(pageId);
      if (!cryptoKey) return;
      window.syncEngine.setEncryptedNote(pageId, await PageCrypto.encrypt(cryptoKey, text));
    }, 400);
  }

  function isPageLocked(pageId) {
    if (!pageId || !window.syncEngine) return false;
    const meta = window.syncEngine.getPagesMeta();
    const page = meta.find(p => p && p.id === pageId);
    if (!page || !page.isLocked) return false;
    return !pageCryptoKeys.has(pageId);
  }

  async function isPageUnlockedAsync(pageId) {
    if (!pageId || !window.syncEngine) return true;
    const meta = window.syncEngine.getPagesMeta();
    const page = meta.find(p => p && p.id === pageId);
    if (!page || !page.isLocked) return true;

    if (pageCryptoKeys.has(pageId)) return true;
    const cached = sessionStorage.getItem(`ringo_page_key_${pageId}`);
    if (cached) {
      const cryptoKey = await PageCrypto.unlock(page, cached);
      if (cryptoKey) {
        unlockedPageKeys.set(pageId, cached);
        pageCryptoKeys.set(pageId, cryptoKey);
        return true;
      } else {
        try { sessionStorage.removeItem(`ringo_page_key_${pageId}`); } catch (e) {}
      }
    }
    return false;
  }

  // ==========================================
  // Pristine IndexedDB Storage for Attachments
  // ==========================================
  const AttachmentDB = {
    dbPromise: null,
    getDb() {
      if (!this.dbPromise) {
        this.dbPromise = new Promise((resolve) => {
          try {
            const req = indexedDB.open('ringos_attachments_v4', 1);
            req.onupgradeneeded = (e) => {
              const db = e.target.result;
              if (!db.objectStoreNames.contains('attachments')) {
                db.createObjectStore('attachments', { keyPath: 'id' });
              }
            };
            req.onsuccess = (e) => resolve(e.target.result);
            req.onerror = () => resolve(null);
          } catch (e) {
            resolve(null);
          }
        });
      }
      return this.dbPromise;
    },

    async getAll() {
      const db = await this.getDb();
      if (!db) return [];
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('attachments', 'readonly');
          const store = tx.objectStore('attachments');
          const req = store.getAll();
          req.onsuccess = () => resolve(req.result || []);
          req.onerror = () => resolve([]);
        } catch (e) {
          resolve([]);
        }
      });
    },

    async put(item) {
      const db = await this.getDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('attachments', 'readwrite');
          const store = tx.objectStore('attachments');
          const req = store.put(item);
          req.onsuccess = () => resolve(true);
          req.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    },

    async delete(id) {
      const db = await this.getDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('attachments', 'readwrite');
          const store = tx.objectStore('attachments');
          const req = store.delete(id);
          req.onsuccess = () => resolve(true);
          req.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    },

    async get(id) {
      const db = await this.getDb();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('attachments', 'readonly');
          const store = tx.objectStore('attachments');
          const req = store.get(id);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => resolve(null);
        } catch (e) {
          resolve(null);
        }
      });
    },

    async clear() {
      const db = await this.getDb();
      if (!db) return false;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('attachments', 'readwrite');
          const store = tx.objectStore('attachments');
          const req = store.clear();
          req.onsuccess = () => resolve(true);
          req.onerror = () => resolve(false);
        } catch (e) {
          resolve(false);
        }
      });
    }
  };

  window.AttachmentDB = AttachmentDB;

  // ==========================================
  // Initialization
  // ==========================================
  async function init() {
    checkReadOnlyMode();
    loadPreferences();
    setupSyncEngineBindings();
    setupEventListeners();
    loadAttachments();

    // Initialize WebCrypto Identity & Check QR pairing in URL hash
    if (window.AuthIdentity) {
      await window.AuthIdentity.init();
      updateIdentityUI();

      if (window.location.hash.startsWith('#identity=')) {
        try {
          const bundleStr = decodeURIComponent(window.location.hash.slice(10));
          const imported = await window.AuthIdentity.importIdentityBundle(bundleStr);
          if (imported) {
            updateIdentityUI();
            showToast(`Paired & logged in as ${window.AuthIdentity.currentUser.tag}`);
            try {
              history.replaceState(null, '', window.location.pathname + window.location.search);
            } catch (e) {}
          }
        } catch (err) {
          console.warn('Pairing import error:', err);
        }
      }
    }

    statDeviceName.textContent = (window.AuthIdentity && window.AuthIdentity.currentUser ? window.AuthIdentity.currentUser.username : window.syncEngine.deviceName);
    inputMyDeviceName.value = (window.AuthIdentity && window.AuthIdentity.currentUser ? window.AuthIdentity.currentUser.username : window.syncEngine.deviceName);

    // Initial author highlights UI state & backdrop
    updateAuthorHighlightsUI();
    updateAuthorBackdrop();
    updateLocalCaretColor();

    // View mode default
    // Links are the main feature, so everyone starts on the Links view. One-time
    // reset for people whose saved view predates the links-first layout.
    try {
      if (!localStorage.getItem('ringo_layout_v2')) {
        localStorage.setItem('ringo_layout_v2', '1');
        localStorage.removeItem('ringo_view_mode');
      }
    } catch (e) {}
    const savedView = localStorage.getItem('ringo_view_mode') || 'links';
    switchView(savedView);

    // Initial Ambience button active class state
    if (btnToggleAmbience && window.natureAmbience) {
      btnToggleAmbience.classList.toggle('active', window.natureAmbience.isActive);
    }
  }

  function checkReadOnlyMode() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('view') === 'readonly' || window.location.hash.includes('readonly')) {
      isReadOnlyMode = true;
      if (readonlyBanner) readonlyBanner.style.display = 'flex';
      if (paperTextarea) paperTextarea.setAttribute('readonly', 'true');
      if (quickPasteInput) quickPasteInput.disabled = true;
      if (btnAddLink) btnAddLink.disabled = true;
      if (btnPasteClipboard) btnPasteClipboard.disabled = true;
      if (btnHeaderAttach) btnHeaderAttach.disabled = true;
      if (btnUploadAttachments) btnUploadAttachments.disabled = true;
      if (btnClearAll) btnClearAll.style.display = 'none';
      if (btnClearCompleted) btnClearCompleted.style.display = 'none';
      if (btnClearAllAttachments) btnClearAllAttachments.style.display = 'none';
      if (btnAddNotePage) btnAddNotePage.style.display = 'none';
    }
  }

  const THEME_NAMES = {
    ares: 'Isometra Ember',
    isometra: 'Isometra Ember',
    sepia: 'Warm Sepia',
    light: 'Paper Light',
    dark: 'Dark Slate',
    terminal: 'Cyber Neon'
  };

  function applyTheme(themeKey, notify = false) {
    if (!themeKey) return;
    if (themeKey === 'isometra') themeKey = 'ares';
    document.documentElement.setAttribute('data-theme', themeKey);
    localStorage.setItem('syncpad_theme', themeKey);
    if (selectTheme) selectTheme.value = themeKey;

    document.querySelectorAll('.theme-swatch-card').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.themeVal === themeKey);
    });

    if (window.natureAmbience && typeof window.natureAmbience.drawStaticBackground === 'function') {
      window.natureAmbience.drawStaticBackground();
    }

    if (notify) {
      showToast(`Theme: ${THEME_NAMES[themeKey] || themeKey}`);
    }
  }

  function applyFont(fontKey) {
    loadSelectedFont(fontKey);
    if (!fontKey) return;
    document.body.style.setProperty('--font-current', getFontFamily(fontKey));
    localStorage.setItem('syncpad_font', fontKey);
    if (selectFont) selectFont.value = fontKey;
    const pop = document.getElementById('select-font-popover');
    if (pop) pop.value = fontKey;
  }

  function applyRuling(rulingKey) {
    if (!rulingKey) return;
    document.documentElement.setAttribute('data-ruling', rulingKey);
    document.body.setAttribute('data-ruling', rulingKey);
    localStorage.setItem('syncpad_ruling', rulingKey);
    if (selectRuling) selectRuling.value = rulingKey;
    const pop = document.getElementById('select-ruling-popover');
    if (pop) pop.value = rulingKey;
  }

  function loadPreferences() {
    const theme = localStorage.getItem('syncpad_theme') || 'ares';
    const font = localStorage.getItem('syncpad_font') || 'sans';
    let ruling = localStorage.getItem('syncpad_ruling');
    const migratedDefault = localStorage.getItem('syncpad_ruling_default_v2');
    if (!migratedDefault) {
      ruling = 'translucent';
      localStorage.setItem('syncpad_ruling', 'translucent');
      localStorage.setItem('syncpad_ruling_default_v2', 'true');
    } else if (!ruling) {
      ruling = 'translucent';
    }
    isGroupingByDay = localStorage.getItem('ringo_group_by_day') === 'true';

    applyTheme(theme, false);
    applyFont(font);
    applyRuling(ruling);

    if (btnToggleGrouping) {
      btnToggleGrouping.textContent = isGroupingByDay ? 'Group: Day' : 'Group: Off';
      btnToggleGrouping.classList.toggle('active', isGroupingByDay);
    }
  }

  function getFontFamily(fontKey) {
    switch (fontKey) {
      case 'mono': return 'var(--font-family-mono)';
      case 'serif': return 'var(--font-family-serif)';
      case 'handwriting': return 'var(--font-family-handwriting)';
      case 'outfit': return 'var(--font-family-outfit)';
      case 'slab': return 'var(--font-family-slab)';
      case 'dyslexic': return 'var(--font-family-dyslexic)';
      default: return 'var(--font-family-sans)';
    }
  }

  // ==========================================
  // Sync Engine Event Bindings (Yjs & Awareness)
  // ==========================================
  function setupSyncEngineBindings() {
    const sync = window.syncEngine;

    // 1. Links update from Yjs
    sync.onLinksUpdate = (links) => {
      currentLinks = links || [];
      renderLinks();
      updateStats();
    };

    // 2. Notes update from Yjs
    sync.onEncryptedNoteUpdate = async (pageId) => {
      if (pageId !== activeNotePageId || isPageLocked(pageId)) return;
      const text = await readEncryptedPage(pageId);
      if (pageId !== activeNotePageId || paperTextarea.value === text) return;
      const start = paperTextarea.selectionStart;
      const end = paperTextarea.selectionEnd;
      const isFocused = (document.activeElement === paperTextarea);
      paperTextarea.value = text;
      if (isFocused) {
        try { paperTextarea.setSelectionRange(start, end); } catch (e) {}
      }
      updateTextStats(text);
      if (noteEditorMode === 'preview') renderMarkdownPreview(text);
    };

    sync.onNotesUpdate = (text, pageId) => {
      if (pageId === activeNotePageId && !isEncryptedPage(pageId)) {
        if (isPageLocked(pageId)) {
          // Do not leak notes into textarea when page is locked on this device
          return;
        }
        if (paperTextarea.value !== text) {
          const start = paperTextarea.selectionStart;
          const end = paperTextarea.selectionEnd;
          const isFocused = (document.activeElement === paperTextarea);

          paperTextarea.value = text || '';

          if (isFocused && start !== null && end !== null) {
            try { paperTextarea.setSelectionRange(start, end); } catch (e) {}
          }
        }
        updateTextStats(paperTextarea.value);
        if (noteEditorMode === 'preview') {
          renderMarkdownPreview(paperTextarea.value);
        }
        updateAuthorBackdrop();
        renderRemoteCursors();
      }
    };

    // 3. Pages metadata update from Yjs
    sync.onPagesMetaUpdate = (pagesMeta, activeId) => {
      if (activeId && pagesMeta.some(p => p.id === activeId)) {
        activeNotePageId = activeId;
      } else if (!pagesMeta.some(p => p.id === activeNotePageId)) {
        activeNotePageId = pagesMeta[0] ? pagesMeta[0].id : 'p_main';
      }
      renderNotePagesTabs(pagesMeta);

      const activePage = pagesMeta.find(p => p && p.id === activeNotePageId);
      if (activePage && activePage.isLocked && isPageLocked(activeNotePageId)) {
        switchNotePage(activeNotePageId);
      }
    };

    // 4. Awareness Peers & Live Typing
    sync.onPeersUpdate = ({ count, peers, currentDevice, typingUsers }) => {
      // Status text
      if (count > 1) {
        const otherPeers = peers.filter(p => !p.isSelf);
        const osList = Array.from(new Set(peers.map(p => p.os))).join(' & ');
        syncStatusText.textContent = `${count} devices online (${osList})`;
      } else {
        syncStatusText.textContent = '1 device online';
      }
      syncStatusDot.className = 'status-dot connected';

      // Live typing indicator
      if (typingUsers && typingUsers.length > 0) {
        const names = typingUsers.slice(0, 2).join(', ') + (typingUsers.length > 2 ? ` +${typingUsers.length - 2}` : '');
        typingText.textContent = `${names} typing...`;
        typingIndicator.style.display = 'inline-flex';
      } else {
        typingIndicator.style.display = 'none';
      }

      // Active peers avatar pills
      renderPeerAvatars(peers);
      renderPopoverPeers(peers, count);
    };

    // Media banner: only devices paired with "Connect a device" can exchange files,
    // so it counts the private channel, not everyone on the site.
    const renderPairedBadge = (count) => {
      const p2pBadgeText = document.getElementById('p2p-badge-text');
      const p2pDot = document.getElementById('p2p-dot');
      if (!p2pBadgeText || !p2pDot) return;
      if (count >= 2) {
        p2pDot.className = 'p2p-dot ready';
        p2pBadgeText.textContent = `${count} paired devices online`;
      } else {
        p2pDot.className = 'p2p-dot';
        p2pBadgeText.textContent = 'Waiting for a paired device…';
      }
    };
    sync.onPairedPeersUpdate = renderPairedBadge;
    renderPairedBadge(sync.getPairedPeerCount());

    // 5. Remote Cursors
    sync.onRemoteCursorsUpdate = (cursors) => {
      renderRemoteCursors(cursors);
    };

    // 6. Status & Connection updates
    sync.onStatusUpdate = ({ status, broker, lastSyncedAt }) => {
      if (status === 'connected') {
        syncStatusDot.className = 'status-dot connected';
        popoverHealthVal.textContent = 'CRDT Active (Synced)';
        popoverHealthVal.className = 'popover-value status-online-text';
      } else if (status === 'connecting') {
        syncStatusDot.className = 'status-dot syncing';
        popoverHealthVal.textContent = 'Connecting...';
        popoverHealthVal.className = 'popover-value status-syncing-text';
      } else {
        syncStatusDot.className = 'status-dot';
        popoverHealthVal.textContent = 'Offline (Local Only)';
        popoverHealthVal.className = 'popover-value status-offline-text';
      }

      if (broker) popoverBrokerVal.textContent = broker;
      if (lastSyncedAt) {
        popoverTimeVal.textContent = formatTimestamp(lastSyncedAt);
      }
    };

    // 7. Attachments updates
    sync.onAttachmentsUpdate = async () => {
      await loadAttachments(false);
    };

    sync.onAttachmentDataReceived = async (fullItem) => {
      await loadAttachments(false);
      showToast(`Pristine media "${fullItem.name}" synced!`);
      const matched = currentAttachments.find(a => a.id === fullItem.id);
      if (matched && matched.autoDownloadWhenReady) {
        matched.autoDownloadWhenReady = false;
        downloadAttachment(fullItem);
      }
    };

    let progressStallTimer = null;
    sync.onTransferProgress = ({ attachmentId, name, percent, type, mode }) => {
      if (transferProgressContainer && transferProgressFill && transferProgressText) {
        transferProgressContainer.style.display = 'flex';
        transferProgressFill.style.width = `${percent}%`;
        const prefix = mode === 'p2p' ? '⚡ Direct P2P' : 'Cloud';
        transferProgressText.textContent = `${prefix} ${type === 'upload' ? 'Sending' : 'Downloading'} "${name}": ${percent}%`;
        clearTimeout(progressStallTimer);
        if (percent >= 100) {
          setTimeout(() => {
            if (transferProgressContainer) transferProgressContainer.style.display = 'none';
          }, 1500);
        } else {
          // If transfer stalls for more than 10 seconds, auto-hide progress bar
          progressStallTimer = setTimeout(() => {
            if (transferProgressContainer) transferProgressContainer.style.display = 'none';
          }, 10000);
        }
      }
    };

    // Initialize engine
    sync.init();
  }

  // ==========================================
  // URL Sanitization & Link Cleaning (Fix 1.5)
  // ==========================================
  const TRACKING_PARAMS = new Set([
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id',
    'fbclid', 'gclid', 'si', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi',
    'ref', 'ref_src', 'yclid', 'zanpid', 's_kwcid'
  ]);

  function cleanAndSanitizeUrl(raw) {
    if (!raw) return null;
    let urlStr = raw.trim();

    // Check dangerous schemes
    if (/^(javascript|vbscript|data):/i.test(urlStr)) {
      return null;
    }

    if (!/^https?:\/\//i.test(urlStr)) {
      urlStr = 'https://' + urlStr;
    }

    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }

      // Strip invasive tracking params while preserving functional ones
      const searchParams = new URLSearchParams(parsed.search);
      let modified = false;
      for (const key of Array.from(searchParams.keys())) {
        if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
          searchParams.delete(key);
          modified = true;
        }
      }

      if (modified) {
        parsed.search = searchParams.toString();
      }

      const domain = parsed.hostname.replace(/^www\./i, '');
      return {
        url: parsed.href,
        domain: domain,
        protocol: parsed.protocol
      };
    } catch (e) {
      return null;
    }
  }

  function isLikelyUrl(text) {
    if (!text || typeof text !== 'string') return false;
    const trimmed = text.trim();
    if (trimmed.includes(' ') && !/^https?:\/\//i.test(trimmed)) {
      return false; // Plain sentences like "hello world" are rejected
    }
    return /(https?:\/\/[^\s]+)/i.test(trimmed) || (trimmed.includes('.') && trimmed.length > 3 && !trimmed.includes(' '));
  }

  // Links inside any text, without the punctuation that follows them in a sentence
  function extractUrls(text) {
    return ((text || '').match(/(?:https?:\/\/|\bwww\.)[^\s<>"]+/gi) || []).map((url) => {
      let clean = url.replace(/[.,;:!?'\]}]+$/, '');
      while (clean.endsWith(')') && clean.split(')').length > clean.split('(').length) {
        clean = clean.slice(0, -1).replace(/[.,;:!?'\]}]+$/, '');
      }
      return clean;
    });
  }

  // This site's own #room= links hold the key to someone's private media
  function isPairingLink(url) {
    try {
      const parsed = new URL(url);
      return parsed.host === window.location.host && parsed.pathname === window.location.pathname &&
        /[#?&]room=/.test(parsed.search + parsed.hash);
    } catch (e) {
      return false;
    }
  }

  function extractTags(text) {
    if (!text) return [];
    const matches = text.match(/#([a-zA-Z0-9_\-]+)/g);
    if (!matches) return [];
    return Array.from(new Set(matches.map(m => m.toLowerCase())));
  }

  // ==========================================
  // Rich Link Preview & Title Metadata Fetcher
  // ==========================================
  async function fetchLinkMetadata(linkItem) {
    if (linkItem.preview && linkItem.preview.title) return;

    try {
      // Use noembed oEmbed proxy (safe, zero credentials, returns titles & thumbs for YouTube, Vimeo, Reddit, Twitter, etc.)
      const noembedUrl = `https://noembed.com/embed?url=${encodeURIComponent(linkItem.url)}`;
      const res = await fetch(noembedUrl, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data = await res.json();
        if (data && (data.title || data.thumbnail_url)) {
          const preview = {
            title: data.title ? data.title.substring(0, 160) : '',
            author: data.author_name || '',
            thumbnail: data.thumbnail_url || ''
          };
          window.syncEngine.updateLink(linkItem.id, { preview: preview });
        }
      }
    } catch (e) {
      // Quiet fallback to URL display
    }
  }

  // ==========================================
  // Links Rendering & Actions
  // ==========================================
  function renderLinks() {
    if (!linkCardsContainer) return;
    const target = {children: [], appendChild(node) { this.children.push(node); }};
    pruneCards(linkCardCache, currentLinks);

    const linkListView = document.getElementById('link-list-view');
    if (linkListView) linkListView.classList.toggle('is-empty', currentLinks.length === 0);

    // 1. Filter links
    let filtered = [...currentLinks];

    if (activeLinkFilter === 'unread') {
      filtered = filtered.filter(l => !l.opened);
    } else if (activeLinkFilter === 'visited') {
      filtered = filtered.filter(l => !!l.opened);
    } else if (activeLinkFilter === 'pinned') {
      filtered = filtered.filter(l => !!l.pinned);
    }

    if (activeTagFilter) {
      filtered = filtered.filter(l => {
        const tags = l.tags || extractTags(l.note);
        return tags.includes(activeTagFilter);
      });
    }

    if (linkSearchQuery) {
      const q = linkSearchQuery.toLowerCase();
      filtered = filtered.filter(l => {
        const title = (l.preview && l.preview.title) ? l.preview.title.toLowerCase() : '';
        const note = (l.note || '').toLowerCase();
        const url = (l.url || '').toLowerCase();
        const domain = (l.domain || '').toLowerCase();
        return title.includes(q) || note.includes(q) || url.includes(q) || domain.includes(q);
      });
    }

    // 2. Sort pinned items to the top if not in drag mode
    filtered.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0));

    // 3. Render Empty state or cards
    if (filtered.length === 0) {
      emptyLinksPlaceholder.style.display = 'flex';
      linkCardsContainer.style.display = 'none';
    } else {
      emptyLinksPlaceholder.style.display = 'none';
      linkCardsContainer.style.display = 'flex';

      if (isGroupingByDay) {
        renderGroupedLinks(filtered, target);
      } else {
        filtered.forEach(item => {
          const card = cachedCard(linkCardCache, item, createLinkCardElement);
          target.appendChild(card);
        });
      }
    }

    // 4. Update Header Counts
    const count = currentLinks.length;
    linkCountBadge.textContent = count;
    linkListTitleCount.textContent = count > 0 ? `(${count})` : '';

    reconcileChildren(linkCardsContainer, Array.from(target.children));
    renderActiveTagsList();
  }

  function renderGroupedLinks(links, target) {
    const groups = {
      'Today': [],
      'Yesterday': [],
      'Earlier This Week': [],
      'Older': []
    };

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const yesterdayStart = todayStart - 86400000;
    const weekStart = todayStart - 86400000 * 6;

    links.forEach(l => {
      const ts = l.timestamp || 0;
      if (ts >= todayStart) {
        groups['Today'].push(l);
      } else if (ts >= yesterdayStart) {
        groups['Yesterday'].push(l);
      } else if (ts >= weekStart) {
        groups['Earlier This Week'].push(l);
      } else {
        groups['Older'].push(l);
      }
    });

    for (const [groupName, items] of Object.entries(groups)) {
      if (items.length > 0) {
        const header = document.createElement('div');
        header.className = 'link-group-header';
        header.innerHTML = `<span>${groupName}</span> <span class="group-count">(${items.length})</span>`;
        target.appendChild(header);

        items.forEach(item => {
          const card = cachedCard(linkCardCache, item, createLinkCardElement);
          target.appendChild(card);
        });
      }
    }
  }

  function renderActiveTagsList() {
    if (!activeTagsBar) return;
    const allTags = new Set();
    currentLinks.forEach(l => {
      const tags = l.tags || extractTags(l.note);
      tags.forEach(t => allTags.add(t));
    });

    if (allTags.size === 0 && !activeTagFilter) {
      activeTagsBar.style.display = 'none';
      return;
    }

    activeTagsBar.style.display = 'flex';
    activeTagsBar.innerHTML = '';

    const label = document.createElement('span');
    label.className = 'tags-bar-label';
    label.textContent = 'Tags:';
    activeTagsBar.appendChild(label);

    allTags.forEach(tag => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tag-pill ${activeTagFilter === tag ? 'active' : ''}`;
      btn.textContent = tag;
      btn.addEventListener('click', () => {
        activeTagFilter = (activeTagFilter === tag) ? null : tag;
        renderLinks();
      });
      activeTagsBar.appendChild(btn);
    });

    if (activeTagFilter) {
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'tag-pill tag-clear';
      clearBtn.textContent = 'Clear Filter ✕';
      clearBtn.addEventListener('click', () => {
        activeTagFilter = null;
        renderLinks();
      });
      activeTagsBar.appendChild(clearBtn);
    }
  }

  function resolveLinkUploader(item) {
    const selfDevice = window.syncEngine ? window.syncEngine.deviceInfo : null;
    const selfUser = (window.AuthIdentity && window.AuthIdentity.currentUser) || null;
    const isSelf = !!((item.uploaderId && selfDevice && item.uploaderId === selfDevice.id) ||
                      (item.uploaderTag && selfUser && item.uploaderTag === selfUser.tag) ||
                      (item.addedBy && selfDevice && item.addedBy === selfDevice.name) ||
                      (item.addedBy && selfUser && item.addedBy === selfUser.username));

    // Color resolution
    let color = item.uploaderColor;
    if (!color && isSelf) {
      color = (selfUser && selfUser.color) || (selfDevice && selfDevice.color);
    }
    // Check active awareness states
    if (!color && window.syncEngine && window.syncEngine.awareness) {
      const states = window.syncEngine.awareness.getStates();
      for (const [, state] of states.entries()) {
        if (state && state.user) {
          if ((item.uploaderId && state.user.id === item.uploaderId) ||
              (item.addedBy && state.user.name === item.addedBy) ||
              (item.uploaderTag && state.user.tag === item.uploaderTag)) {
            color = state.user.color;
            break;
          }
        }
      }
    }
    // Deterministic fallback color from palette based on uploader name/tag
    if (!color) {
      const colors = ['#10b981', '#0ea5e9', '#8b5cf6', '#f59e0b', '#ec4899', '#06b6d4', '#14b8a6', '#6366f1'];
      const str = item.uploaderName || item.addedBy || item.uploaderTag || 'User';
      let hash = 0;
      for (let i = 0; i < str.length; i++) hash = (hash << 5) - hash + str.charCodeAt(i);
      color = colors[Math.abs(hash) % colors.length];
    }

    const name = item.uploaderName || item.addedBy || (isSelf && selfUser ? selfUser.username : 'User');
    const tag = item.uploaderTag || (isSelf && selfUser ? selfUser.tag : `@${name}`);
    const os = item.uploaderOs || (isSelf && selfDevice ? selfDevice.os : 'Device');

    return {
      name,
      tag,
      color,
      os,
      isSelf,
      initial: (name[0] || 'U').toUpperCase()
    };
  }

  function createLinkCardElement(item) {
    const card = document.createElement('div');
    card.className = `link-card ${item.opened ? 'opened' : ''} ${item.pinned ? 'pinned' : ''}`;
    card.dataset.id = item.id;
    card.setAttribute('draggable', isReadOnlyMode ? 'false' : 'true');

    const uploader = resolveLinkUploader(item);
    const bgTint = hexToRgba(uploader.color, 0.12);
    const borderTint = hexToRgba(uploader.color, 0.35);
    const shadowTint = hexToRgba(uploader.color, 0.22);
    card.style.setProperty('--uploader-color', uploader.color);
    card.style.setProperty('--uploader-tint', bgTint);
    card.style.setProperty('--uploader-border', borderTint);
    card.style.setProperty('--uploader-shadow', shadowTint);

    const faviconUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(item.domain)}&sz=32`;
    const formattedTime = formatTimestamp(item.timestamp);
    const badgeClass = getDomainBadgeClass(item.domain);
    const tags = item.tags || extractTags(item.note);

    let tagsHtml = '';
    if (tags.length > 0) {
      tagsHtml = `<div class="card-tags-row">` + tags.map(t => `<span class="card-tag" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</span>`).join('') + `</div>`;
    }

    let previewHtml = '';
    if (item.preview && item.preview.title) {
      previewHtml = `
        <div class="card-rich-preview">
          ${item.preview.thumbnail ? `<img src="${escapeHtml(item.preview.thumbnail)}" class="preview-thumb" alt="" loading="lazy" />` : ''}
          <div class="preview-info">
            <span class="preview-title">${escapeHtml(item.preview.title)}</span>
            ${item.preview.author ? `<span class="preview-author">${escapeHtml(item.preview.author)}</span>` : ''}
          </div>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="card-drag-handle" title="Drag to reorder">${ICONS.drag}</div>
      <div class="link-card-left">
        <label class="custom-checkbox-wrapper" title="Mark as read/visited">
          <input type="checkbox" class="link-checkbox" ${item.opened ? 'checked' : ''} ${isReadOnlyMode ? 'disabled' : ''} />
          <span class="check-tick"></span>
        </label>
        <div class="link-favicon-wrap">
          <img class="link-favicon" src="${faviconUrl}" alt="" />
        </div>
        <div class="link-details">
          <div class="link-badge-row">
            ${item.pinned ? `<span class="domain-badge badge-pinned" title="Pinned link">${ICONS.pinFilled} Pinned</span>` : ''}
            <span class="domain-badge ${badgeClass}">${escapeHtml(item.domain)}</span>
            <span class="link-time">${formattedTime}</span>
            <div class="link-uploader-badge-wrap">
              <span 
                class="domain-badge badge-link-uploader" 
                title="Uploaded by ${escapeHtml(uploader.name)} (${escapeHtml(uploader.tag)}) on ${escapeHtml(uploader.os)}"
                tabindex="0"
                role="button"
                aria-label="Uploaded by ${escapeHtml(uploader.name)}"
              >
                <span class="uploader-avatar-dot" style="background-color: ${safeColor(uploader.color)};"></span>
                <svg class="icon uploader-badge-icon" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
                <span class="uploader-badge-name">${escapeHtml(uploader.name)}</span>
                ${uploader.isSelf ? '<span class="uploader-self-tag">(You)</span>' : ''}
              </span>
              <div class="link-uploader-hover-card" role="tooltip">
                <div class="hover-card-header">
                  <div class="hover-card-avatar" style="background-color: ${safeColor(uploader.color)};">
                    ${uploader.initial}
                  </div>
                  <div class="hover-card-user">
                    <div class="hover-card-name-row">
                      <span class="hover-card-name">${escapeHtml(uploader.name)}</span>
                      ${uploader.isSelf ? '<span class="hover-card-badge-self">You</span>' : ''}
                    </div>
                    <span class="hover-card-tag">${escapeHtml(uploader.tag)}</span>
                  </div>
                </div>
                <div class="hover-card-body">
                  <div class="hover-card-info-row">
                    <svg class="icon" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                    <span>Uploaded this link</span>
                  </div>
                  <div class="hover-card-info-row">
                    <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
                    <span>${formattedTime}</span>
                  </div>
                  <div class="hover-card-info-row">
                    <svg class="icon" viewBox="0 0 24 24"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
                    <span>Device: ${escapeHtml(uploader.os)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
          ${previewHtml}
          <a class="link-url-text" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(item.url)}">
            ${escapeHtml(item.url)}
          </a>
          <input 
            type="text" 
            class="link-note-input" 
            placeholder="+ Add a note or #tag..." 
            value="${escapeHtml(item.note || '')}" 
            ${isReadOnlyMode ? 'readonly' : ''}
            spellcheck="false"
          />
          ${tagsHtml}
        </div>
      </div>
      <div class="link-card-actions">
        <button class="btn-card-action btn-pin ${item.pinned ? 'active' : ''}" title="${item.pinned ? 'Unpin' : 'Pin to top'}">
          ${item.pinned ? ICONS.pinFilled : ICONS.pin}
        </button>
        <button class="btn-card-action open-btn" title="Open in new tab">
          <span>Open</span>
          ${ICONS.externalLink}
        </button>
        <button class="btn-card-action copy-btn" title="Copy URL">
          ${ICONS.copy}
        </button>
        ${!isReadOnlyMode ? `
        <button class="btn-card-action delete-btn" title="Delete link">
          ${ICONS.trash}
        </button>` : ''}
      </div>
    `;

    // Fall back to a globe icon if the favicon can't load (offline, blocked, unknown site).
    // Done in JS because an inline onerror with the SVG markup broke the attribute quoting.
    const faviconImg = card.querySelector('.link-favicon');
    if (faviconImg) {
      faviconImg.addEventListener('error', () => {
        if (faviconImg.parentElement) faviconImg.parentElement.innerHTML = ICONS.globe;
      }, { once: true });
    }

    // Event bindings
    const checkbox = card.querySelector('.link-checkbox');
    checkbox.addEventListener('change', () => {
      window.syncEngine.updateLink(item.id, { opened: checkbox.checked });
    });

    const openBtn = card.querySelector('.open-btn');
    openBtn.addEventListener('click', () => {
      window.open(item.url, '_blank', 'noopener,noreferrer');
      if (!item.opened) {
        window.syncEngine.updateLink(item.id, { opened: true });
      }
    });

    const copyBtn = card.querySelector('.copy-btn');
    copyBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(item.url).then(() => {
        copyBtn.innerHTML = ICONS.check;
        setTimeout(() => { copyBtn.innerHTML = ICONS.copy; }, 1500);
        showToast('Link copied to clipboard');
      });
    });

    const pinBtn = card.querySelector('.btn-pin');
    pinBtn.addEventListener('click', () => {
      window.syncEngine.updateLink(item.id, { pinned: !item.pinned });
      showToast(item.pinned ? 'Unpinned' : 'Pinned to top');
    });

    const deleteBtn = card.querySelector('.delete-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', () => {
        const removed = window.syncEngine.removeLink(item.id);
        showToastWithUndo('Link deleted', () => {
          if (removed) window.syncEngine.addLink(removed);
        });
      });
    }

    const noteInput = card.querySelector('.link-note-input');
    noteInput.addEventListener('change', () => {
      const val = noteInput.value.trim();
      const newTags = extractTags(val);
      window.syncEngine.updateLink(item.id, { note: val, tags: newTags });
    });

    // Tag click
    card.querySelectorAll('.card-tag').forEach(tagEl => {
      tagEl.addEventListener('click', () => {
        activeTagFilter = tagEl.dataset.tag;
        renderLinks();
      });
    });

    // Drag and drop reordering
    card.addEventListener('dragstart', (e) => {
      draggedCardId = item.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
    });

    card.addEventListener('dragend', () => {
      draggedCardId = null;
      card.classList.remove('dragging');
    });

    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    });

    card.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!draggedCardId || draggedCardId === item.id) return;
      const allLinks = window.syncEngine.getLinks();
      const fromIdx = allLinks.findIndex(l => l.id === draggedCardId);
      const toIdx = allLinks.findIndex(l => l.id === item.id);
      if (fromIdx !== -1 && toIdx !== -1) {
        window.syncEngine.reorderLinks(fromIdx, toIdx);
      }
    });

    // Lazy load rich metadata preview in background
    if (!item.preview) {
      setTimeout(() => fetchLinkMetadata(item), 100);
    }

    return card;
  }

  function getDomainBadgeClass(domain) {
    const d = (domain || '').toLowerCase();
    if (d.includes('github')) return 'badge-github';
    if (d.includes('youtube') || d.includes('youtu.be')) return 'badge-youtube';
    if (d.includes('google') || d.includes('docs') || d.includes('drive')) return 'badge-google';
    if (d.includes('twitter') || d.includes('x.com')) return 'badge-twitter';
    if (d.includes('reddit')) return 'badge-reddit';
    return '';
  }

  // ==========================================
  // Note Pages & Collaborative Notepad
  // ==========================================
  async function switchNotePage(pageId) {
    if (!pageId) return;
    activeNotePageId = pageId;
    // Skip if the engine is already on this page: setActivePage re-notifies page
    // metadata listeners, which call back into switchNotePage (infinite recursion).
    if (window.syncEngine && window.syncEngine.activePageId !== pageId) {
      window.syncEngine.setActivePage(pageId);
    }

    const meta = window.syncEngine ? window.syncEngine.getPagesMeta() : [{ id: pageId, title: 'Main Notes' }];
    const page = meta.find(p => p && p.id === pageId);

    const isLocked = !!(page && page.isLocked);
    let isUnlocked = false;

    if (isLocked) {
      isUnlocked = await isPageUnlockedAsync(pageId);
    }

    if (isLocked && !isUnlocked) {
      // Locked page active on this device
      if (pageLockedScreen) {
        pageLockedScreen.style.display = 'flex';
        if (lockedScreenPageTitle) lockedScreenPageTitle.textContent = page.title || 'Protected Page';
        if (inputUnlockKey) inputUnlockKey.value = '';
        if (lockedErrorMsg) lockedErrorMsg.style.display = 'none';
      }
      if (notepadEditorWrap) notepadEditorWrap.style.display = 'none';
      if (paperMarkdownPreview) paperMarkdownPreview.style.display = 'none';
      if (pageLockStatusPill) pageLockStatusPill.style.display = 'none';
      paperTextarea.value = '';
      statWordCount.textContent = '🔒 Locked';
      statCharCount.textContent = '🔒 Locked';
      if (authorHighlightsBackdrop) authorHighlightsBackdrop.innerHTML = '';
      if (remoteCursorsLayer) remoteCursorsLayer.innerHTML = '';
      renderNotePagesTabs(meta);
      return;
    }

    // Normal or unlocked page
    if (pageLockedScreen) pageLockedScreen.style.display = 'none';
    if (notepadEditorWrap) notepadEditorWrap.style.display = (noteEditorMode === 'edit') ? 'block' : 'none';
    if (paperMarkdownPreview) paperMarkdownPreview.style.display = (noteEditorMode === 'preview') ? 'block' : 'none';

    if (pageLockStatusPill) {
      pageLockStatusPill.style.display = isLocked ? 'inline-flex' : 'none';
    }

    const currentText = (isLocked && isEncryptedPage(pageId))
      ? await readEncryptedPage(pageId)
      : ((window.syncEngine ? window.syncEngine.getNoteText(pageId) : '') || '');
    if (activeNotePageId !== pageId) return; // user switched pages while decrypting
    paperTextarea.value = currentText;
    updateTextStats(currentText);
    if (noteEditorMode === 'preview') {
      renderMarkdownPreview(currentText);
    }
    updateAuthorBackdrop();
    renderRemoteCursors();
    renderNotePagesTabs(meta);
  }

  function renderNotePagesTabs(pagesMeta) {
    if (!notesPagesTabs) return;
    notesPagesTabs.innerHTML = '';

    pagesMeta.forEach(page => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `note-page-tab ${page.id === activeNotePageId ? 'active' : ''}`;
      
      let lockIconHtml = '';
      if (page.isLocked) {
        const unlocked = !isPageLocked(page.id);
        lockIconHtml = unlocked 
          ? `<span class="tab-lock-icon tab-unlocked" title="Protected Page (Unlocked)">🔓</span>` 
          : `<span class="tab-lock-icon" title="Protected Page (Locked)">🔒</span>`;
      }

      btn.innerHTML = `
        ${lockIconHtml}
        <span class="note-page-title">${escapeHtml(page.title)}</span>
        ${pagesMeta.length > 1 && !isReadOnlyMode ? `<span class="note-page-close" title="Delete page">×</span>` : ''}
      `;

      btn.addEventListener('click', (e) => {
        if (e.target.classList.contains('note-page-close')) {
          e.stopPropagation();
          if (page.isLocked && isPageLocked(page.id)) {
            showToast('Please unlock this protected page before deleting it.');
            return;
          }
          if (confirm(`Delete page "${page.title}"?`)) {
            window.syncEngine.deletePage(page.id);
            unlockedPageKeys.delete(page.id);
            try { sessionStorage.removeItem(`ringo_page_key_${page.id}`); } catch (err) {}
            const remaining = window.syncEngine.getPagesMeta();
            if (activeNotePageId === page.id && remaining.length > 0) {
              switchNotePage(remaining[0].id);
            } else {
              renderNotePagesTabs(remaining);
            }
          }
          return;
        }
        switchNotePage(page.id);
      });

      // Double click to rename
      if (!isReadOnlyMode) {
        btn.addEventListener('dblclick', () => {
          if (page.isLocked && isPageLocked(page.id)) {
            showToast('Please unlock this protected page before renaming it.');
            return;
          }
          const newTitle = prompt('Rename notebook page:', page.title);
          if (newTitle && newTitle.trim()) {
            window.syncEngine.renamePage(page.id, newTitle.trim());
          }
        });
      }

      notesPagesTabs.appendChild(btn);
    });
  }

  function hexToRgba(hex, alpha = 0.15) {
    if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return `rgba(16, 185, 129, ${alpha})`;
    let c = hex.replace('#', '');
    if (c.length === 3) c = c.split('').map(x => x + x).join('');
    const num = parseInt(c, 16);
    if (isNaN(num)) return `rgba(16, 185, 129, ${alpha})`;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function updateAuthorHighlightsUI() {
    if (!btnToggleAuthorHighlights) return;
    if (authorHighlightsEnabled) {
      btnToggleAuthorHighlights.classList.add('active');
      btnToggleAuthorHighlights.setAttribute('title', 'Author highlights: On (click to turn off)');
    } else {
      btnToggleAuthorHighlights.classList.remove('active');
      btnToggleAuthorHighlights.setAttribute('title', 'Author highlights: Off (click to turn on)');
    }
    if (authorHighlightsToggleText) {
      authorHighlightsToggleText.textContent = 'Authors';
    }
  }

  function updateAuthorBackdrop() {
    if (!authorHighlightsBackdrop) return;
    if (!document.body.classList.contains('view-notepad') && !document.body.classList.contains('view-split')) return;
    if (!authorHighlightsEnabled) {
      authorHighlightsBackdrop.innerHTML = '';
      return;
    }
    const delta = window.syncEngine ? window.syncEngine.getNoteDelta(activeNotePageId) : [];
    const text = paperTextarea ? paperTextarea.value : '';
    if (!text) {
      authorHighlightsBackdrop.innerHTML = '';
      return;
    }

    if (!delta || delta.length === 0) {
      const curUser = (window.AuthIdentity && window.AuthIdentity.currentUser) || {
        color: '#10b981',
        tag: '@User#0000',
        username: 'User'
      };
      const curColor = safeColor(curUser.color);
      const bgTint = hexToRgba(curColor, 0.16);
      const borderTint = hexToRgba(curColor, 0.45);
      let html = `<mark class="author-mark" style="--author-color: ${curColor}; --author-tint: ${bgTint}; --author-border: ${borderTint};" title="Written by ${escapeHtml(curUser.tag)}">${escapeHtml(text)}</mark>`;
      if (text.endsWith('\n')) html += '<br>&nbsp;';
      patchAuthorMarkup(html);
      authorHighlightsBackdrop.scrollTop = paperTextarea.scrollTop;
      authorHighlightsBackdrop.scrollLeft = paperTextarea.scrollLeft;
      return;
    }

    let html = '';
    for (const op of delta) {
      if (typeof op.insert !== 'string' || !op.insert) continue;
      const authorColor = safeColor(op.attributes?.authorColor || (window.AuthIdentity && window.AuthIdentity.currentUser ? window.AuthIdentity.currentUser.color : '#10b981'));
      const authorTag = op.attributes?.author || (window.AuthIdentity && window.AuthIdentity.currentUser ? window.AuthIdentity.currentUser.tag : '@User#0000');
      const bgTint = hexToRgba(authorColor, 0.16);
      const borderTint = hexToRgba(authorColor, 0.45);
      const chunkHtml = escapeHtml(op.insert);
      html += `<mark class="author-mark" style="--author-color: ${authorColor}; --author-tint: ${bgTint}; --author-border: ${borderTint};" title="Written by ${escapeHtml(authorTag)}">${chunkHtml}</mark>`;
    }
    if (text.endsWith('\n')) html += '<br>&nbsp;';
    patchAuthorMarkup(html);
    authorHighlightsBackdrop.scrollTop = paperTextarea.scrollTop;
    authorHighlightsBackdrop.scrollLeft = paperTextarea.scrollLeft;
  }

  function renderMarkdownPreview(markdownText) {
    if (!paperMarkdownPreview) return;
    const delta = window.syncEngine ? window.syncEngine.getNoteDelta(activeNotePageId) : [];
    paperMarkdownPreview.innerHTML = parseMarkdownToHtml(markdownText, delta);
  }

  function parseMarkdownToHtml(src, delta = []) {
    if (!src) return '<p style="color:var(--text-subtle);">Nothing in this notebook page yet. Switch to Edit mode to write notes.</p>';

    // Build author line map from delta
    const lineAuthors = [];
    const defaultAuthor = (window.AuthIdentity && window.AuthIdentity.currentUser) || {
      tag: '@User#0000',
      color: '#10b981',
      username: 'User'
    };

    if (delta && delta.length > 0) {
      let currentLine = 0;
      for (const op of delta) {
        if (typeof op.insert !== 'string') continue;
        const opTag = op.attributes?.author || defaultAuthor.tag;
        const opColor = op.attributes?.authorColor || defaultAuthor.color;
        const parts = op.insert.split('\n');
        for (let i = 0; i < parts.length; i++) {
          if (!lineAuthors[currentLine]) {
            lineAuthors[currentLine] = { tag: opTag, color: opColor };
          }
          if (i < parts.length - 1) {
            currentLine++;
          }
        }
      }
    }

    let escaped = escapeHtml(src);

    // Code blocks
    escaped = escaped.replace(/```([a-zA-Z0-9]*)\n([\s\S]*?)```/g, (match, lang, code) => {
      return `<pre class="md-code-block"><code>${code}</code></pre>`;
    });

    // Inline code
    escaped = escaped.replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>');

    // Headings
    escaped = escaped.replace(/^### (.*$)/gim, '<h3 class="md-h3">$1</h3>');
    escaped = escaped.replace(/^## (.*$)/gim, '<h2 class="md-h2">$1</h2>');
    escaped = escaped.replace(/^# (.*$)/gim, '<h1 class="md-h1">$1</h1>');

    // Blockquotes
    escaped = escaped.replace(/^\> (.*$)/gim, '<blockquote class="md-quote">$1</blockquote>');

    // Horizontal Rules
    escaped = escaped.replace(/^---$/gim, '<hr class="md-hr" />');

    // Checklists
    escaped = escaped.replace(/^- \[x\] (.*$)/gim, '<li class="md-task-item checked"><input type="checkbox" checked disabled> <span>$1</span></li>');
    escaped = escaped.replace(/^- \[ \] (.*$)/gim, '<li class="md-task-item"><input type="checkbox" disabled> <span>$1</span></li>');

    // Unordered lists
    escaped = escaped.replace(/^- (.*$)/gim, '<li class="md-list-item">$1</li>');

    // Bold & Italics
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');
    escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // Auto-link URLs
    escaped = escaped.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer" class="md-link">$1</a>');

    // Paragraph breaks
    escaped = escaped.replace(/\n\n+/g, '</p><p>');
    escaped = `<p>${escaped}</p>`;

    // If author highlights enabled, wrap top-level paragraphs and blocks with light author styling
    if (authorHighlightsEnabled) {
      let blockIdx = 0;
      escaped = escaped.replace(/<(p|h1|h2|h3|blockquote|pre)([^>]*)>([\s\S]*?)<\/\1>/gi, (match, tag, attrs, inner) => {
        const author = lineAuthors[blockIdx] || defaultAuthor;
        blockIdx++;
        const authorColor = safeColor(author.color);
        const bgTint = hexToRgba(authorColor, 0.12);
        return `<${tag}${attrs} class="md-author-block" style="--author-color:${authorColor};--author-tint:${bgTint};" title="Written by ${escapeHtml(author.tag)}">${inner} <span class="md-author-badge" style="background:${authorColor};">${escapeHtml(author.tag)}</span></${tag}>`;
      });
    }

    return escaped;
  }

  async function openIdentityModal() {
    if (!identityModal) return;
    const curUser = (window.AuthIdentity && window.AuthIdentity.currentUser) || {
      username: 'User',
      keyId: '0000',
      tag: '@User#0000',
      color: '#10b981'
    };

    if (modalIdentityAvatar) {
      modalIdentityAvatar.textContent = (curUser.username || 'U').charAt(0).toUpperCase();
      modalIdentityAvatar.style.backgroundColor = curUser.color || '#10b981';
    }
    if (modalIdentityTag) modalIdentityTag.textContent = curUser.tag;
    if (modalInputUsername) modalInputUsername.value = curUser.username;

    if (identityQrContainer) {
      identityQrContainer.innerHTML = '<span style="font-size:12px;color:var(--text-subtle);">Generating pairing QR...</span>';
      try {
        const bundle = window.AuthIdentity ? await window.AuthIdentity.exportIdentityBundle() : '';
        const origin = window.location.origin;
        const pathname = window.location.pathname;
        const pairingUrl = `${origin}${pathname}#identity=${encodeURIComponent(bundle)}`;

        await window.loadOptionalLibrary('qrcode');
        if (window.QRCode && window.QRCode.toDataURL) {
          const qrDataUrl = await window.QRCode.toDataURL(pairingUrl, {
            width: 170,
            margin: 2,
            color: { dark: '#0e1e15', light: '#ffffff' }
          });
          identityQrContainer.innerHTML = `<img src="${qrDataUrl}" alt="Pairing QR Code" style="width:170px;height:170px;display:block;" />`;
        } else {
          identityQrContainer.innerHTML = `<div style="font-size:11px;word-break:break-all;color:var(--text-subtle);">${escapeHtml(pairingUrl)}</div>`;
        }
      } catch (e) {
        console.warn('QR error:', e);
        identityQrContainer.innerHTML = '<span style="font-size:12px;color:var(--text-subtle);">Unable to generate QR</span>';
      }
    }

    identityModal.style.display = 'flex';
  }

  function closeIdentityModal() {
    if (identityModal) identityModal.style.display = 'none';
  }

  function updateIdentityUI() {
    const curUser = (window.AuthIdentity && window.AuthIdentity.currentUser) || {
      username: 'User',
      keyId: '0000',
      tag: '@User#0000',
      color: '#10b981'
    };
    if (popoverUserTag) popoverUserTag.textContent = curUser.tag;
    if (popoverUserColorDot) popoverUserColorDot.style.backgroundColor = curUser.color;
    if (statDeviceName) statDeviceName.textContent = curUser.username;
    if (inputMyDeviceName) inputMyDeviceName.value = curUser.username;
  }

  function renderPeerAvatars(peers) {
    if (!activePeersAvatars) return;
    activePeersAvatars.innerHTML = '';

    peers.forEach(peer => {
      const pill = document.createElement('div');
      pill.className = `peer-avatar-pill ${peer.isSelf ? 'self' : ''}`;
      pill.style.borderColor = peer.color;
      pill.title = `${peer.name} (${peer.os})${peer.isSelf ? ' - You' : ''}`;

      const initial = escapeHtml((peer.name || 'D').charAt(0).toUpperCase());
      pill.innerHTML = `
        <span class="peer-dot" style="background-color: ${safeColor(peer.color)};"></span>
        <span class="peer-initial">${initial}</span>
      `;
      activePeersAvatars.appendChild(pill);
    });
  }

  function renderPopoverPeers(peers, count) {
    if (!popoverPeersList || !popoverDeviceCount) return;
    popoverDeviceCount.textContent = count;
    popoverPeersList.innerHTML = '';

    peers.forEach(peer => {
      const item = document.createElement('div');
      item.className = 'popover-peer-item';
      item.innerHTML = `
        <span class="peer-status-dot" style="background-color: ${safeColor(peer.color)};"></span>
        <span class="popover-peer-name">${escapeHtml(peer.name)} ${peer.isSelf ? '(You)' : ''}</span>
        <span class="popover-peer-os">${escapeHtml(peer.os)}</span>
      `;
      popoverPeersList.appendChild(item);
    });
  }

  // ==========================================
  // Collaborative Remote Cursors & Textarea Geometry
  // ==========================================
  let currentRemoteCursors = [];

  function updateLocalCaretColor() {
    if (!paperTextarea) return;
    const curColor = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.color) ||
                     (window.syncEngine && window.syncEngine.deviceColor) || '#10b981';
    paperTextarea.style.caretColor = curColor;
  }

  const cursorMirrors = new Map();
  function prepareCursorMeasurement(key, textarea, position, length = 0) {
    let mirror = cursorMirrors.get(key);
    if (!mirror) {
      mirror = document.createElement('div');
      mirror.setAttribute('aria-hidden', 'true');
      mirror.style.cssText = 'position:absolute;top:-99999px;left:-99999px;visibility:hidden;pointer-events:none;white-space:pre-wrap;word-break:break-word;overflow-wrap:break-word;';
      document.body.appendChild(mirror);
      cursorMirrors.set(key, mirror);
    }
    const computed = frameTextareaStyle;
    for (const property of ['boxSizing', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle',
      'letterSpacing', 'lineHeight', 'textTransform', 'textAlign', 'direction',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'tabSize']) {
      mirror.style[property] = computed[property];
    }
    mirror.style.borderStyle = 'solid';
    mirror.style.width = frameTextareaWidth + 'px';
    const text = textarea.value || '';
    const start = Math.max(0, Math.min(position, text.length));
    const end = Math.max(start, Math.min(start + length, text.length));
    const signature = JSON.stringify([text, start, end]);
    if (mirror._signature !== signature) {
      mirror._signature = signature;
      const before = document.createElement('span');
      before.textContent = text.substring(0, start);
      const marker = document.createElement('span');
      marker.textContent = length ? text.substring(start, end) : (text[start] && text[start] !== '\n' ? text[start] : '\u200b');
      const after = document.createElement('span');
      after.textContent = text.substring(length ? end : start + (text[start] && text[start] !== '\n' ? 1 : 0));
      mirror.replaceChildren(before, marker, after);
    }
    // All mirrors are prepared before any geometry is read.
    return () => {
      const marker = mirror.children[1];
      const borderTop = parseFloat(computed.borderTopWidth) || 0;
      const borderLeft = parseFloat(computed.borderLeftWidth) || 0;
      if (!length) return {
        top: marker.offsetTop + borderTop - textarea.scrollTop,
        left: marker.offsetLeft + borderLeft - textarea.scrollLeft,
        height: marker.offsetHeight || parseFloat(computed.lineHeight) || 24
      };
      const origin = mirror.getBoundingClientRect();
      return Array.from(marker.getClientRects(), rect => ({
        top: rect.top - origin.top + borderTop - textarea.scrollTop,
        left: rect.left - origin.left + borderLeft - textarea.scrollLeft,
        width: rect.width, height: rect.height
      }));
    };
  }

  let cursorFrame = null;
  let frameTextareaStyle = null;
  let frameTextareaWidth = 0;
  function renderRemoteCursors(cursors) {
    if (cursors !== undefined) currentRemoteCursors = cursors || [];
    if (!document.body.classList.contains('view-notepad') && !document.body.classList.contains('view-split')) return;
    if (!currentRemoteCursors.length && !remoteCursorsLayer?.childElementCount) return;
    if (cursorFrame !== null) return;
    cursorFrame = requestAnimationFrame(() => {
      cursorFrame = null;
      frameTextareaStyle = paperTextarea ? window.getComputedStyle(paperTextarea) : null;
      frameTextareaWidth = paperTextarea ? paperTextarea.clientWidth : 0;
      paintRemoteCursors();
      frameTextareaStyle = null;
    });
  }

  function paintRemoteCursors(cursors) {
    if (cursors !== undefined) {
      currentRemoteCursors = cursors || [];
    }

    updateLocalCaretColor();

    if (!remoteCursorsLayer) return;
    const nextCursors = [];

    if (noteEditorMode === 'preview' || !paperTextarea) { remoteCursorsLayer.replaceChildren(); return; }

    const jobs = new Map();
    const usedMirrors = new Set();
    currentRemoteCursors.forEach(c => {
      if (!c?.user || c.cursor?.index == null || (c.cursor.pageId && c.cursor.pageId !== activeNotePageId)) return;
      const key = String(c.clientId);
      usedMirrors.add(key);
      const caret = prepareCursorMeasurement(key, paperTextarea, c.cursor.index);
      let selection = null;
      if (c.cursor.length) {
        const selectionKey = key + ':selection';
        usedMirrors.add(selectionKey);
        selection = prepareCursorMeasurement(selectionKey, paperTextarea,
          Math.min(c.cursor.index, c.cursor.index + c.cursor.length), Math.abs(c.cursor.length));
      }
      jobs.set(c.clientId, {caret, selection});
    });
    for (const [key, mirror] of cursorMirrors) {
      if (!usedMirrors.has(key)) { mirror.remove(); cursorMirrors.delete(key); }
    }
    const viewportHeight = paperTextarea.clientHeight;
    const viewportWidth = paperTextarea.clientWidth;
    const measurements = new Map(Array.from(jobs, ([id, job]) =>
      [id, {coords: job.caret(), rects: job.selection ? job.selection() : []}]));

    currentRemoteCursors.forEach(c => {
      if (!c || !c.user || !c.cursor || c.cursor.index == null) return;
      if (c.cursor.pageId && c.cursor.pageId !== activeNotePageId) return;

      const coords = measurements.get(c.clientId).coords;

      // Render selection boxes if remote user has highlighted text
      if (c.cursor.length && c.cursor.length !== 0) {
        const rects = measurements.get(c.clientId).rects;
        rects.forEach(r => {
          if (r.top < -30 || r.top > viewportHeight + 30) return;
          const selBox = document.createElement('div');
          selBox.className = 'remote-selection-box';
          selBox.style.transform = `translate(${Math.round(r.left)}px, ${Math.round(r.top)}px)`;
          selBox.style.width = `${Math.round(r.width)}px`;
          selBox.style.height = `${Math.round(r.height)}px`;
          selBox.style.backgroundColor = hexToRgba(c.user.color || '#10b981', 0.22);
          nextCursors.push(selBox);
        });
      }

      // Hide cursor if scrolled outside visible viewport
      if (coords.top < -40 || coords.top > viewportHeight + 40) return;

      const userColor = safeColor(c.user.color);
      const initial = escapeHtml(((c.user.name || 'U')[0] || 'U').toUpperCase());
      const safeName = escapeHtml(c.user.name || 'User');
      const safeTag = escapeHtml(c.user.tag || `@${c.user.name || 'User'}`);
      const safeOs = escapeHtml(c.user.os || 'Device');
      const statusText = c.isTyping ? '✍️ Currently typing...' : 'Active in notepad';

      const cursorEl = document.createElement('div');
      cursorEl.className = `remote-cursor ${c.isTyping ? 'is-typing' : ''}`;
      cursorEl.style.transform = `translate(${Math.round(coords.left)}px, ${Math.round(coords.top)}px)`;
      cursorEl.style.setProperty('--user-color', userColor);
      cursorEl.dataset.clientId = c.clientId;

      // Adjust positioning near container edges
      if (coords.top < 32) cursorEl.classList.add('nametag-below');
      if (coords.left > viewportWidth - 150) cursorEl.classList.add('nametag-align-right');

      cursorEl.innerHTML = `
        <div class="remote-cursor-caret" style="height: ${Math.round(coords.height)}px;"></div>
        <div class="remote-cursor-cap" title="${safeName} (${safeTag})"></div>
        <div class="remote-cursor-nametag ${c.isTyping ? 'is-typing' : ''}">
          <span class="nametag-name">${safeName}</span>
          ${c.isTyping ? `
            <span class="nametag-typing-badge">
              <span class="typing-wave"><span></span><span></span><span></span></span>
              typing
            </span>
          ` : ''}
          <div class="nametag-tooltip-card">
            <div class="nametag-tooltip-header">
              <span class="nametag-avatar" style="background-color: ${userColor};">${initial}</span>
              <div class="nametag-user-info">
                <span class="nametag-user-fullname">${safeName}</span>
                <span class="nametag-user-tag">${safeTag}</span>
              </div>
            </div>
            <div class="nametag-tooltip-meta">
              <span class="nametag-os-badge">${safeOs}</span>
              <span class="nametag-status">${statusText}</span>
            </div>
          </div>
        </div>
      `;
      nextCursors.push(cursorEl);
    });
    const previous = Array.from(remoteCursorsLayer.children);
    reconcileChildren(remoteCursorsLayer, nextCursors.map((node, i) =>
      previous[i]?.isEqualNode(node) ? previous[i] : node));
  }

  // ==========================================
  // Attachments Engine & Pristine Media Sync
  // ==========================================
  async function loadAttachments(notify = true) {
    try {
      const stored = await AttachmentDB.getAll();
      currentAttachments = Array.isArray(stored) ? stored.sort((a, b) => b.timestamp - a.timestamp) : [];
      renderAttachments();
      updateAttachmentStats();
    } catch (e) {
      console.warn('[SyncPad] Load attachments error:', e);
    }
  }

  function getFileCategory(type, name) {
    const t = (type || '').toLowerCase();
    const n = (name || '').toLowerCase();

    if (t.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg|ico|bmp|avif|heic|heif|dng)$/i.test(n)) {
      return 'image';
    }
    if (t.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi|ogv)$/i.test(n)) {
      return 'video';
    }
    if (t.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(n)) {
      return 'audio';
    }
    if (t.includes('pdf') || /\.(pdf)$/i.test(n) || t.includes('text') || /\.(txt|md|json|js|html|css|csv|xml|py)$/i.test(n) || t.includes('document') || /\.(docx?|xlsx?|pptx?)$/i.test(n)) {
      return 'document';
    }
    return 'other';
  }

  function formatBytes(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  // Convert iOS HEIC/HEIF photos to standard high-quality JPEG if decodable, ensuring compatibility with PC browsers & Windows Photos
  async function convertHeicToJpegIfPossible(file) {
    const isHeic = /\.(heic|heif)$/i.test(file.name) || (file.type && /image\/(heic|heif)/i.test(file.type));
    if (!isHeic) return file;

    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.src = url;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        setTimeout(() => reject(new Error('HEIC decode timeout')), 5000);
      });
      URL.revokeObjectURL(url);

      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || img.width;
      canvas.height = img.naturalHeight || img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);

      const convertedBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
      if (convertedBlob) {
        const newName = file.name.replace(/\.(heic|heif)$/i, '.jpg');
        return new File([convertedBlob], newName, { type: 'image/jpeg' });
      }
    } catch (err) {
      console.warn('[SyncPad] HEIC conversion skipped or not supported natively:', err);
    }
    return file;
  }

  // Generate lightweight base64 thumbnail for instant preview on all devices
  async function generateThumbnail(fileOrBlob) {
    try {
      const type = (fileOrBlob.type || '').toLowerCase();
      const name = (fileOrBlob.name || '').toLowerCase();
      const isImg = type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(name);
      if (!isImg) return null;

      const url = URL.createObjectURL(fileOrBlob);
      const img = new Image();
      img.src = url;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
        setTimeout(() => reject(new Error('Thumb decode timeout')), 3500);
      });
      URL.revokeObjectURL(url);

      const maxDim = 120;
      let w = img.naturalWidth || img.width || 120;
      let h = img.naturalHeight || img.height || 120;
      if (w > h) {
        if (w > maxDim) {
          h = Math.round((h * maxDim) / w);
          w = maxDim;
        }
      } else {
        if (h > maxDim) {
          w = Math.round((w * maxDim) / h);
          h = maxDim;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, w);
      canvas.height = Math.max(1, h);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.75);
    } catch (e) {
      return null;
    }
  }

  async function handleFiles(fileList) {
    if (isReadOnlyMode) {
      showToast('Read-only mode: uploading files is disabled');
      return;
    }
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);

    const peerCount = (window.syncEngine && window.syncEngine.getPairedPeerCount) ? window.syncEngine.getPairedPeerCount() : 1;
    if (peerCount < 2) {
      showToast('Saved here. It will send once a paired device opens Media.');
    }

    for (const rawFile of files) {
      if (rawFile.size > MAX_FILE_SIZE_BYTES) {
        const sizeMB = (rawFile.size / (1024 * 1024)).toFixed(1);
        showToast(`File "${rawFile.name}" (${sizeMB} MB) exceeds the 500 MB limit.`);
        continue;
      }

      // Convert HEIC if natively decodable (e.g. on iOS Safari)
      const file = await convertHeicToJpegIfPossible(rawFile);
      const thumbData = await generateThumbnail(file);
      const category = getFileCategory(file.type, file.name);

      const uploaderId = (window.syncEngine && window.syncEngine.deviceId) || 'dev_local';
      const uploaderName = (window.syncEngine && window.syncEngine.deviceName) || 'My Device';

      const item = {
        id: 'att_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
        name: file.name,
        type: file.type || 'application/octet-stream',
        category: category,
        size: file.size,
        sizeFormatted: formatBytes(file.size),
        thumbData: thumbData,
        blob: file, // Store pure, uncompressed original Blob!
        timestamp: Date.now(),
        note: '',
        uploaderId: uploaderId,
        uploaderName: uploaderName,
        sourceDeviceId: uploaderId,
        sourceDeviceName: uploaderName
      };

      await AttachmentDB.put(item);
      currentAttachments = currentAttachments.filter(a => a.id !== item.id);
      currentAttachments.unshift(item);
      renderAttachments();
      updateAttachmentStats();

      // Sync manifest entry to peers
      if (window.syncEngine && window.syncEngine.syncAttachmentManifestEntry) {
        window.syncEngine.syncAttachmentManifestEntry(item);
      }

      showToast(`Attached "${file.name}" (${item.sizeFormatted})`);
    }
  }

  function renderAttachments() {
    if (!attachmentsCardsGrid) return;

    pruneCards(attachmentCardCache, currentAttachments);
    const live = new Map(currentAttachments.map(item => [item.id, item.blob]));
    for (const [id, entry] of attachmentUrls) {
      if (live.get(id) !== entry.blob) { URL.revokeObjectURL(entry.url); attachmentUrls.delete(id); }
    }
    const nodes = [];

    let filtered = currentAttachments;
    if (activeAttachmentFilter !== 'all') {
      filtered = filtered.filter(item => item.category === activeAttachmentFilter);
    }
    if (attachmentSearchQuery) {
      const q = attachmentSearchQuery.toLowerCase();
      filtered = filtered.filter(item => 
        item.name.toLowerCase().includes(q) || (item.note && item.note.toLowerCase().includes(q))
      );
    }

    if (filtered.length === 0) {
      if (emptyAttachmentsPlaceholder) emptyAttachmentsPlaceholder.classList.add('active');
    } else {
      if (emptyAttachmentsPlaceholder) emptyAttachmentsPlaceholder.classList.remove('active');
      filtered.forEach(item => {
        const card = cachedCard(attachmentCardCache, item, createAttachmentCard);
        nodes.push(card);
      });
    }

    reconcileChildren(attachmentsCardsGrid, nodes);
    updateAttachmentStats();
  }

  function createAttachmentCard(item) {
    const card = document.createElement('div');
    card.className = 'link-card attachment-item-card';
    card.setAttribute('data-id', item.id);

    const formattedTime = formatTimestamp(item.timestamp);
    const hasFullBlob = !!item.blob;
    let previewUrl = '';
    if (item.blob) {
      try {
        let entry = attachmentUrls.get(item.id);
        if (!entry || entry.blob !== item.blob) {
          if (entry) URL.revokeObjectURL(entry.url);
          entry = {blob: item.blob, url: URL.createObjectURL(item.blob)};
          attachmentUrls.set(item.id, entry);
        }
        previewUrl = entry.url;
      } catch (e) {}
    } else if (item.thumbData) {
      previewUrl = item.thumbData;
    }

    let thumbHtml = '';
    if (item.category === 'image' && previewUrl) {
      thumbHtml = `
        <div class="attachment-thumb-wrap ${!hasFullBlob ? 'thumb-syncing' : ''}" title="${hasFullBlob ? 'Preview original photo' : 'Syncing file from peer...'}">
          <img class="attachment-thumb-img" src="${previewUrl}" alt="${escapeHtml(item.name)}" loading="lazy" />
          ${!hasFullBlob ? `<div class="attachment-thumb-sync-badge" title="Syncing file from peer">⟳</div>` : ''}
        </div>
      `;
    } else if (item.category === 'video' && previewUrl && hasFullBlob) {
      thumbHtml = `
        <div class="attachment-thumb-wrap" title="Play video">
          <video class="attachment-thumb-video" src="${previewUrl}" preload="metadata"></video>
          <div class="attachment-thumb-play-icon">${ICONS.play}</div>
        </div>
      `;
    } else if (item.category === 'audio') {
      thumbHtml = `
        <div class="attachment-thumb-wrap" title="Play audio">
          <div class="attachment-thumb-doc-icon">${ICONS.audio}</div>
        </div>
      `;
    } else {
      thumbHtml = `
        <div class="attachment-thumb-wrap ${!hasFullBlob ? 'thumb-syncing' : ''}" title="${hasFullBlob ? 'Download file' : 'Syncing file from peer...'}">
          <div class="attachment-thumb-doc-icon">${ICONS.file}</div>
          ${!hasFullBlob ? `<div class="attachment-thumb-sync-badge" title="Syncing file from peer">⟳</div>` : ''}
        </div>
      `;
    }

    const badgeClass = item.category === 'image' ? 'badge-image' :
                       item.category === 'video' ? 'badge-video' :
                       item.category === 'audio' ? 'badge-audio' : 'badge-doc';

    const syncStatusBadge = !hasFullBlob ? `<span class="domain-badge badge-syncing">SYNCING</span>` : '';
    const uploaderDisplay = item.uploaderName || item.sourceDeviceName || (item.sourceDeviceId ? `Device (${item.sourceDeviceId.slice(-4)})` : 'Device');
    const uploaderIdDisplay = item.uploaderId || item.sourceDeviceId || '';

    card.innerHTML = `
      <div class="link-card-left">
        ${thumbHtml}
        <div class="link-details">
          <div class="link-badge-row">
            <span class="domain-badge ${badgeClass}">${escapeHtml(item.category.toUpperCase())}</span>
            ${syncStatusBadge}
            <span class="domain-badge badge-uploader" title="Uploaded by: ${escapeHtml(uploaderDisplay)} (Device ID: ${escapeHtml(uploaderIdDisplay)})">
              <svg class="icon uploader-icon" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
              <span>${escapeHtml(uploaderDisplay)}</span>
            </span>
            <span class="attachment-size-text">${escapeHtml(item.sizeFormatted || '')}</span>
            <span class="link-time">${formattedTime}</span>
          </div>
          <span class="attachment-filename-text" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
          <input 
            type="text" 
            class="link-note-input" 
            placeholder="+ Add a caption..." 
            value="${escapeHtml(item.note || '')}" 
            ${isReadOnlyMode ? 'readonly' : ''}
            spellcheck="false"
          />
        </div>
      </div>
      <div class="link-card-actions">
        <button type="button" class="btn-card-action open-btn btn-preview" title="${hasFullBlob ? 'Preview media' : 'Preview / Sync media'}">
          <span>${hasFullBlob ? 'Preview' : 'View'}</span>
          ${ICONS.eye}
        </button>
        <button type="button" class="btn-card-action copy-btn btn-download" title="${hasFullBlob ? 'Download file' : 'Sync & download file from peer'}">
          ${ICONS.download}
        </button>
        ${!isReadOnlyMode ? `
        <button type="button" class="btn-card-action delete-btn btn-delete" title="Delete attachment permanently">
          ${ICONS.trash}
        </button>` : ''}
      </div>
    `;

    // Preview
    const previewTrigger = card.querySelector('.btn-preview');
    const thumbWrap = card.querySelector('.attachment-thumb-wrap');
    const filenameText = card.querySelector('.attachment-filename-text');
    if (previewTrigger) previewTrigger.addEventListener('click', () => openLightbox(item, previewUrl));
    if (thumbWrap) thumbWrap.addEventListener('click', () => openLightbox(item, previewUrl));
    if (filenameText) filenameText.addEventListener('click', () => openLightbox(item, previewUrl));

    // Download
    const downloadBtn = card.querySelector('.btn-download');
    if (downloadBtn) downloadBtn.addEventListener('click', () => downloadAttachment(item, previewUrl));

    // Caption
    const noteInput = card.querySelector('.link-note-input');
    if (noteInput) {
      noteInput.addEventListener('change', async () => {
        item.note = noteInput.value.trim();
        await AttachmentDB.put(item);
        if (window.syncEngine && window.syncEngine.syncAttachmentManifestEntry) {
          window.syncEngine.syncAttachmentManifestEntry(item);
        }
      });
    }

    // Delete
    const deleteBtn = card.querySelector('.btn-delete');
    if (deleteBtn) deleteBtn.addEventListener('click', () => deleteAttachment(item.id));

    return card;
  }

  function openLightbox(item, previewUrl) {
    if (!mediaLightboxModal) return;
    lightboxFilename.textContent = item.name;
    const isReady = !!item.blob;
    const uploaderDisplay = item.uploaderName || item.sourceDeviceName || 'Device';
    const uploaderIdDisplay = item.uploaderId || item.sourceDeviceId || 'local';
    lightboxFilemeta.textContent = `${item.category.toUpperCase()} • ${item.sizeFormatted} • By: ${uploaderDisplay} (${uploaderIdDisplay.slice(0, 10)}) • ${formatTimestamp(item.timestamp)} ${!isReady ? '• Syncing from peer' : ''}`;

    const url = previewUrl || (item.blob ? URL.createObjectURL(item.blob) : '');
    lightboxDownloadBtn.onclick = (e) => {
      e.preventDefault();
      downloadAttachment(item, previewUrl);
    };

    lightboxContentWrap.innerHTML = '';
    if (item.category === 'image' && url) {
      const img = document.createElement('img');
      img.src = url;
      img.alt = item.name;
      lightboxContentWrap.appendChild(img);
      if (!isReady) {
        const syncNotice = document.createElement('div');
        syncNotice.className = 'lightbox-sync-banner';
        syncNotice.innerHTML = `<span>Displaying preview thumbnail. Full file is syncing from your peer device...</span>`;
        lightboxContentWrap.appendChild(syncNotice);
      }
    } else if (item.category === 'video' && url && isReady) {
      const video = document.createElement('video');
      video.src = url;
      video.controls = true;
      video.autoplay = true;
      video.playsInline = true;
      lightboxContentWrap.appendChild(video);
    } else if (item.category === 'audio' && url && isReady) {
      const audio = document.createElement('audio');
      audio.src = url;
      audio.controls = true;
      audio.autoplay = true;
      lightboxContentWrap.appendChild(audio);
    } else {
      lightboxContentWrap.innerHTML = `
        <div style="text-align: center; padding: 40px; color: var(--text-main);">
          <div style="font-size: 16px; font-weight: 700; margin-bottom: 8px;">${escapeHtml(item.name)}</div>
          <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 16px;">${escapeHtml(item.sizeFormatted)} • ${escapeHtml(item.type)}</div>
          ${!isReady ? '<div class="lightbox-sync-banner" style="margin: 0 auto 16px auto;">Waiting for peer device to transfer full file data...</div>' : ''}
          <button type="button" id="lightbox-action-btn" class="btn btn-primary" style="display: inline-flex;">
            ${isReady ? 'Download File' : 'Sync & Download from Peer'}
          </button>
        </div>
      `;
      const actionBtn = lightboxContentWrap.querySelector('#lightbox-action-btn');
      if (actionBtn) {
        actionBtn.addEventListener('click', () => downloadAttachment(item, previewUrl));
      }
    }

    mediaLightboxModal.classList.add('active');
  }

  function closeLightbox() {
    if (!mediaLightboxModal) return;
    mediaLightboxModal.classList.remove('active');
    lightboxContentWrap.innerHTML = '';
  }

  async function downloadAttachment(item, previewUrl) {
    if (!item.blob) {
      item.autoDownloadWhenReady = true;
      const peerCount = (window.syncEngine && window.syncEngine.getPairedPeerCount) ? window.syncEngine.getPairedPeerCount() : 1;
      if (peerCount < 2) {
        showToast(`"${item.name}" is on another device. Open Media on that paired device to download it.`);
      } else {
        showToast(`Syncing "${item.name}" from your peer device... Download will start as soon as it arrives.`);
      }
      if (window.syncEngine && window.syncEngine.requestAttachmentStreaming) {
        window.syncEngine.requestAttachmentStreaming(item.id, item.sourceDeviceId);
      }
      return;
    }

    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || 
                  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    // If on iOS, offer native iOS Share Sheet so the user can easily "Save Image" to Photos!
    if (isIOS && navigator.canShare) {
      try {
        const file = new File([item.blob], item.name, { type: item.type || 'image/jpeg' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: item.name
          });
          return;
        }
      } catch (err) {
        if (err.name === 'AbortError') return; // User tapped cancel on iOS share sheet
      }
    }

    // Standard download trigger for PC Windows, Mac, Linux, Android
    const blobUrl = (previewUrl && item.blob) ? previewUrl : URL.createObjectURL(item.blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    if (blobUrl !== previewUrl) {
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
    }
    showToast(`Downloading "${item.name}"`);
  }

  async function deleteAttachment(id) {
    const idx = currentAttachments.findIndex(a => a.id === id);
    if (idx !== -1) {
      const removed = currentAttachments.splice(idx, 1)[0];
      await AttachmentDB.delete(id);
      renderAttachments();
      updateAttachmentStats();
      if (window.syncEngine && window.syncEngine.deleteAttachment) {
        window.syncEngine.deleteAttachment(id);
      }

      showToastWithUndo(`Deleted "${removed.name}"`, async () => {
        await AttachmentDB.put(removed);
        currentAttachments.splice(idx, 0, removed);
        renderAttachments();
        updateAttachmentStats();
        if (window.syncEngine && window.syncEngine.syncAttachmentManifestEntry) {
          window.syncEngine.syncAttachmentManifestEntry(removed);
        }
      });
    }
  }

  // Download all as ZIP
  async function handleDownloadAllAttachmentsZip() {
    if (currentAttachments.length === 0) {
      showToast('No attachments to download');
      return;
    }
    try { await window.loadOptionalLibrary('zip'); }
    catch (error) { showToast('Unable to load ZIP export. Please try again.'); return; }

    const readyItems = currentAttachments.filter(a => !!a.blob);
    if (readyItems.length === 0) {
      showToast('Files are still syncing from your peer device. Please ensure your device is connected.');
      if (window.syncEngine && window.syncEngine.requestMissingAttachments) {
        window.syncEngine.requestMissingAttachments();
      }
      return;
    }

    if (readyItems.length < currentAttachments.length) {
      showToast(`Archiving ${readyItems.length} of ${currentAttachments.length} files (${currentAttachments.length - readyItems.length} still syncing from peer)...`);
    } else {
      showToast(`Archiving ${readyItems.length} files into ZIP...`);
    }

    const zip = new window.JSZip();
    for (const item of readyItems) {
      zip.file(item.name, item.blob);
    }

    try {
      const content = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(content);
      a.download = `ringos_notepad_attachments_${Date.now()}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      showToast('ZIP archive downloaded!');
    } catch (e) {
      showToast('Failed to generate ZIP archive');
    }
  }

  async function handleClearAllAttachments() {
    if (currentAttachments.length === 0) {
      showToast('No attachments to delete');
      return;
    }
    if (!confirm(`Are you sure you want to permanently delete all ${currentAttachments.length} attachments? This will remove them from all synced devices.`)) {
      return;
    }

    currentAttachments = [];
    await AttachmentDB.clear();
    renderAttachments();
    updateAttachmentStats();

    if (window.syncEngine && window.syncEngine.clearAllAttachments) {
      window.syncEngine.clearAllAttachments();
    }
    showToast('All attachments cleared');
  }

  function updateAttachmentStats() {
    const count = currentAttachments.length;
    if (attachmentCountBadge) attachmentCountBadge.textContent = count;
    if (attachmentsTitleCount) attachmentsTitleCount.textContent = `(${count})`;
    if (statAttachmentCount) statAttachmentCount.textContent = `${count} attachments`;
  }

  function updateStats() {
    statLinkCount.textContent = `${currentLinks.length} links`;
  }

  function updateTextStats(text) {
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    statWordCount.textContent = `${words} words`;
    statCharCount.textContent = `${chars} chars`;
  }

  // ==========================================
  // UI Event Listeners
  // ==========================================
  function setupEventListeners() {
    // 1. Quick paste input & button
    btnAddLink.addEventListener('click', handleAddLinkInput);
    quickPasteInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleAddLinkInput();
      }
    });

    btnPasteClipboard.addEventListener('click', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          processPastedText(text);
        } else {
          showToast('Clipboard is empty');
        }
      } catch (err) {
        quickPasteInput.focus();
        showToast('Please press Cmd+V / Ctrl+V to paste');
      }
    });

    // 2. Global paste listener
    window.addEventListener('paste', (e) => {
      if (e.clipboardData) {
        const files = [];
        if (e.clipboardData.files && e.clipboardData.files.length > 0) {
          for (let i = 0; i < e.clipboardData.files.length; i++) {
            files.push(e.clipboardData.files[i]);
          }
        } else if (e.clipboardData.items && e.clipboardData.items.length > 0) {
          for (let i = 0; i < e.clipboardData.items.length; i++) {
            const it = e.clipboardData.items[i];
            if (it.kind === 'file') {
              const f = it.getAsFile();
              if (f) files.push(f);
            }
          }
        }
        if (files.length > 0) {
          e.preventDefault();
          switchView('attachments');
          handleFiles(files);
          return;
        }
      }

      const clipboard = e.clipboardData || window.clipboardData;
      if (!clipboard) return;
      // Some phone apps copy a link only as a URL, with no plain text
      const pastedText = clipboard.getData('text') || clipboard.getData('text/uri-list');
      if (!pastedText) return;

      const field = document.activeElement;
      const isOtherField = field && field !== quickPasteInput &&
        (['input', 'textarea'].includes(field.tagName.toLowerCase()) || field.isContentEditable);
      if (isOtherField) {
        // The text still lands in the field; any links in it also join the shared list.
        // Dialogs, passwords and passkey-protected pages stay private.
        if (field.type === 'password' || field.closest('.modal-overlay, .connection-popover')) return;
        if (field === paperTextarea) {
          const page = window.syncEngine.getPagesMeta().find(p => p && p.id === activeNotePageId);
          if (page && page.isLocked) return;
        }
        if (extractUrls(pastedText).length > 0) processPastedText(pastedText, true);
        return;
      }

      if (extractUrls(pastedText).length > 0 || isLikelyUrl(pastedText)) {
        e.preventDefault();
        processPastedText(pastedText);
      }
    });

    // 3. Tab switching
    if (tabNotepad) tabNotepad.addEventListener('click', () => switchView('notepad'));
    if (tabLinks) tabLinks.addEventListener('click', () => switchView('links'));
    if (tabSplit) tabSplit.addEventListener('click', () => switchView('split'));
    if (tabAttachments) tabAttachments.addEventListener('click', () => switchView('attachments'));

    // Theme & Styling popover trigger
    const btnToggleCustomizers = document.getElementById('btn-toggle-customizers');
    const themePopover = document.getElementById('theme-popover');
    const btnCloseThemePopover = document.getElementById('btn-close-theme-popover');
    const canvasCustomizers = document.getElementById('canvas-customizers');

    if (btnToggleCustomizers && themePopover) {
      btnToggleCustomizers.addEventListener('click', (e) => {
        e.stopPropagation();
        if (connectionPopover) connectionPopover.classList.remove('active');
        const willBeActive = !themePopover.classList.contains('active');

        if (willBeActive && window.innerWidth >= 900) {
          const rect = btnToggleCustomizers.getBoundingClientRect();
          themePopover.style.position = 'fixed';
          themePopover.style.left = `${Math.round(rect.right + 12)}px`;
          themePopover.style.right = 'auto';
          const popHeight = themePopover.offsetHeight || 330;
          let top = Math.round(rect.top - 8);
          if (top + popHeight > window.innerHeight - 20) {
            top = Math.max(20, window.innerHeight - popHeight - 20);
          }
          themePopover.style.top = `${top}px`;
        } else if (window.innerWidth < 900) {
          themePopover.style.position = '';
          themePopover.style.left = '';
          themePopover.style.right = '';
          themePopover.style.top = '';
        }

        themePopover.classList.toggle('active', willBeActive);
        btnToggleCustomizers.classList.toggle('active', willBeActive);

        if (canvasCustomizers) {
          canvasCustomizers.classList.remove('active');
        }
      });
    }

    if (btnCloseThemePopover && themePopover) {
      btnCloseThemePopover.addEventListener('click', () => {
        themePopover.classList.remove('active');
        if (btnToggleCustomizers) btnToggleCustomizers.classList.remove('active');
        if (canvasCustomizers) canvasCustomizers.classList.remove('active');
      });
    }

    // Theme swatches inside popover
    document.querySelectorAll('.theme-swatch-card').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const val = btn.dataset.themeVal;
        if (val) {
          applyTheme(val, true);
          if (themePopover) themePopover.classList.remove('active');
          if (btnToggleCustomizers) btnToggleCustomizers.classList.remove('active');
          if (canvasCustomizers) canvasCustomizers.classList.remove('active');
        }
      });
    });

    const selectFontPopover = document.getElementById('select-font-popover');
    if (selectFontPopover) {
      selectFontPopover.addEventListener('change', (e) => applyFont(e.target.value));
    }

    const selectRulingPopover = document.getElementById('select-ruling-popover');
    if (selectRulingPopover) {
      selectRulingPopover.addEventListener('change', (e) => applyRuling(e.target.value));
    }

    // 4. Collaborative Textarea listeners
    paperTextarea.addEventListener('input', () => {
      if (isReadOnlyMode || isPageLocked(activeNotePageId)) return;
      const text = paperTextarea.value;
      if (isEncryptedPage(activeNotePageId)) {
        scheduleEncryptedSave(activeNotePageId, text);
      } else {
        window.syncEngine.setNoteText(text, activeNotePageId);
      }
      scheduleEditorDecorations();
      window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      renderRemoteCursors();
    });

    paperTextarea.addEventListener('scroll', () => {
      if (authorHighlightsBackdrop) {
        authorHighlightsBackdrop.scrollTop = paperTextarea.scrollTop;
        authorHighlightsBackdrop.scrollLeft = paperTextarea.scrollLeft;
      }
      renderRemoteCursors();
    });

    paperTextarea.addEventListener('selectionchange', () => {
      window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      renderRemoteCursors();
    });

    paperTextarea.addEventListener('keyup', () => {
      window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      renderRemoteCursors();
    });

    paperTextarea.addEventListener('click', () => {
      window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      renderRemoteCursors();
    });

    paperTextarea.addEventListener('focus', () => {
      window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      renderRemoteCursors();
    });

    document.addEventListener('selectionchange', () => {
      if (document.activeElement === paperTextarea) {
        window.syncEngine.setLocalCursor(paperTextarea.selectionStart, paperTextarea.selectionEnd);
      }
    });

    window.addEventListener('resize', () => {
      renderRemoteCursors();
    });

    // Toggle Author Highlighting button
    if (btnToggleAuthorHighlights) {
      btnToggleAuthorHighlights.addEventListener('click', () => {
        authorHighlightsEnabled = !authorHighlightsEnabled;
        try { localStorage.setItem('ringo_author_highlights', String(authorHighlightsEnabled)); } catch (e) {}
        updateAuthorHighlightsUI();
        updateAuthorBackdrop();
        if (noteEditorMode === 'preview') {
          renderMarkdownPreview(paperTextarea.value);
        }
        showToast(authorHighlightsEnabled ? 'Author highlights on' : 'Author highlights off');
      });
    }

    // 5. Notes Mode Toggle (Edit vs Markdown Preview)
    if (btnModeEdit) {
      btnModeEdit.addEventListener('click', () => {
        noteEditorMode = 'edit';
        btnModeEdit.classList.add('active');
        btnModePreview.classList.remove('active');
        if (!isPageLocked(activeNotePageId)) {
          paperTextarea.style.display = 'block';
          paperMarkdownPreview.style.display = 'none';
          updateAuthorBackdrop();
          paperTextarea.focus();
        }
      });
    }

    if (btnModePreview) {
      btnModePreview.addEventListener('click', () => {
        noteEditorMode = 'preview';
        btnModePreview.classList.add('active');
        btnModeEdit.classList.remove('active');
        if (!isPageLocked(activeNotePageId)) {
          paperTextarea.style.display = 'none';
          paperMarkdownPreview.style.display = 'block';
          renderMarkdownPreview(paperTextarea.value);
        }
      });
    }

    // 6. Note Pages & Passkey Protection Handlers
    function openNewPageModal() {
      if (!newPageModal) {
        const title = prompt('Enter page title:', 'New Page');
        if (title && title.trim()) {
          const newId = window.syncEngine.addPage(title.trim());
          if (newId) switchNotePage(newId);
        }
        return;
      }
      if (inputNewPageTitle) inputNewPageTitle.value = '';
      if (checkNewPageLock) checkNewPageLock.checked = false;
      if (newPageLockFields) newPageLockFields.style.display = 'none';
      if (inputNewPageKey) inputNewPageKey.value = '';
      newPageModal.style.display = 'flex';
      newPageModal.classList.add('active');
      setTimeout(() => {
        if (inputNewPageTitle) inputNewPageTitle.focus();
      }, 80);
    }

    function closeNewPageModal() {
      if (newPageModal) {
        newPageModal.classList.remove('active');
        newPageModal.style.display = 'none';
      }
    }

    async function handleConfirmNewPage() {
      const rawTitle = inputNewPageTitle ? inputNewPageTitle.value : '';
      const title = (rawTitle || '').trim() || 'New Page';
      const isLockEnabled = checkNewPageLock && checkNewPageLock.checked;

      if (isLockEnabled) {
        const key = (inputNewPageKey ? inputNewPageKey.value : '').trim();
        if (!key) {
          showToast('Please enter or generate a passkey');
          if (inputNewPageKey) inputNewPageKey.focus();
          return;
        }
        const salt = PageCrypto.generateSalt();
        const cryptoKey = await PageCrypto.deriveKey(salt, key);
        const lockOptions = {
          isLocked: true,
          enc: 2,
          salt: salt,
          check: await PageCrypto.makeCheck(cryptoKey)
        };

        const newId = window.syncEngine.addPage(title, lockOptions);
        if (newId) {
          unlockedPageKeys.set(newId, key);
          pageCryptoKeys.set(newId, cryptoKey);
          window.syncEngine.setEncryptedNote(newId, await PageCrypto.encrypt(cryptoKey, ''));
          try {
            sessionStorage.setItem(`ringo_page_key_${newId}`, key);
          } catch (e) {}
          closeNewPageModal();
          await switchNotePage(newId);
          showToastWithUndo(`Protected page "${title}" created (Key: ${key})`, () => {
            navigator.clipboard.writeText(key);
          });
        }
      } else {
        const newId = window.syncEngine.addPage(title);
        if (newId) {
          closeNewPageModal();
          await switchNotePage(newId);
          showToast(`Page "${title}" created`);
        }
      }
    }

    async function handleUnlockPageSubmit(e) {
      if (e && e.preventDefault) e.preventDefault();
      if (!activeNotePageId || !inputUnlockKey) return;
      const meta = window.syncEngine.getPagesMeta();
      const page = meta.find(p => p && p.id === activeNotePageId);
      if (!page || !page.isLocked) {
        await switchNotePage(activeNotePageId);
        return;
      }

      const key = inputUnlockKey.value.trim();
      if (!key) {
        if (lockedErrorMsg) {
          lockedErrorMsg.textContent = 'Please enter the passkey.';
          lockedErrorMsg.style.display = 'block';
        }
        return;
      }

      const cryptoKey = await PageCrypto.unlock(page, key);
      if (cryptoKey) {
        unlockedPageKeys.set(activeNotePageId, key);
        pageCryptoKeys.set(activeNotePageId, cryptoKey);
        try {
          sessionStorage.setItem(`ringo_page_key_${activeNotePageId}`, key);
        } catch (err) {}
        if (lockedErrorMsg) lockedErrorMsg.style.display = 'none';
        showToast('Page unlocked!');
        await switchNotePage(activeNotePageId);
        if (paperTextarea) paperTextarea.focus();
      } else {
        if (lockedErrorMsg) {
          lockedErrorMsg.textContent = 'Incorrect key. Please try again.';
          lockedErrorMsg.style.display = 'block';
        }
        const card = document.querySelector('.page-locked-card');
        if (card) {
          card.style.animation = 'none';
          card.offsetHeight;
          card.style.animation = 'shakeError 0.35s ease';
        }
        inputUnlockKey.select();
      }
    }

    if (btnAddNotePage) {
      btnAddNotePage.addEventListener('click', openNewPageModal);
    }

    if (btnCloseNewPageModal) {
      btnCloseNewPageModal.addEventListener('click', closeNewPageModal);
    }

    if (btnCancelNewPage) {
      btnCancelNewPage.addEventListener('click', closeNewPageModal);
    }

    if (newPageModal) {
      newPageModal.addEventListener('click', (e) => {
        if (e.target === newPageModal) closeNewPageModal();
      });
    }

    if (checkNewPageLock) {
      checkNewPageLock.addEventListener('change', () => {
        const isChecked = checkNewPageLock.checked;
        if (newPageLockFields) {
          newPageLockFields.style.display = isChecked ? 'block' : 'none';
        }
        if (isChecked && inputNewPageKey && !inputNewPageKey.value.trim()) {
          inputNewPageKey.value = PageCrypto.generatePasskey();
        }
      });
    }

    if (btnGeneratePageKey && inputNewPageKey) {
      btnGeneratePageKey.addEventListener('click', () => {
        inputNewPageKey.value = PageCrypto.generatePasskey();
        showToast('Generated new passkey');
      });
    }

    if (btnConfirmNewPage) {
      btnConfirmNewPage.addEventListener('click', handleConfirmNewPage);
    }

    if (inputNewPageTitle) {
      inputNewPageTitle.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleConfirmNewPage();
        }
      });
    }

    if (inputNewPageKey) {
      inputNewPageKey.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleConfirmNewPage();
        }
      });
    }

    if (lockedKeyForm) {
      lockedKeyForm.addEventListener('submit', handleUnlockPageSubmit);
    }

    if (btnSubmitUnlockKey) {
      btnSubmitUnlockKey.addEventListener('click', handleUnlockPageSubmit);
    }

    if (inputUnlockKey) {
      inputUnlockKey.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleUnlockPageSubmit(e);
        }
      });
    }

    if (btnToggleUnlockKeyVis && inputUnlockKey) {
      btnToggleUnlockKeyVis.addEventListener('click', () => {
        const isPass = inputUnlockKey.type === 'password';
        inputUnlockKey.type = isPass ? 'text' : 'password';
        btnToggleUnlockKeyVis.title = isPass ? 'Hide key' : 'Show key';
      });
    }

    if (btnRelockPage) {
      btnRelockPage.addEventListener('click', () => {
        if (!activeNotePageId) return;
        unlockedPageKeys.delete(activeNotePageId);
        try {
          sessionStorage.removeItem(`ringo_page_key_${activeNotePageId}`);
        } catch (e) {}
        showToast('Page locked');
        switchNotePage(activeNotePageId);
      });
    }

    // 7. Batch actions for links
    if (btnOpenUnread) {
      btnOpenUnread.addEventListener('click', () => {
        const unread = currentLinks.filter(l => !l.opened);
        if (unread.length === 0) {
          showToast('No unread links to open');
          return;
        }
        unread.forEach(l => {
          window.open(l.url, '_blank', 'noopener,noreferrer');
          window.syncEngine.updateLink(l.id, { opened: true });
        });
        showToast(`Opened ${unread.length} unread links`);
      });
    }

    if (btnOpenAll) {
      btnOpenAll.addEventListener('click', () => {
        if (currentLinks.length === 0) {
          showToast('No links to open');
          return;
        }
        currentLinks.forEach(l => {
          window.open(l.url, '_blank', 'noopener,noreferrer');
          if (!l.opened) window.syncEngine.updateLink(l.id, { opened: true });
        });
        showToast(`Opened ${currentLinks.length} links`);
      });
    }

    if (btnCopyAll) {
      btnCopyAll.addEventListener('click', () => {
        if (currentLinks.length === 0) {
          showToast('No links to copy');
          return;
        }
        const textList = currentLinks.map(l => l.note ? `${l.note}: ${l.url}` : l.url).join('\n');
        navigator.clipboard.writeText(textList).then(() => {
          showToast(`Copied ${currentLinks.length} links to clipboard!`);
        });
      });
    }

    if (btnClearCompleted) {
      btnClearCompleted.addEventListener('click', () => {
        const completedCount = currentLinks.filter(l => l.opened).length;
        if (completedCount === 0) {
          showToast('No visited links to clear');
          return;
        }
        window.syncEngine.clearCompletedLinks();
        showToast(`Cleared ${completedCount} visited links`);
      });
    }

    if (btnClearAll) {
      btnClearAll.addEventListener('click', () => {
        if (currentLinks.length === 0) {
          showToast('No links to delete');
          return;
        }
        if (confirm(`Are you sure you want to delete all ${currentLinks.length} links?`)) {
          window.syncEngine.clearAllLinks();
          showToast('All links deleted');
        }
      });
    }

    // 8. Link search & filter chips
    if (linkSearchInput) {
      linkSearchInput.addEventListener('input', debounce((e) => {
        linkSearchQuery = e.target.value.trim();
        if (btnClearLinkSearch) btnClearLinkSearch.style.display = linkSearchQuery ? 'block' : 'none';
        renderLinks();
      }));
    }

    if (btnClearLinkSearch) {
      btnClearLinkSearch.addEventListener('click', () => {
        linkSearchInput.value = '';
        linkSearchQuery = '';
        btnClearLinkSearch.style.display = 'none';
        renderLinks();
      });
    }

    if (linkFilterChips) {
      linkFilterChips.querySelectorAll('.filter-chip[data-filter]').forEach(chip => {
        chip.addEventListener('click', () => {
          linkFilterChips.querySelectorAll('.filter-chip[data-filter]').forEach(c => c.classList.remove('active'));
          chip.classList.add('active');
          activeLinkFilter = chip.dataset.filter;
          renderLinks();
        });
      });
    }

    if (btnToggleGrouping) {
      btnToggleGrouping.addEventListener('click', () => {
        isGroupingByDay = !isGroupingByDay;
        localStorage.setItem('ringo_group_by_day', String(isGroupingByDay));
        btnToggleGrouping.textContent = isGroupingByDay ? 'Group: Day' : 'Group: Off';
        btnToggleGrouping.classList.toggle('active', isGroupingByDay);
        renderLinks();
      });
    }

    // 9. Attachments events
    if (btnUploadAttachments) {
      btnUploadAttachments.addEventListener('click', () => {
        if (attachmentFileInput) attachmentFileInput.click();
      });
    }

    if (btnHeaderAttach) {
      btnHeaderAttach.addEventListener('click', () => {
        if (attachmentFileInput) attachmentFileInput.click();
        switchView('attachments');
      });
    }

    if (attachmentFileInput) {
      attachmentFileInput.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
          handleFiles(e.target.files);
          e.target.value = '';
        }
      });
    }

    if (btnDownloadAllAttachments) {
      btnDownloadAllAttachments.addEventListener('click', handleDownloadAllAttachmentsZip);
    }

    if (btnClearAllAttachments) {
      btnClearAllAttachments.addEventListener('click', handleClearAllAttachments);
    }

    if (attachmentSearchInput) {
      attachmentSearchInput.addEventListener('input', debounce((e) => {
        attachmentSearchQuery = e.target.value.trim();
        renderAttachments();
      }));
    }

    document.querySelectorAll('.attachment-filter-btn').forEach(pill => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.attachment-filter-btn').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        activeAttachmentFilter = pill.dataset.filter || 'all';
        renderAttachments();
      });
    });

    // 10. Global Drag and drop
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragCounter++;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) {
        if (globalDragOverlay) globalDragOverlay.classList.add('active');
      }
    });

    window.addEventListener('dragover', (e) => e.preventDefault());

    window.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        if (globalDragOverlay) globalDragOverlay.classList.remove('active');
      }
    });

    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      if (globalDragOverlay) globalDragOverlay.classList.remove('active');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleFiles(e.dataTransfer.files);
      }
    });

    // 11. Lightbox
    if (lightboxCloseBtn) lightboxCloseBtn.addEventListener('click', closeLightbox);
    if (mediaLightboxModal) {
      mediaLightboxModal.addEventListener('click', (e) => {
        if (e.target === mediaLightboxModal) closeLightbox();
      });
    }

    // 12. Appearance settings
    if (selectTheme) {
      selectTheme.addEventListener('change', (e) => applyTheme(e.target.value, true));
    }

    if (selectFont) {
      selectFont.addEventListener('change', (e) => applyFont(e.target.value));
    }

    if (selectRuling) {
      selectRuling.addEventListener('change', (e) => applyRuling(e.target.value));
    }

    // Ambience Toggle
    if (btnToggleAmbience) {
      btnToggleAmbience.addEventListener('click', () => {
        if (window.natureAmbience) {
          const active = window.natureAmbience.toggle();
          btnToggleAmbience.classList.toggle('active', active);
          showToast(active ? 'Nature ambience enabled' : 'Nature ambience paused');
        }
      });
    }

    // 13. Sync Status Popover
    if (syncStatusContainer) {
      syncStatusContainer.addEventListener('click', (e) => {
        e.stopPropagation();
        const themePop = document.getElementById('theme-popover');
        if (themePop) themePop.classList.remove('active');
        if (btnToggleCustomizers) btnToggleCustomizers.classList.remove('active');
        if (canvasCustomizers) canvasCustomizers.classList.remove('active');
        const willBeActive = !connectionPopover.classList.contains('active');

        if (willBeActive && window.innerWidth >= 900) {
          const rect = syncStatusContainer.getBoundingClientRect();
          connectionPopover.style.position = 'fixed';
          connectionPopover.style.left = `${Math.round(rect.right + 12)}px`;
          connectionPopover.style.right = 'auto';
          const popHeight = connectionPopover.offsetHeight || 300;
          let top = Math.round(rect.top - 8);
          if (top + popHeight > window.innerHeight - 20) {
            top = Math.max(20, window.innerHeight - popHeight - 20);
          }
          connectionPopover.style.top = `${top}px`;
        } else if (window.innerWidth < 900) {
          connectionPopover.style.position = '';
          connectionPopover.style.left = '';
          connectionPopover.style.right = '';
          connectionPopover.style.top = '';
        }

        connectionPopover.classList.toggle('active', willBeActive);
      });
    }

    if (btnClosePopover) {
      btnClosePopover.addEventListener('click', () => {
        connectionPopover.classList.remove('active');
      });
    }

    document.addEventListener('click', (e) => {
      if (connectionPopover && !connectionPopover.contains(e.target) && e.target !== syncStatusContainer) {
        connectionPopover.classList.remove('active');
      }
      const themePop = document.getElementById('theme-popover');
      const btnTheme = document.getElementById('btn-toggle-customizers');
      if (themePop && !themePop.contains(e.target) && btnTheme && !btnTheme.contains(e.target)) {
        themePop.classList.remove('active');
        if (btnTheme) btnTheme.classList.remove('active');
        if (canvasCustomizers) canvasCustomizers.classList.remove('active');
      }
    });

    if (btnSaveDeviceName) {
      btnSaveDeviceName.addEventListener('click', async () => {
        const val = inputMyDeviceName.value.trim();
        if (val) {
          if (window.AuthIdentity) {
            await window.AuthIdentity.setUsername(val);
          }
          window.syncEngine.setDeviceName(val);
          updateIdentityUI();
          updateAuthorBackdrop();
          showToast('Device handle saved');
        }
      });
    }

    if (btnOpenIdentityModal) {
      btnOpenIdentityModal.addEventListener('click', (e) => {
        e.stopPropagation();
        if (connectionPopover) connectionPopover.classList.remove('active');
        openIdentityModal();
      });
    }

    if (btnCloseIdentityModal) btnCloseIdentityModal.addEventListener('click', closeIdentityModal);
    if (identityModal) {
      identityModal.addEventListener('click', (e) => {
        if (e.target === identityModal) closeIdentityModal();
      });
    }

    if (modalBtnSaveUsername) {
      modalBtnSaveUsername.addEventListener('click', async () => {
        const val = modalInputUsername.value.trim();
        if (val && window.AuthIdentity) {
          await window.AuthIdentity.setUsername(val);
          updateIdentityUI();
          if (modalIdentityTag) modalIdentityTag.textContent = window.AuthIdentity.currentUser.tag;
          if (modalIdentityAvatar) modalIdentityAvatar.textContent = val.charAt(0).toUpperCase();
          updateAuthorBackdrop();
          showToast(`Handle updated to ${window.AuthIdentity.currentUser.tag}`);
        }
      });
    }

    if (btnCopyIdentityBundle) {
      btnCopyIdentityBundle.addEventListener('click', async () => {
        if (!window.AuthIdentity) return;
        const bundle = await window.AuthIdentity.exportIdentityBundle();
        if (bundle) {
          navigator.clipboard.writeText(bundle).then(() => {
            btnCopyIdentityBundle.textContent = 'Copied!';
            setTimeout(() => { btnCopyIdentityBundle.textContent = 'Copy Key Bundle'; }, 2000);
            showToast('Key bundle copied');
          });
        }
      });
    }

    if (btnImportIdentityPrompt) {
      btnImportIdentityPrompt.addEventListener('click', async () => {
        const raw = prompt('Paste your copied key bundle string:');
        if (raw && window.AuthIdentity) {
          const success = await window.AuthIdentity.importIdentityBundle(raw.trim());
          if (success) {
            updateIdentityUI();
            closeIdentityModal();
            updateAuthorBackdrop();
            showToast(`Switched identity to ${window.AuthIdentity.currentUser.tag}`);
          } else {
            showToast('Invalid key bundle');
          }
        }
      });
    }

    if (statDeviceName) {
      statDeviceName.addEventListener('click', () => {
        connectionPopover.classList.add('active');
        inputMyDeviceName.focus();
      });
    }

    // 14. Share & Shortcuts Modals
    btnShareRoom.addEventListener('click', openShareModal);

    const btnLinkMore = document.getElementById('btn-link-more');
    if (btnLinkMore) {
      btnLinkMore.addEventListener('click', () => {
        const actions = btnLinkMore.closest('.link-list-actions');
        const open = actions.classList.toggle('show-more');
        btnLinkMore.setAttribute('aria-expanded', String(open));
      });
    }

    btnCloseModal.addEventListener('click', closeShareModal);
    shareModal.addEventListener('click', (e) => {
      if (e.target === shareModal) closeShareModal();
    });

    btnCopyShareUrl.addEventListener('click', () => {
      shareUrlInput.select();
      navigator.clipboard.writeText(shareUrlInput.value).then(() => {
        btnCopyShareUrl.textContent = 'Copied!';
        setTimeout(() => { btnCopyShareUrl.textContent = 'Copy Link'; }, 2000);
        showToast('Workspace link copied');
      });
    });

    if (btnCopyReadonlyUrl) {
      btnCopyReadonlyUrl.addEventListener('click', () => {
        shareReadonlyInput.select();
        navigator.clipboard.writeText(shareReadonlyInput.value).then(() => {
          btnCopyReadonlyUrl.textContent = 'Copied!';
          setTimeout(() => { btnCopyReadonlyUrl.textContent = 'Copy Read-Only'; }, 2000);
          showToast('Read-only link copied');
        });
      });
    }

    if (btnOpenShortcuts) btnOpenShortcuts.addEventListener('click', openShortcutsModal);
    if (btnCloseShortcuts) btnCloseShortcuts.addEventListener('click', closeShortcutsModal);
    shortcutsModal.addEventListener('click', (e) => {
      if (e.target === shortcutsModal) closeShortcutsModal();
    });

    // 15. Global Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      // Escape closes any modal
      if (e.key === 'Escape') {
        closeLightbox();
        closeShareModal();
        closeShortcutsModal();
        closeNewPageModal();
        if (connectionPopover) connectionPopover.classList.remove('active');
        return;
      }

      // '?' opens shortcuts when not inside an input/textarea
      if (e.key === '?' && !['input', 'textarea'].includes((document.activeElement.tagName || '').toLowerCase())) {
        e.preventDefault();
        openShortcutsModal();
        return;
      }

      // '/' focuses paste input
      if (e.key === '/' && !['input', 'textarea'].includes((document.activeElement.tagName || '').toLowerCase())) {
        e.preventDefault();
        if (quickPasteInput) quickPasteInput.focus();
        return;
      }

      // Cmd/Ctrl + 1..4 switch tabs
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        if (e.key === '1') switchView('links');
        else if (e.key === '2') switchView('notepad');
        else if (e.key === '3') switchView('attachments');
        else if (e.key === '4') switchView('split');
      }

      // Cmd/Ctrl + M toggles Markdown
      if ((e.metaKey || e.ctrlKey) && (e.key === 'm' || e.key === 'M')) {
        e.preventDefault();
        if (noteEditorMode === 'edit') {
          if (btnModePreview) btnModePreview.click();
        } else {
          if (btnModeEdit) btnModeEdit.click();
        }
      }
    });
  }

  // Handle adding link from quick paste input
  function handleAddLinkInput() {
    if (isReadOnlyMode) return;
    const val = quickPasteInput.value.trim();
    if (!val) return;
    processPastedText(val);
    quickPasteInput.value = '';
    quickPasteInput.focus();
  }

  // linksOnly: the text was pasted into another field, so take just the links from it
  function processPastedText(text, linksOnly = false) {
    if (isReadOnlyMode) return;
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    let addedCount = 0;

    lines.forEach(line => {
      const matches = extractUrls(line);

      if (matches.length > 0) {
        matches.forEach(rawUrl => {
          const note = linksOnly ? '' : line.replace(rawUrl, '').trim();
          if (addVerifiedLink(rawUrl, note)) addedCount++;
        });
      } else if (linksOnly) {
        return;
      } else if (isLikelyUrl(line)) {
        if (addVerifiedLink(line, '')) addedCount++;
      } else {
        // Line is pure text - offer feedback rather than creating broken link
        showToast('Pasted text was not a link (use Notepad for notes)');
      }
    });

    if (addedCount === 1) {
      showToast('Link added for everyone');
    } else if (addedCount > 1) {
      showToast(`${addedCount} links added for everyone`);
    }
  }

  function addVerifiedLink(rawUrl, rawNote) {
    const cleaned = cleanAndSanitizeUrl(rawUrl);
    if (!cleaned) {
      showToast('Invalid or unsafe link rejected');
      return false;
    }
    if (isPairingLink(cleaned.url)) {
      showToast("That's a private device link, so it wasn't shared");
      return false;
    }

    // Duplicate detection
    const existing = currentLinks.find(l => l.url.toLowerCase() === cleaned.url.toLowerCase());
    if (existing) {
      showToast('Link already in list (highlighted)');
      highlightExistingLinkCard(existing.id);
      return false;
    }

    const curUser = (window.AuthIdentity && window.AuthIdentity.currentUser) || null;
    const uploaderName = curUser?.username || (window.syncEngine ? window.syncEngine.deviceName : 'User');
    const uploaderColor = curUser?.color || (window.syncEngine ? window.syncEngine.deviceColor : '#10b981');
    const uploaderTag = curUser?.tag || (window.syncEngine ? (window.syncEngine.deviceInfo && window.syncEngine.deviceInfo.tag) : `@${uploaderName}`);
    const uploaderId = (window.syncEngine && window.syncEngine.deviceId) || 'dev_local';
    const uploaderOs = (window.syncEngine && window.syncEngine.deviceInfo && window.syncEngine.deviceInfo.os) || 'Device';

    const tags = extractTags(rawNote);
    const linkItem = {
      id: 'link_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7),
      url: cleaned.url,
      domain: cleaned.domain,
      note: rawNote ? rawNote.trim() : '',
      timestamp: Date.now(),
      opened: false,
      pinned: false,
      tags: tags,
      addedBy: uploaderName,
      uploaderName: uploaderName,
      uploaderColor: uploaderColor,
      uploaderTag: uploaderTag,
      uploaderId: uploaderId,
      uploaderOs: uploaderOs,
      preview: null
    };

    window.syncEngine.addLink(linkItem);
    return true;
  }

  function highlightExistingLinkCard(id) {
    const card = document.querySelector(`.link-card[data-id="${id}"]`);
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('pulse-highlight');
      setTimeout(() => card.classList.remove('pulse-highlight'), 2000);
    }
  }

  function switchView(mode) {
    if (!['notepad', 'links', 'split', 'attachments'].includes(mode)) {
      mode = 'links';
    }

    window.natureAmbience?.pauseForInteraction();
    document.body.classList.remove('view-notepad', 'view-links', 'view-split', 'view-attachments');
    document.body.classList.add(`view-${mode}`);

    if (attachmentsView) {
      attachmentsView.style.setProperty('display', mode === 'attachments' ? 'flex' : 'none', 'important');
    }

    if (tabNotepad) tabNotepad.classList.toggle('active', mode === 'notepad');
    if (tabLinks) tabLinks.classList.toggle('active', mode === 'links');
    if (tabSplit) tabSplit.classList.toggle('active', mode === 'split');
    if (tabAttachments) tabAttachments.classList.toggle('active', mode === 'attachments');

    try { localStorage.setItem('ringo_view_mode', mode); } catch (e) {}

    // (The Media view's own banner explains pairing, so no toast on switching to it.)

    if (mode === 'notepad' || mode === 'split') {
      requestAnimationFrame(() => {
        if (!document.body.classList.contains(`view-${mode}`)) return;
        if (noteEditorMode === 'edit') paperTextarea.focus({preventScroll: true});
        updateAuthorBackdrop();
        renderRemoteCursors();
      });
    } else if (mode === 'links') {
      requestAnimationFrame(() => {
        if (document.body.classList.contains('view-links')) quickPasteInput?.focus({preventScroll: true});
      });
    }
  }

  // ==========================================
  // Share & QR Code (Client-Side Local Generator)
  // ==========================================
  async function openShareModal() {
    const cleanUrl = window.syncEngine.getShareUrl(false);

    shareUrlInput.value = cleanUrl;
    shareReadonlyInput.value = window.syncEngine.getShareUrl(true);

    if (qrCodeBox) {
      qrCodeBox.innerHTML = '<span style="font-size:12px;color:var(--text-subtle);">Generating QR...</span>';
      try {
        await window.loadOptionalLibrary('qrcode');
        if (window.QRCode && window.QRCode.toDataURL) {
          const qrDataUrl = await window.QRCode.toDataURL(cleanUrl, {
            width: 180,
            margin: 2,
            color: { dark: '#132a1e', light: '#ffffff' }
          });
          qrCodeBox.innerHTML = `<img src="${qrDataUrl}" alt="Local QR Code" class="qr-code-svg" />`;
        } else {
          qrCodeBox.innerHTML = `<div style="font-size:12px;color:var(--text-subtle);">${escapeHtml(cleanUrl)}</div>`;
        }
      } catch (e) {
        qrCodeBox.innerHTML = `<div style="font-size:12px;color:var(--text-subtle);">${escapeHtml(cleanUrl)}</div>`;
      }
    }

    shareModal.classList.add('active');
  }

  function closeShareModal() {
    if (shareModal) shareModal.classList.remove('active');
  }

  function openShortcutsModal() {
    if (shortcutsModal) shortcutsModal.classList.add('active');
  }

  function closeShortcutsModal() {
    if (shortcutsModal) shortcutsModal.classList.remove('active');
  }

  // ==========================================
  // Toast Notifications
  // ==========================================
  function showToast(message) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 2800);
  }

  function showToastWithUndo(message, onUndo) {
    const toast = document.createElement('div');
    toast.className = 'toast';
    
    const textSpan = document.createElement('span');
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    const undoBtn = document.createElement('button');
    undoBtn.className = 'toast-undo-btn';
    undoBtn.textContent = 'Undo';
    undoBtn.addEventListener('click', () => {
      onUndo();
      toast.remove();
      showToast('Action undone');
    });

    toast.appendChild(undoBtn);
    toastContainer.appendChild(toast);

    setTimeout(() => {
      if (toast.parentElement) {
        toast.style.opacity = '0';
        toast.style.transition = 'opacity 0.3s ease';
        setTimeout(() => toast.remove(), 300);
      }
    }, 3800);
  }

  // Localized timestamp
  function formatTimestamp(ts) {
    if (!ts) return '';
    const date = new Date(ts);
    if (isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
      }).format(date);
    } catch (e) {
      return date.toLocaleTimeString();
    }
  }

  // Colors arrive from other devices, so only accept plain hex values before putting them in markup.
  function safeColor(value, fallback = '#10b981') {
    return (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim())) ? value.trim() : fallback;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
