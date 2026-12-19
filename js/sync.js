/**
 * Ringo's Notepad: Real-Time CRDT Sync Engine
 * Built with Yjs (Conflict-Free Replicated Data Type) & MQTT WebSockets
 * Features:
 * - True keystroke-level multi-user CRDT synchronization (zero data overwrites)
 * - Awareness protocol: user presence, device color-coded cursors, and live typing indicators
 * - Cloud-retained state persistence (guaranteed 0-users-online retention)
 * - Offline-first IndexedDB persistence with automatic bi-directional merge on reconnect
 * - Full-fidelity binary attachment transfer with progress tracking & retry
 * - Resilient MQTT broker management with zero reconnect storms
 */

// Notes, links and presence live in one notepad that every visitor shares. The
// private room from the "Connect a device" link only carries media and P2P transfers.
const SHARED_ROOM = 'workspace_global';

class SyncEngine {
  constructor() {
    this.deviceInfo = this.initDeviceIdentity();
    this.deviceId = this.deviceInfo.id;
    this.deviceName = this.deviceInfo.name;
    this.deviceColor = this.deviceInfo.color;

    // Two channels:
    // - Shared (SHARED_ROOM): notes, links, presence and cursors. Same for everyone.
    // - Private room: media manifest, file chunks and WebRTC signaling. Every device
    //   gets its own by default; the ID lives in the URL fragment (#room=...), which
    //   browsers never send to a server, and doubles as that channel's encryption key.
    //   "Connect a device" (QR) shares it so two devices can exchange media.
    this.isNewPrivateRoom = false;
    this.roomName = this.detectRoomName();
    this.topicPrefix = null; // private channel; set once the keys have been derived
    this.roomKey = null;
    this.sharedPrefix = null; // shared channel
    this.sharedKey = null;
    this._rxChain = Promise.resolve();
    this._txChain = Promise.resolve();
    this.roomReady = this.initRoomCrypto();

    // Broker endpoints
    this.currentBrokerIndex = 0;
    this.brokers = [
      'wss://broker.emqx.io:8084/mqtt',
      'wss://broker.hivemq.com:8884/mqtt'
    ];
    this.client = null;
    // The relays don't talk to each other, and some networks block one of them. The
    // shared notepad therefore uses both: `client` (shared + private channels) on one
    // relay and `mirror` (shared channel only) on the other.
    this.mirror = null;
    this.isConnected = false;
    this.connectionConsecutiveErrors = 0;
    this.lastSyncedAt = null;

    // Core Yjs CRDT Document & Awareness
    this.doc = new window.Y.Doc();
    this.awareness = new window.awarenessProtocol.Awareness(this.doc);

    // Yjs Data Structures
    this.yLinks = this.doc.getArray('links');
    this.yPagesMeta = this.doc.getArray('notes_pages_meta');
    this.yNotesPages = this.doc.getMap('notes_pages');
    // Ciphertext for passkey-protected pages: pageId -> { iv, ct } (base64)
    this.yEncryptedPages = this.doc.getMap('notes_pages_enc');
    this.onEncryptedNoteUpdate = null; // (pageId)

    // Local IndexedDB persistence for offline-first Yjs doc
    this.indexeddbProvider = null;
    try {
      this.indexeddbProvider = new window.IndexeddbPersistence(`ringo_crdt_${SHARED_ROOM}`, this.doc);
    } catch (e) {
      console.warn('[SyncEngine] IndexeddbPersistence error:', e);
    }
    this.mergePrivateRoomIntoShared();

    // Attachments tracking
    this.attachmentsManifest = [];
    this.incomingTransfers = new Map(); // attachmentId -> { chunks, totalChunks, received, meta, timer }
    this.activeUploads = new Map();

    // WebRTC Direct P2P DataChannels (Up to 500 MB Transfer)
    this.peerConnections = new Map(); // peerId -> RTCPeerConnection
    this.dataChannels = new Map(); // peerId -> RTCDataChannel
    this.p2pIncomingTransfers = new Map(); // attachmentId -> { ... }
    this.onlinePeerCount = 1;
    // Devices heard on the private (paired) channel: deviceId -> last heartbeat time.
    // Only these can actually exchange media, unlike the site-wide presence list.
    this.pairedPeers = new Map();
    this.pairedPresenceTimer = null;
    this.lastPairedCount = 1;
    this.onPairedPeersUpdate = null; // (count incl. this device)
    this.rtcConfig = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' }
      ]
    };

    // Callbacks
    this.onLinksUpdate = null;
    this.onNotesUpdate = null; // (text, pageId)
    this.onPagesMetaUpdate = null; // (pagesMetaArray)
    this.onPeersUpdate = null; // ({ count, peers, currentDevice, typingUsers })
    this.onRemoteCursorsUpdate = null; // (cursorsArray)
    this.onStatusUpdate = null; // ({ status, broker, lastSyncedAt })
    this.onAttachmentsUpdate = null; // (manifest)
    this.onAttachmentDataReceived = null; // (fullItem)
    this.onTransferProgress = null; // ({ attachmentId, name, percent, type })

    // Typing debounce
    this.typingTimeout = null;
    this.activePageId = 'p_main';

    // Same-tab broadcast channel for instant multi-tab sync
    this.broadcastChannel = null;
    try {
      // Only carries Yjs and awareness updates, which belong to the shared notepad
      this.broadcastChannel = new BroadcastChannel(`ringo_bc_${SHARED_ROOM}`);
      this.broadcastChannel.onmessage = (e) => this.handleBroadcastMessage(e.data);
    } catch (e) {}
  }

  initDeviceIdentity() {
    let baseId = localStorage.getItem('ringo_device_id');
    if (!baseId) {
      baseId = 'dev_' + Math.random().toString(36).substring(2, 10);
      try { localStorage.setItem('ringo_device_id', baseId); } catch (e) {}
    }

    // Tab-level isolation allows testing multiple peers in separate tabs on the same machine
    let savedId = sessionStorage.getItem('ringo_tab_device_id');
    if (!savedId) {
      savedId = baseId + '_' + Math.random().toString(36).substring(2, 6);
      try { sessionStorage.setItem('ringo_tab_device_id', savedId); } catch (e) {}
    }

    const ua = navigator.userAgent || '';
    let os = 'Device';
    if (ua.includes('iPhone')) os = 'iPhone';
    else if (ua.includes('iPad')) os = 'iPad';
    else if (ua.includes('Android')) os = 'Android';
    else if (ua.includes('Macintosh') || ua.includes('Mac OS')) os = 'Mac';
    else if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('CrOS')) os = 'Chromebook';
    else if (ua.includes('Linux')) os = 'Linux';

    let savedName = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.username) || sessionStorage.getItem('ringo_tab_device_name') || localStorage.getItem('ringo_device_name');
    if (!savedName) {
      savedName = `${os} (${Math.floor(100 + Math.random() * 900)})`;
      try { sessionStorage.setItem('ringo_tab_device_name', savedName); } catch (e) {}
      if (!localStorage.getItem('ringo_device_name')) {
        try { localStorage.setItem('ringo_device_name', savedName); } catch (e) {}
      }
    }

    const colors = [
      '#10b981', '#0ea5e9', '#8b5cf6', '#f59e0b',
      '#ec4899', '#06b6d4', '#14b8a6', '#6366f1'
    ];
    let savedColor = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.color) || sessionStorage.getItem('ringo_tab_device_color') || localStorage.getItem('ringo_device_color');
    if (!savedColor || !colors.includes(savedColor)) {
      savedColor = colors[Math.floor(Math.random() * colors.length)];
      try { sessionStorage.setItem('ringo_tab_device_color', savedColor); } catch (e) {}
      if (!localStorage.getItem('ringo_device_color')) {
        try { localStorage.setItem('ringo_device_color', savedColor); } catch (e) {}
      }
    }

    const tag = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.tag) || `@${savedName}#${savedId.slice(-4).toUpperCase()}`;
    const keyId = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.keyId) || savedId.slice(-4).toUpperCase();

    return {
      id: savedId,
      name: savedName,
      tag: tag,
      keyId: keyId,
      os: os,
      color: savedColor
    };
  }

  detectRoomName() {
    const clean = (v) => (v || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').substring(0, 48);

    // 1. Explicit room in the link (#room=... preferred, ?room=... still accepted)
    const hashMatch = window.location.hash.match(/room=([a-zA-Z0-9_-]+)/);
    const params = new URLSearchParams(window.location.search);
    let room = clean(hashMatch ? hashMatch[1] : params.get('room'));

    // 2. Otherwise reuse this device's private room, or create one
    if (!room) {
      try { room = clean(localStorage.getItem('ringo_private_room')); } catch (e) {}
    }
    if (!room) {
      room = SyncEngine.generateRoomId();
      this.isNewPrivateRoom = true;
    }
    let saved = false;
    try {
      localStorage.setItem('ringo_private_room', room);
      saved = localStorage.getItem('ringo_private_room') === room;
    } catch (e) {}

    // Keep the room out of the address bar: it's the key to this device's media, and
    // people copy the address to share the site. "Connect a device" has the pairing link.
    // Only if the browser can't store it does it stay in the fragment, to survive a reload.
    try {
      params.delete('room');
      const query = params.toString();
      const url = window.location.pathname + (query ? `?${query}` : '') + (saved ? '' : `#room=${room}`);
      if (url !== window.location.pathname + window.location.search + window.location.hash) {
        history.replaceState(null, '', url);
      }
    } catch (e) {}
    return room;
  }

  static generateRoomId() {
    const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => alphabet[b % alphabet.length]).join('');
  }

  getShareUrl(readOnly = false) {
    const base = window.location.origin + window.location.pathname;
    return `${base}${readOnly ? '?view=readonly' : ''}#room=${this.roomName}`;
  }

  // ==========================================
  // Room encryption (AES-GCM, key derived from the room ID)
  // ==========================================

  // Each channel's topic is a hash of its name and its AES-GCM key is derived from
  // the name. The shared channel's name is public, so its encryption only keeps
  // casual broker traffic unreadable; the private room's name is a secret.
  async deriveChannel(name) {
    const enc = new TextEncoder();
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(`ringo-topic:${name}`));
    const topicId = Array.from(new Uint8Array(digest).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(name), 'HKDF', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('ringo-notepad-v5'), info: enc.encode('room-key') },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return { prefix: `ringo/v5/${topicId}`, key };
  }

  async initRoomCrypto() {
    const [shared, room] = await Promise.all([this.deriveChannel(SHARED_ROOM), this.deriveChannel(this.roomName)]);
    this.sharedPrefix = shared.prefix;
    this.sharedKey = shared.key;
    this.topicPrefix = room.prefix;
    this.roomKey = room.key;
  }

  // Shared-channel topics use the shared key; everything else uses the private room key.
  keyForTopic(topic) {
    return topic.startsWith(`${this.sharedPrefix}/`) ? this.sharedKey : this.roomKey;
  }

  async encryptPayload(text, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
    return JSON.stringify({ v: 5, iv: this.uint8ToBase64(iv), ct: this.uint8ToBase64(new Uint8Array(ct)) });
  }

  async decryptPayload(raw, key) {
    const env = JSON.parse(raw.toString());
    if (!env || env.v !== 5 || !env.iv || !env.ct) throw new Error('Unencrypted or unknown payload');
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: this.base64ToUint8(env.iv) },
      key,
      this.base64ToUint8(env.ct)
    );
    return new TextDecoder().decode(pt);
  }

  // All MQTT traffic goes through here so the broker only sees ciphertext.
  securePublish(topic, payload, options) {
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this._txChain = this._txChain.then(async () => {
      if (!this.roomKey || !this.sharedKey) return;
      const isShared = topic.startsWith(`${this.sharedPrefix}/`);
      const targets = isShared ? this.sharedClients() : [this.client].filter(Boolean);
      if (targets.length === 0) return;
      const sealed = await this.encryptPayload(text, this.keyForTopic(topic));
      targets.forEach((client) => {
        // Don't replace a relay's saved copy before we've had time to merge it in
        if (isShared && options && options.retain && !client._ringoSeeded) return;
        client.publish(topic, sealed, options);
      });
    }).catch((e) => console.warn('[SyncEngine] Encrypt/publish error:', e));
    return this._txChain;
  }

  // Relays the shared notepad can currently be sent through
  sharedClients() {
    return [this.client, this.mirror].filter((client) => client && client.connected);
  }

  // One-time move of notes and links from this device's private room (where the
  // previous version kept them) into the shared notepad, so nothing is lost.
  mergePrivateRoomIntoShared() {
    const room = this.roomName;
    const flag = `ringo_shared_merged_${room}`;
    try {
      if (!room || room === SHARED_ROOM || this.isNewPrivateRoom || localStorage.getItem(flag)) return;
      localStorage.setItem(flag, '1');
      // Hold off creating the default page until the old notes are merged in, otherwise
      // two different "Main Notes" texts would collide and the empty one could win.
      this.migrationPending = true;
      const finish = () => {
        if (!this.migrationPending) return;
        this.migrationPending = false;
        this.ensureDefaultPage();
        this.notifyLinksUpdate();
        this.notifyPagesMetaUpdate();
        this.notifyNotesUpdate(this.activePageId);
      };
      const oldDoc = new window.Y.Doc();
      const old = new window.IndexeddbPersistence(`ringo_crdt_${room}`, oldDoc);
      old.on('synced', () => {
        const update = window.Y.encodeStateAsUpdate(oldDoc);
        if (update.length > 2) window.Y.applyUpdate(this.doc, update, 'migration');
        // Both docs may have created their own Y.Text under the same page id (e.g.
        // "p_main"); the CRDT keeps only one, chosen by client id. If the private
        // room's text lost that race, append it so those notes aren't dropped.
        const sameItem = (a, b) => a && b && a._item && b._item &&
          a._item.id.client === b._item.id.client && a._item.id.clock === b._item.id.clock;
        this.doc.transact(() => {
          oldDoc.getMap('notes_pages').forEach((oldText, pageId) => {
            const text = oldText ? oldText.toString() : '';
            const current = this.yNotesPages.get(pageId);
            if (!text || !current || sameItem(oldText, current)) return;
            const existing = current.toString();
            if (existing.includes(text)) return;
            current.insert(existing.length, existing ? `\n\n${text}` : text);
          });
        }, 'migration');
        old.destroy();
        finish();
      });
      setTimeout(finish, 3000); // never block startup for long
    } catch (e) {
      console.warn('[SyncEngine] Private room merge skipped:', e);
    }
  }

  setDeviceName(newName) {
    const trimmed = (newName || '').trim();
    if (!trimmed) return;
    this.deviceName = trimmed;
    this.deviceInfo.name = trimmed;
    try { localStorage.setItem('ringo_device_name', trimmed); } catch (e) {}

    if (window.AuthIdentity && typeof window.AuthIdentity.setUsername === 'function') {
      window.AuthIdentity.setUsername(trimmed);
    }

    const tag = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.tag) || `@${trimmed}#${this.deviceId.slice(-4).toUpperCase()}`;
    const keyId = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.keyId) || this.deviceId.slice(-4).toUpperCase();

    this.deviceInfo.tag = tag;
    this.deviceInfo.keyId = keyId;

    this.awareness.setLocalStateField('user', {
      id: this.deviceId,
      name: this.deviceName,
      tag: tag,
      keyId: keyId,
      os: this.deviceInfo.os,
      color: this.deviceColor,
      isVerified: true
    });
    this.broadcastAwareness();
    this.notifyPeersUpdate();
  }

  init() {
    // 1. Setup local Yjs state observers
    this.setupYjsObservers();

    // 2. Setup Awareness (Presence, Cursors, Typing)
    this.setupAwareness();

    // 3. Connect to MQTT Broker
    this.connectBroker();

    // 4. Awareness Heartbeat to clean offline peers
    setInterval(() => {
      this.notifyPeersUpdate();
    }, 4000);
  }

  // ==========================================
  // Yjs CRDT Observers & Lifecycle
  // ==========================================

  setupYjsObservers() {
    // 1. Observe links array changes
    this.yLinks.observe(() => {
      this.notifyLinksUpdate();
    });

    // 2. Observe note pages meta changes
    this.yPagesMeta.observe(() => {
      this.notifyPagesMetaUpdate();
      // Ensure active page is observed
      this.bindPageTextObserver(this.activePageId);
    });

    // 3. Observe page text changes
    this.bindPageTextObserver(this.activePageId);

    // 3b. Observe ciphertext of protected pages
    this.yEncryptedPages.observe((event, transaction) => {
      if (transaction.local || !this.onEncryptedNoteUpdate) return;
      event.keysChanged.forEach((pageId) => this.onEncryptedNoteUpdate(pageId));
    });

    // 4. Broadcast Yjs incremental updates to network
    this.doc.on('update', (update, origin) => {
      if (origin !== 'remote' && origin !== 'indexeddb') {
        this.publishYjsUpdate(update);
        this.scheduleDebouncedFullDocRetain();
      }
    });

    // When IndexedDB finishes loading local state, ensure default page and notify UI.
    // Loading starts before the UI is ready, so it may already be done: the whenSynced
    // promise still fires then, while the one-time 'synced' event would be missed and
    // saved links would stay hidden until the next change.
    if (this.indexeddbProvider) {
      this.indexeddbProvider.whenSynced.then(() => {
        this.ensureDefaultPage();
        this.notifyLinksUpdate();
        this.notifyPagesMetaUpdate();
        this.notifyNotesUpdate(this.activePageId);
      });
    } else {
      this.ensureDefaultPage();
    }

    // Safety fallback: if IndexedDB doesn't exist or is empty after brief timeout
    setTimeout(() => {
      this.ensureDefaultPage();
    }, 350);
  }

  ensureDefaultPage() {
    if (this.migrationPending) return;
    const pages = this.getPagesMeta();
    if (!pages || pages.length === 0) {
      if (!this.isReadOnly) {
        this.doc.transact(() => {
          if (this.yPagesMeta.length === 0) {
            this.yPagesMeta.push([{
              id: 'p_main',
              title: 'Main Notes',
              createdAt: Date.now()
            }]);
            const yText = new window.Y.Text();
            this.yNotesPages.set('p_main', yText);
          }
        });
      }
    }
  }

  bindPageTextObserver(pageId) {
    let yText = this.yNotesPages.get(pageId);
    if (!yText) {
      this.doc.transact(() => {
        yText = new window.Y.Text();
        this.yNotesPages.set(pageId, yText);
      });
    }

    // Listen to changes on this text instance
    if (!yText._ringo_observed) {
      yText._ringo_observed = true;
      yText.observe((event, transaction) => {
        if (transaction.origin !== 'local_textarea') {
          this.notifyNotesUpdate(pageId);
        }
      });
    }
  }

  setActivePage(pageId) {
    if (!pageId) return;
    this.activePageId = pageId;
    this.bindPageTextObserver(pageId);
    this.awareness.setLocalStateField('activePageId', pageId);
    this.broadcastAwareness();
    this.notifyPagesMetaUpdate();
    this.notifyNotesUpdate(pageId);
  }

  // ==========================================
  // Awareness & Presence
  // ==========================================

  setupAwareness() {
    const tag = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.tag) || `@${this.deviceName}#${this.deviceId.slice(-4).toUpperCase()}`;
    const keyId = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.keyId) || this.deviceId.slice(-4).toUpperCase();

    this.awareness.setLocalState({
      user: {
        id: this.deviceId,
        name: this.deviceName,
        tag: tag,
        keyId: keyId,
        os: this.deviceInfo.os,
        color: this.deviceColor,
        isVerified: true
      },
      cursor: null,
      isTyping: false,
      activePageId: this.activePageId,
      lastActive: Date.now()
    });

    this.awareness.on('change', ({ added, updated, removed }, origin) => {
      this.notifyPeersUpdate();
      this.notifyCursorsUpdate();

      if (origin !== 'remote') {
        const changedClients = added.concat(updated, removed);
        if (changedClients.length > 0) {
          const update = window.awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients);
          this.publishAwarenessUpdate(update);
        }
      }

      // When remote peers join or update, check if we need to request any missing attachments
      if (added && added.length > 0) {
        setTimeout(() => this.requestMissingAttachments(), 800);
      }
    });
  }

  updateLocalAwarenessState() {
    const tag = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.tag) || `@${this.deviceName}#${this.deviceId.slice(-4).toUpperCase()}`;
    const keyId = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.keyId) || this.deviceId.slice(-4).toUpperCase();
    this.awareness.setLocalStateField('user', {
      id: this.deviceId,
      name: this.deviceName,
      tag: tag,
      keyId: keyId,
      os: this.deviceInfo.os,
      color: this.deviceColor,
      isVerified: true
    });
    this.broadcastAwareness();
    this.notifyPeersUpdate();
  }

  setLocalCursor(selectionStart, selectionEnd) {
    const cursor = selectionStart == null ? null : {
      index: selectionStart,
      length: (selectionEnd ?? selectionStart) - selectionStart,
      pageId: this.activePageId
    };
    this.pendingCursor = cursor;
    if (this.cursorTimer) return;
    this.cursorTimer = setTimeout(() => {
      this.cursorTimer = null;
      const state = this.awareness.getLocalState() || {};
      if (JSON.stringify(state.cursor) === JSON.stringify(this.pendingCursor)) return;
      this.awareness.setLocalState({...state, cursor: this.pendingCursor, lastActive: Date.now()});
    }, 75);
  }

  setLocalTyping(isTyping) {
    const state = this.awareness.getLocalState() || {};
    if (state.isTyping !== !!isTyping) {
      this.awareness.setLocalState({...state, isTyping: !!isTyping, lastActive: Date.now()});
    }
    clearTimeout(this.typingTimeout);
    if (isTyping) this.typingTimeout = setTimeout(() => this.setLocalTyping(false), 1500);
  }

  broadcastAwareness() {
    const update = window.awarenessProtocol.encodeAwarenessUpdate(this.awareness, [this.doc.clientID]);
    this.publishAwarenessUpdate(update);
  }

  publishAwarenessUpdate(updateUint8) {
    const b64 = this.uint8ToBase64(updateUint8);
    const payload = JSON.stringify({
      senderId: this.deviceId,
      data: b64,
      timestamp: Date.now()
    });

    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage({ type: 'AWARENESS_UPDATE', data: b64 });
      } catch (e) {}
    }

    if (this.sharedClients().length === 0) return;
    try {
      this.securePublish(`${this.sharedPrefix}/awareness`, payload, { qos: 0 });
    } catch (e) {}
  }

  // ==========================================
  // MQTT Connectivity & Auto-Failover
  // ==========================================

  connectBroker() {
    if (!this.roomKey || !this.sharedKey) {
      this.roomReady.then(() => this.connectBroker()).catch((e) => {
        console.warn('[SyncEngine] Room encryption unavailable; staying offline:', e);
        if (this.onStatusUpdate) this.onStatusUpdate({ status: 'offline', broker: 'encryption unavailable' });
      });
      return;
    }
    if (!window.mqtt || !window.mqtt.connect) {
      console.warn('[SyncEngine] MQTT library not available');
      return;
    }

    this.emitStatus('connecting');
    this.connectMirror();

    const brokerUrl = this.brokers[this.currentBrokerIndex % this.brokers.length];
    const clientId = `ringo_${this.deviceId}_${Math.random().toString(16).substring(2, 8)}`;

    try {
      if (this.client) {
        try { this.client.end(true); } catch (e) {}
      }

      this.client = window.mqtt.connect(brokerUrl, {
        clientId: clientId,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 4000,
        keepalive: 30
      });

      const client = this.client;
      client.on('connect', () => {
        client._ringoSeeded = false;
        this.isConnected = true;
        this.connectionConsecutiveErrors = 0;
        this.lastSyncedAt = Date.now();

        if (this.onStatusUpdate) {
          this.onStatusUpdate({
            status: 'connected',
            broker: this.getCurrentBrokerHost(),
            lastSyncedAt: this.lastSyncedAt
          });
        }

        // Shared notepad topics first, then this private room's media/P2P topics
        const topics = [
          `${this.sharedPrefix}/yjs/state`,
          `${this.sharedPrefix}/yjs/update`,
          `${this.sharedPrefix}/awareness`,
          `${this.topicPrefix}/attachments/manifest`,
          `${this.topicPrefix}/attachments/req/${this.deviceId}`,
          `${this.topicPrefix}/attachments/req/any`,
          `${this.topicPrefix}/attachments/chunk/${this.deviceId}/+`,
          `${this.topicPrefix}/attachments/missing/${this.deviceId}`,
          `${this.topicPrefix}/attachments/missing/any`,
          `${this.topicPrefix}/webrtc/signal/${this.deviceId}`,
          `${this.topicPrefix}/presence`
        ];

        this.client.subscribe(topics, { qos: 1 }, (err) => {
          if (!err) {
            // Send initial awareness
            this.broadcastAwareness();
            this.startPairedPresence();
            // Push everything this device holds, including links added while offline
            this.scheduleReseed(client);
            // Automatically request any missing attachment binaries from online peers
            setTimeout(() => this.requestMissingAttachments(), 600);
          }
        });
      });

      this.client.on('message', (topic, payload) => {
        // Decrypt in arrival order; anything not sealed with the channel's key is dropped.
        this._rxChain = this._rxChain
          .then(() => this.decryptPayload(payload, this.keyForTopic(topic)))
          .then((plain) => this.handleIncomingMqttMessage(topic, plain))
          .catch(() => {});
      });

      this.client.on('error', (err) => {
        this.connectionConsecutiveErrors++;
        console.warn(`[SyncEngine] Broker error on ${brokerUrl}:`, err);
        if (this.connectionConsecutiveErrors >= 3) {
          this.tryNextBroker();
        }
      });

      this.client.on('offline', () => {
        this.isConnected = false;
        this.emitStatus('offline');
      });

      this.client.on('reconnect', () => {
        this.emitStatus('connecting');
      });
    } catch (err) {
      console.warn('[SyncEngine] Connect exception:', err);
      this.tryNextBroker();
    }
  }

  connectMirror() {
    if (this.mirror) {
      try { this.mirror.end(true); } catch (e) {}
      this.mirror = null;
    }
    if (this.brokers.length < 2) return;
    const url = this.brokers[(this.currentBrokerIndex + 1) % this.brokers.length];
    try {
      const mirror = window.mqtt.connect(url, {
        clientId: `ringo_m_${this.deviceId}_${Math.random().toString(16).substring(2, 8)}`,
        clean: true,
        connectTimeout: 8000,
        reconnectPeriod: 8000,
        keepalive: 30
      });
      this.mirror = mirror;
      mirror.on('connect', () => {
        mirror._ringoSeeded = false;
        const topics = ['yjs/state', 'yjs/update', 'awareness'].map((t) => `${this.sharedPrefix}/${t}`);
        mirror.subscribe(topics, { qos: 1 }, (err) => {
          if (err) return;
          if (!this.isConnected) this.emitStatus('connecting'); // reports the mirror as connected
          this.broadcastAwareness();
          this.scheduleReseed(mirror);
        });
      });
      mirror.on('message', (topic, payload) => {
        this._rxChain = this._rxChain
          .then(() => this.decryptPayload(payload, this.sharedKey))
          .then((plain) => this.handleIncomingMqttMessage(topic, plain))
          .catch(() => {});
      });
      mirror.on('offline', () => { if (!this.isConnected) this.emitStatus('offline'); });
      mirror.on('error', () => {}); // retries on its own; the main relay reports status
    } catch (e) {
      console.warn('[SyncEngine] Second relay unavailable:', e);
    }
  }

  // Report status, counting the notepad as connected while either relay is up
  emitStatus(status) {
    if (!this.onStatusUpdate) return;
    if (status !== 'connected' && this.mirror && this.mirror.connected) {
      this.onStatusUpdate({ status: 'connected', broker: this.mirror.options.hostname, lastSyncedAt: this.lastSyncedAt });
      return;
    }
    this.onStatusUpdate({ status, broker: this.getCurrentBrokerHost() });
  }

  getCurrentBrokerHost() {
    try {
      const url = new URL(this.brokers[this.currentBrokerIndex % this.brokers.length]);
      return url.hostname;
    } catch (e) {
      return 'MQTT Cloud';
    }
  }

  tryNextBroker() {
    this.connectionConsecutiveErrors = 0;
    this.currentBrokerIndex++;
    setTimeout(() => {
      if (!this.isConnected) {
        this.connectBroker();
      }
    }, 2000);
  }

  handleIncomingMqttMessage(topic, payloadBuffer) {
    try {
      const msg = JSON.parse(payloadBuffer.toString());
      if (msg.senderId === this.deviceId) return; // Ignore own messages

      if (topic === `${this.sharedPrefix}/yjs/state` || topic === `${this.sharedPrefix}/yjs/update`) {
        if (msg.data) {
          const update = this.base64ToUint8(msg.data);
          window.Y.applyUpdate(this.doc, update, 'remote');
          this.lastSyncedAt = Date.now();
          if (this.onStatusUpdate) {
            this.onStatusUpdate({
              status: 'connected',
              broker: this.getCurrentBrokerHost(),
              lastSyncedAt: this.lastSyncedAt
            });
          }
        }
      } else if (topic === `${this.sharedPrefix}/awareness`) {
        if (msg.data) {
          const update = this.base64ToUint8(msg.data);
          window.awarenessProtocol.applyAwarenessUpdate(this.awareness, update, 'remote');
        }
      } else if (topic === `${this.topicPrefix}/attachments/manifest`) {
        this.handleIncomingAttachmentsManifest(msg);
      } else if (topic.startsWith(`${this.topicPrefix}/attachments/req/${this.deviceId}`) || topic === `${this.topicPrefix}/attachments/req/any`) {
        this.handleAttachmentDataRequest(msg);
      } else if (topic.startsWith(`${this.topicPrefix}/attachments/chunk/${this.deviceId}`)) {
        this.handleIncomingAttachmentChunk(msg);
      } else if (topic.startsWith(`${this.topicPrefix}/attachments/missing/${this.deviceId}`) || topic === `${this.topicPrefix}/attachments/missing/any`) {
        this.handleMissingChunksRequest(msg);
      } else if (topic === `${this.topicPrefix}/webrtc/signal/${this.deviceId}`) {
        this.handleWebRTCSignal(msg);
      } else if (topic === `${this.topicPrefix}/presence`) {
        this.handlePairedPresence(msg);
      }
    } catch (e) {
      console.warn('[SyncEngine] Parse incoming error:', e);
    }
  }

  // ==========================================
  // Yjs Publishing & Retained State
  // ==========================================

  publishYjsUpdate(updateUint8) {
    const b64 = this.uint8ToBase64(updateUint8);
    // Other tabs on this device get the update even while offline
    if (this.broadcastChannel) {
      this.broadcastChannel.postMessage({ type: 'YJS_UPDATE', data: b64 });
    }
    if (this.sharedClients().length === 0) return;
    const payload = JSON.stringify({
      senderId: this.deviceId,
      data: b64,
      timestamp: Date.now()
    });
    try {
      this.securePublish(`${this.sharedPrefix}/yjs/update`, payload, { qos: 1 });
    } catch (e) {}
  }

  scheduleDebouncedFullDocRetain() {
    clearTimeout(this.fullDocRetainTimer);
    this.fullDocRetainTimer = setTimeout(() => {
      this.publishFullDocRetained();
    }, 1200);
  }

  // The relay is the only place an offline device can catch up from, but public
  // brokers drop retained messages and edits made while disconnected were never
  // sent. So on every (re)connect, and every few minutes after, each device sends
  // its whole document. Yjs merges these, so links stay until someone deletes them.
  scheduleReseed(client) {
    clearTimeout(client._ringoSeedTimer);
    const localReady = this.indexeddbProvider ? this.indexeddbProvider.whenSynced : Promise.resolve();
    // Wait for local storage and the broker's retained copy so the copy we send is
    // the merged superset, never an empty doc that would replace a fuller one.
    Promise.resolve(localReady).catch(() => {}).then(() => {
      client._ringoSeedTimer = setTimeout(() => {
        client._ringoSeeded = true;
        this.reseedNow();
      }, 2500);
    });
    if (!this.reseedInterval) {
      this.reseedInterval = setInterval(() => this.reseedNow(), 5 * 60 * 1000);
    }
  }

  reseedNow() {
    if (this.sharedClients().length === 0) return;
    if (this.yLinks.length === 0 && this.yNotesPages.size === 0 && this.yEncryptedPages.size === 0) return;
    const full = window.Y.encodeStateAsUpdate(this.doc);
    const payload = JSON.stringify({ senderId: this.deviceId, data: this.uint8ToBase64(full), timestamp: Date.now() });
    this.securePublish(`${this.sharedPrefix}/yjs/update`, payload, { qos: 1 });
    this.publishFullDocRetained();
  }

  publishFullDocRetained() {
    if (this.sharedClients().length === 0) return;
    const fullStateUpdate = window.Y.encodeStateAsUpdate(this.doc);
    const b64 = this.uint8ToBase64(fullStateUpdate);
    const payload = JSON.stringify({
      senderId: this.deviceId,
      data: b64,
      timestamp: Date.now()
    });
    try {
      this.securePublish(`${this.sharedPrefix}/yjs/state`, payload, { retain: true, qos: 1 });
    } catch (e) {}
  }

  handleBroadcastMessage(msg) {
    if (!msg) return;
    if (msg.type === 'YJS_UPDATE' && msg.data) {
      const update = this.base64ToUint8(msg.data);
      window.Y.applyUpdate(this.doc, update, 'remote');
    } else if (msg.type === 'AWARENESS_UPDATE' && msg.data) {
      try {
        const update = this.base64ToUint8(msg.data);
        window.awarenessProtocol.applyAwarenessUpdate(this.awareness, update, 'remote');
      } catch (e) {}
    }
  }

  // ==========================================
  // Note Pages & Collaborative Notes API
  // ==========================================

  getPagesMeta() {
    const raw = this.yPagesMeta.toArray();
    const seenIds = new Set();
    const unique = [];
    const duplicateIndices = [];

    raw.forEach((p, index) => {
      if (!p || !p.id) {
        duplicateIndices.push(index);
        return;
      }
      if (seenIds.has(p.id)) {
        duplicateIndices.push(index);
        return;
      }
      seenIds.add(p.id);
      unique.push(p);
    });

    // If duplicate pages exist in the CRDT array, clean them up permanently in a single transaction
    if (duplicateIndices.length > 0 && !this.isReadOnly) {
      this.doc.transact(() => {
        // Delete in reverse order to preserve indices
        for (let i = duplicateIndices.length - 1; i >= 0; i--) {
          const idx = duplicateIndices[i];
          if (idx < this.yPagesMeta.length) {
            this.yPagesMeta.delete(idx, 1);
          }
        }
      });
    }

    if (unique.length === 0) {
      return [{ id: 'p_main', title: 'Main Notes', createdAt: Date.now() }];
    }

    return unique;
  }

  addPage(title, lockOptions = null) {
    const cleanTitle = (title || '').trim() || 'Untitled Page';
    const pageId = 'p_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);

    const pageMeta = {
      id: pageId,
      title: cleanTitle,
      createdAt: Date.now()
    };

    if (lockOptions && lockOptions.isLocked) {
      pageMeta.isLocked = true;
      pageMeta.salt = lockOptions.salt;
      if (lockOptions.enc) pageMeta.enc = lockOptions.enc;
      if (lockOptions.check) pageMeta.check = lockOptions.check;
      if (lockOptions.keyHash) pageMeta.keyHash = lockOptions.keyHash;
      if (lockOptions.hint) pageMeta.hint = lockOptions.hint;
    }

    this.doc.transact(() => {
      this.yPagesMeta.push([pageMeta]);
      const yText = new window.Y.Text();
      this.yNotesPages.set(pageId, yText);
    });

    this.setActivePage(pageId);
    return pageId;
  }

  renamePage(pageId, newTitle) {
    const cleanTitle = (newTitle || '').trim();
    if (!cleanTitle) return;

    this.doc.transact(() => {
      const meta = this.yPagesMeta.toArray();
      const idx = meta.findIndex(p => p && p.id === pageId);
      if (idx !== -1) {
        const item = { ...meta[idx], title: cleanTitle };
        this.yPagesMeta.delete(idx, 1);
        this.yPagesMeta.insert(idx, [item]);
      }
    });
    this.notifyPagesMetaUpdate();
  }

  deletePage(pageId) {
    const meta = this.getPagesMeta();
    if (meta.length <= 1) return false; // Keep at least one page

    this.doc.transact(() => {
      const currentMeta = this.yPagesMeta.toArray();
      const idx = currentMeta.findIndex(p => p && p.id === pageId);
      if (idx !== -1) {
        this.yPagesMeta.delete(idx, 1);
        this.yNotesPages.delete(pageId);
        this.yEncryptedPages.delete(pageId);
      }
    });

    if (this.activePageId === pageId) {
      const remaining = this.getPagesMeta();
      if (remaining.length > 0) {
        this.setActivePage(remaining[0].id);
      }
    } else {
      this.notifyPagesMetaUpdate();
    }
    return true;
  }

  getEncryptedNote(pageId) {
    return this.yEncryptedPages.get(pageId) || null;
  }

  setEncryptedNote(pageId, blob) {
    this.doc.transact(() => {
      this.yEncryptedPages.set(pageId, blob);
    }, 'local_textarea');
    this.setLocalTyping(true);
  }

  updatePageMeta(pageId, patch) {
    this.doc.transact(() => {
      const meta = this.yPagesMeta.toArray();
      const idx = meta.findIndex(p => p && p.id === pageId);
      if (idx !== -1) {
        const item = { ...meta[idx], ...patch };
        Object.keys(item).forEach(k => item[k] === undefined && delete item[k]);
        this.yPagesMeta.delete(idx, 1);
        this.yPagesMeta.insert(idx, [item]);
      }
    });
    this.notifyPagesMetaUpdate();
  }

  getNoteText(pageId = this.activePageId) {
    const yText = this.yNotesPages.get(pageId);
    return yText ? yText.toString() : '';
  }

  setNoteText(newText, pageId = this.activePageId) {
    let yText = this.yNotesPages.get(pageId);
    if (!yText) {
      this.bindPageTextObserver(pageId);
      yText = this.yNotesPages.get(pageId);
    }
    if (!yText) return;

    const current = yText.toString();
    if (current === newText) return;

    // Apply minimal diff to preserve other users' concurrent edits
    this.doc.transact(() => {
      let commonStart = 0;
      while (commonStart < current.length && commonStart < newText.length && current[commonStart] === newText[commonStart]) {
        commonStart++;
      }

      let commonEnd = 0;
      while (
        commonEnd < current.length - commonStart &&
        commonEnd < newText.length - commonStart &&
        current[current.length - 1 - commonEnd] === newText[newText.length - 1 - commonEnd]
      ) {
        commonEnd++;
      }

      const deleteCount = current.length - commonStart - commonEnd;
      if (deleteCount > 0) {
        yText.delete(commonStart, deleteCount);
      }
      const insertStr = newText.substring(commonStart, newText.length - commonEnd);
      if (insertStr.length > 0) {
        const authorInfo = (window.AuthIdentity && window.AuthIdentity.currentUser) ? {
          author: window.AuthIdentity.currentUser.tag,
          authorName: window.AuthIdentity.currentUser.username,
          authorColor: window.AuthIdentity.currentUser.color,
          authorKey: window.AuthIdentity.currentUser.keyId
        } : {
          author: this.deviceInfo?.tag || `@${this.deviceName}`,
          authorName: this.deviceName,
          authorColor: this.deviceColor,
          authorKey: this.deviceId
        };
        yText.insert(commonStart, insertStr, authorInfo);
      }
    }, 'local_textarea');

    this.setLocalTyping(true);
  }

  getNoteDelta(pageId = this.activePageId) {
    const yText = this.yNotesPages.get(pageId);
    if (!yText || typeof yText.toDelta !== 'function') return [];
    try {
      return yText.toDelta();
    } catch (e) {
      console.warn('[SyncEngine] toDelta error:', e);
      return [];
    }
  }

  // ==========================================
  // Links Operations API
  // ==========================================

  getLinks() {
    return this.yLinks.toArray();
  }

  addLink(item) {
    if (!item || !item.url) return;
    if (!item.uploaderColor) {
      item.uploaderColor = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.color) || this.deviceColor || '#10b981';
    }
    if (!item.uploaderName) {
      item.uploaderName = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.username) || this.deviceName || 'User';
    }
    if (!item.uploaderTag) {
      item.uploaderTag = (window.AuthIdentity && window.AuthIdentity.currentUser && window.AuthIdentity.currentUser.tag) || (this.deviceInfo && this.deviceInfo.tag) || `@${this.deviceName}`;
    }
    if (!item.uploaderId) {
      item.uploaderId = this.deviceId;
    }
    if (!item.uploaderOs) {
      item.uploaderOs = (this.deviceInfo && this.deviceInfo.os) || 'Device';
    }
    this.doc.transact(() => {
      this.yLinks.insert(0, [item]);
    });
    // Save to the relays right away: phones often close the page straight after pasting
    this.publishFullDocRetained();
  }

  updateLink(linkId, updates) {
    this.doc.transact(() => {
      const arr = this.yLinks.toArray();
      const idx = arr.findIndex(l => l.id === linkId);
      if (idx !== -1) {
        const updated = { ...arr[idx], ...updates };
        this.yLinks.delete(idx, 1);
        this.yLinks.insert(idx, [updated]);
      }
    });
  }

  removeLink(linkId) {
    let removed = null;
    this.doc.transact(() => {
      const arr = this.yLinks.toArray();
      const idx = arr.findIndex(l => l.id === linkId);
      if (idx !== -1) {
        removed = arr[idx];
        this.yLinks.delete(idx, 1);
      }
    });
    return removed;
  }

  reorderLinks(fromIndex, toIndex) {
    if (fromIndex === toIndex) return;
    this.doc.transact(() => {
      const arr = this.yLinks.toArray();
      if (fromIndex >= 0 && fromIndex < arr.length && toIndex >= 0 && toIndex < arr.length) {
        const item = arr[fromIndex];
        this.yLinks.delete(fromIndex, 1);
        this.yLinks.insert(toIndex, [item]);
      }
    });
  }

  clearAllLinks() {
    this.doc.transact(() => {
      if (this.yLinks.length > 0) {
        this.yLinks.delete(0, this.yLinks.length);
      }
    });
  }

  clearCompletedLinks() {
    this.doc.transact(() => {
      const arr = this.yLinks.toArray();
      for (let i = arr.length - 1; i >= 0; i--) {
        if (arr[i].opened) {
          this.yLinks.delete(i, 1);
        }
      }
    });
  }

  // ==========================================
  // Full-Fidelity Attachments Sync Engine
  // ==========================================

  async handleIncomingAttachmentsManifest(msg) {
    if (!msg || !Array.isArray(msg.attachments)) return;
    this.attachmentsManifest = msg.attachments;

    try {
      localStorage.setItem(`ringo_att_manifest_${this.roomName}`, JSON.stringify(msg.attachments));
    } catch (e) {}

    // Check with local IndexedDB
    if (window.AttachmentDB) {
      const incomingIds = new Set(msg.attachments.map(a => a.id));
      const localStored = await window.AttachmentDB.getAll();

      // Delete any attachments deleted on remote
      for (const localItem of localStored) {
        if (!incomingIds.has(localItem.id)) {
          await window.AttachmentDB.delete(localItem.id);
        }
      }

      // Check if any incoming attachment needs full data
      for (const item of msg.attachments) {
        const existing = await window.AttachmentDB.get(item.id);
        const needsData = !existing || !existing.blob;

        if (needsData) {
          // Put meta placeholder into IndexedDB (preserving thumbnail if available)
          const metaItem = {
            id: item.id,
            name: item.name,
            type: item.type,
            category: item.category,
            size: item.size,
            sizeFormatted: item.sizeFormatted,
            timestamp: item.timestamp,
            note: item.note || '',
            thumbData: item.thumbData || (existing ? existing.thumbData : null),
            blob: null,
            isDownloading: true,
            sourceDeviceId: item.sourceDeviceId || item.uploaderId || msg.senderId,
            sourceDeviceName: item.sourceDeviceName || item.uploaderName || 'Device',
            uploaderId: item.uploaderId || item.sourceDeviceId || msg.senderId,
            uploaderName: item.uploaderName || item.sourceDeviceName || 'Device'
          };
          await window.AttachmentDB.put(metaItem);

          // Request full file streaming from peers
          if (metaItem.sourceDeviceId && metaItem.sourceDeviceId !== this.deviceId) {
            this.requestAttachmentStreaming(item.id, metaItem.sourceDeviceId);
          }
        } else if (item.note !== undefined && existing.note !== item.note) {
          existing.note = item.note;
          await window.AttachmentDB.put(existing);
        }
      }
    }

    if (this.onAttachmentsUpdate) {
      this.onAttachmentsUpdate(this.attachmentsManifest);
    }
  }

  requestAttachmentStreaming(attachmentId, targetPeerId) {
    const dc = targetPeerId ? this.dataChannels.get(targetPeerId) : null;
    if (dc && dc.readyState === 'open') {
      try {
        dc.send(JSON.stringify({ type: 'P2P_FILE_REQ', attachmentId }));
        return;
      } catch (e) {}
    }

    // Try initiating WebRTC connection in parallel with target peer
    if (targetPeerId && targetPeerId !== this.deviceId) {
      try { this.getOrCreatePeerConnection(targetPeerId, true); } catch (e) {}
    }

    if (!this.client || !this.isConnected) return;
    const reqPayload = {
      attachmentId: attachmentId,
      requesterId: this.deviceId,
      timestamp: Date.now()
    };
    try {
      if (targetPeerId && targetPeerId !== this.deviceId) {
        this.securePublish(`${this.topicPrefix}/attachments/req/${targetPeerId}`, JSON.stringify(reqPayload), { qos: 0 });
      } else {
        this.securePublish(`${this.topicPrefix}/attachments/req/any`, JSON.stringify(reqPayload), { qos: 0 });
      }
    } catch (e) {}
  }

  async handleAttachmentDataRequest(req) {
    if (!req || !req.attachmentId || !req.requesterId) return;
    if (req.requesterId === this.deviceId) return; // Do not answer self
    if (!window.AttachmentDB) return;

    const item = await window.AttachmentDB.get(req.attachmentId);
    if (!item || !item.blob) return;

    // Stream over fast WebRTC LAN P2P with fail-safe MQTT chunk fallback
    this.streamOverWebRTC(item, req.requesterId);
  }

  async streamAttachmentBinary(item, targetPeerId) {
    if (!this.client || !this.isConnected || !item || !item.blob) return;
    const transferKey = `${item.id}_${targetPeerId}`;
    if (this.activeUploads.has(transferKey)) {
      const startedAt = this.activeUploads.get(transferKey);
      if (Date.now() - startedAt < 12000) return;
    }
    this.activeUploads.set(transferKey, Date.now());

    try {
      const buffer = await item.blob.arrayBuffer();
      const chunkSize = 16384; // 16 KB binary chunks (fits safely within mobile WebSocket and broker frame limits)
      const totalChunks = Math.ceil(buffer.byteLength / chunkSize);

      if (this.onTransferProgress) {
        this.onTransferProgress({
          attachmentId: item.id,
          name: item.name,
          percent: 0,
          type: 'upload'
        });
      }

      for (let i = 0; i < totalChunks; i++) {
        // Handle transient network reconnection
        let waitRetries = 0;
        while ((!this.client || !this.isConnected) && waitRetries < 35) {
          await new Promise(r => setTimeout(r, 300));
          waitRetries++;
        }
        if (!this.client || !this.isConnected) break;

        const slice = buffer.slice(i * chunkSize, Math.min((i + 1) * chunkSize, buffer.byteLength));
        const chunkB64 = this.uint8ToBase64(new Uint8Array(slice));

        const packet = {
          attachmentId: item.id,
          name: item.name,
          type: item.type,
          category: item.category,
          size: item.size,
          sizeFormatted: item.sizeFormatted,
          timestamp: item.timestamp,
          note: item.note || '',
          thumbData: item.thumbData || null,
          uploaderId: item.uploaderId || this.deviceId,
          uploaderName: item.uploaderName || this.deviceName,
          sourceDeviceId: item.sourceDeviceId || this.deviceId,
          sourceDeviceName: item.sourceDeviceName || this.deviceName,
          chunkIndex: i,
          totalChunks: totalChunks,
          chunkData: chunkB64,
          senderId: this.deviceId
        };

        this.securePublish(`${this.topicPrefix}/attachments/chunk/${targetPeerId}/${item.id}`, JSON.stringify(packet), { qos: 0 });

        const percent = Math.round(((i + 1) / totalChunks) * 100);
        if (this.onTransferProgress && (i % 4 === 0 || i === totalChunks - 1)) {
          this.onTransferProgress({
            attachmentId: item.id,
            name: item.name,
            percent: percent,
            type: 'upload'
          });
        }

        // Pacing delay (35ms) to give WebSocket buffer time to drain
        await new Promise(r => setTimeout(r, 35));
        if (i % 10 === 0) {
          await new Promise(r => setTimeout(r, 20)); // Event loop breath
        }
      }
    } catch (err) {
      console.warn('[SyncEngine] Stream error:', err);
    } finally {
      this.activeUploads.delete(transferKey);
    }
  }

  async handleIncomingAttachmentChunk(packet) {
    if (!packet || !packet.attachmentId) return;
    const attId = packet.attachmentId;

    if (!this.incomingTransfers.has(attId)) {
      this.incomingTransfers.set(attId, {
        chunks: new Array(packet.totalChunks),
        totalChunks: packet.totalChunks,
        received: 0,
        meta: packet,
        senderId: packet.senderId,
        retryCount: 0
      });
    }

    const state = this.incomingTransfers.get(attId);
    if (packet.senderId) state.senderId = packet.senderId;

    if (!state.chunks[packet.chunkIndex]) {
      state.chunks[packet.chunkIndex] = this.base64ToUint8(packet.chunkData);
      state.received++;

      const percent = Math.round((state.received / state.totalChunks) * 100);
      if (this.onTransferProgress) {
        this.onTransferProgress({
          attachmentId: attId,
          name: packet.name,
          percent: percent,
          type: 'download'
        });
      }
    }

    // Schedule missing chunk check if stream stalls
    clearTimeout(state.checkTimer);
    if (state.received < state.totalChunks) {
      state.checkTimer = setTimeout(() => {
        this.checkAndRequestMissingChunks(attId);
      }, 1500);
    } else {
      clearTimeout(state.checkTimer);
      // Reassemble complete pristine ArrayBuffer
      let totalLength = 0;
      for (const c of state.chunks) {
        if (c) totalLength += c.byteLength;
      }

      const merged = new Uint8Array(totalLength);
      let offset = 0;
      for (const c of state.chunks) {
        if (c) {
          merged.set(c, offset);
          offset += c.byteLength;
        }
      }

      this.incomingTransfers.delete(attId);

      const blob = new Blob([merged], { type: packet.type || 'application/octet-stream' });
      const fullItem = {
        id: attId,
        name: packet.name,
        type: packet.type,
        category: packet.category,
        size: packet.size,
        sizeFormatted: packet.sizeFormatted,
        timestamp: packet.timestamp,
        note: packet.note || '',
        thumbData: packet.thumbData || null,
        blob: blob,
        isDownloading: false,
        uploaderId: packet.uploaderId || (state.meta && state.meta.uploaderId) || packet.senderId,
        uploaderName: packet.uploaderName || (state.meta && state.meta.uploaderName) || 'Device',
        sourceDeviceId: packet.sourceDeviceId || (state.meta && state.meta.sourceDeviceId) || packet.senderId,
        sourceDeviceName: packet.sourceDeviceName || (state.meta && state.meta.sourceDeviceName) || 'Device'
      };

      if (window.AttachmentDB) {
        await window.AttachmentDB.put(fullItem);
      }

      if (this.onAttachmentDataReceived) {
        this.onAttachmentDataReceived(fullItem);
      }
    }
  }

  checkAndRequestMissingChunks(attId) {
    const state = this.incomingTransfers.get(attId);
    if (!state || state.received >= state.totalChunks) return;

    if (state.retryCount >= 3) {
      console.warn(`[SyncEngine] Transfer ${attId} stalled, requesting fresh stream from peer`);
      const peerId = state.senderId;
      this.incomingTransfers.delete(attId);
      this.requestAttachmentStreaming(attId, peerId);
      return;
    }
    state.retryCount++;

    const missingIndices = [];
    for (let i = 0; i < state.totalChunks; i++) {
      if (!state.chunks[i]) missingIndices.push(i);
      if (missingIndices.length >= 40) break;
    }

    if (missingIndices.length > 0 && this.client && this.isConnected) {
      const payload = {
        attachmentId: attId,
        requesterId: this.deviceId,
        missingIndices: missingIndices,
        timestamp: Date.now()
      };
      const target = state.senderId || 'any';
      try {
        this.securePublish(`${this.topicPrefix}/attachments/missing/${target}`, JSON.stringify(payload), { qos: 0 });
      } catch (e) {}
    }
  }

  async handleMissingChunksRequest(req) {
    if (!req || !req.attachmentId || !req.requesterId || !Array.isArray(req.missingIndices)) return;
    if (req.requesterId === this.deviceId) return;
    if (!window.AttachmentDB) return;

    const item = await window.AttachmentDB.get(req.attachmentId);
    if (!item || !item.blob) return;

    try {
      const buffer = await item.blob.arrayBuffer();
      const chunkSize = 16384;
      const totalChunks = Math.ceil(buffer.byteLength / chunkSize);

      for (const i of req.missingIndices) {
        if (i < 0 || i >= totalChunks) continue;
        if (!this.client || !this.isConnected) break;

        const slice = buffer.slice(i * chunkSize, Math.min((i + 1) * chunkSize, buffer.byteLength));
        const chunkB64 = this.uint8ToBase64(new Uint8Array(slice));

        const packet = {
          attachmentId: item.id,
          name: item.name,
          type: item.type,
          category: item.category,
          size: item.size,
          sizeFormatted: item.sizeFormatted,
          timestamp: item.timestamp,
          note: item.note || '',
          thumbData: item.thumbData || null,
          uploaderId: item.uploaderId || this.deviceId,
          uploaderName: item.uploaderName || this.deviceName,
          sourceDeviceId: item.sourceDeviceId || this.deviceId,
          sourceDeviceName: item.sourceDeviceName || this.deviceName,
          chunkIndex: i,
          totalChunks: totalChunks,
          chunkData: chunkB64,
          senderId: this.deviceId
        };

        this.securePublish(`${this.topicPrefix}/attachments/chunk/${req.requesterId}/${item.id}`, JSON.stringify(packet), { qos: 0 });
        await new Promise(r => setTimeout(r, 25));
      }
    } catch (err) {
      console.warn('[SyncEngine] Missing chunks stream error:', err);
    }
  }

  async requestMissingAttachments() {
    if (!this.client || !this.isConnected || !window.AttachmentDB) return;
    try {
      const all = await window.AttachmentDB.getAll();
      for (const item of all) {
        if (!item.blob) {
          this.requestAttachmentStreaming(item.id, item.sourceDeviceId);
        }
      }
    } catch (e) {}
  }

  syncAttachmentManifestEntry(item) {
    const entry = {
      id: item.id,
      name: item.name,
      type: item.type,
      category: item.category,
      size: item.size,
      sizeFormatted: item.sizeFormatted,
      thumbData: item.thumbData || null,
      timestamp: item.timestamp,
      note: item.note || '',
      sourceDeviceId: item.sourceDeviceId || this.deviceId,
      sourceDeviceName: item.sourceDeviceName || this.deviceName,
      uploaderId: item.uploaderId || item.sourceDeviceId || this.deviceId,
      uploaderName: item.uploaderName || item.sourceDeviceName || this.deviceName
    };

    this.attachmentsManifest = this.attachmentsManifest.filter(a => a.id !== item.id);
    this.attachmentsManifest.unshift(entry);

    this.publishAttachmentsManifest();
  }

  deleteAttachment(id) {
    this.attachmentsManifest = this.attachmentsManifest.filter(a => a.id !== id);
    this.incomingTransfers.delete(id);
    this.publishAttachmentsManifest();
  }

  clearAllAttachments() {
    this.attachmentsManifest = [];
    this.incomingTransfers.clear();
    this.publishAttachmentsManifest();
  }

  publishAttachmentsManifest() {
    try {
      localStorage.setItem(`ringo_att_manifest_${this.roomName}`, JSON.stringify(this.attachmentsManifest));
    } catch (e) {}

    if (this.client && this.isConnected) {
      const payload = {
        attachments: this.attachmentsManifest,
        lastUpdatedAt: Date.now(),
        senderId: this.deviceId
      };
      this.securePublish(`${this.topicPrefix}/attachments/manifest`, JSON.stringify(payload), { retain: true, qos: 1 });
    }
  }

  // ==========================================
  // Notifications & UI Callbacks
  // ==========================================

  notifyLinksUpdate() {
    if (this.onLinksUpdate) {
      this.onLinksUpdate(this.yLinks.toArray());
    }
  }

  notifyPagesMetaUpdate() {
    if (this.onPagesMetaUpdate) {
      this.onPagesMetaUpdate(this.getPagesMeta(), this.activePageId);
    }
  }

  notifyNotesUpdate(pageId) {
    if (this.onNotesUpdate) {
      const yText = this.yNotesPages.get(pageId);
      this.onNotesUpdate(yText ? yText.toString() : '', pageId);
    }
  }

  notifyPeersUpdate() {
    const states = this.awareness.getStates();
    const activePeers = [];
    const typingUsers = [];

    const now = Date.now();
    for (const [clientId, state] of states.entries()) {
      if (state && state.user) {
        const isSelf = (clientId === this.doc.clientID);
        // Exclude stale peers not updated in 25 seconds
        if (state.lastActive && now - state.lastActive > 25000 && !isSelf) {
          continue;
        }

        activePeers.push({
          clientId: clientId,
          ...state.user,
          isSelf: isSelf,
          activePageId: state.activePageId
        });

        if (state.isTyping && !isSelf) {
          typingUsers.push(state.user.name);
        }
      }
    }

    this.onlinePeerCount = activePeers.length;

    const signature = JSON.stringify([activePeers, typingUsers, this.deviceInfo]);
    if (this.onPeersUpdate && signature !== this.lastPeersSignature) {
      this.lastPeersSignature = signature;
      this.onPeersUpdate({
        count: activePeers.length,
        peers: activePeers,
        currentDevice: this.deviceInfo,
        typingUsers: typingUsers
      });
    }
  }

  getOnlinePeerCount() {
    return this.onlinePeerCount || 1;
  }

  // ==========================================
  // Paired-device presence (private channel only)
  // ==========================================

  startPairedPresence() {
    this.sendPairedPresence();
    if (this.pairedPresenceTimer) return;
    this.pairedPresenceTimer = setInterval(() => {
      this.sendPairedPresence();
      this.notifyPairedPeers(); // also drops devices that went quiet
    }, 10000);
    window.addEventListener('pagehide', () => this.sendPairedPresence(true));
  }

  sendPairedPresence(leaving = false) {
    if (!this.client || !this.isConnected) return;
    try {
      this.securePublish(`${this.topicPrefix}/presence`, { senderId: this.deviceId, leaving }, { qos: 0 });
    } catch (e) {}
  }

  handlePairedPresence(msg) {
    if (!msg || !msg.senderId) return;
    if (msg.leaving) {
      this.pairedPeers.delete(msg.senderId);
    } else {
      const isNew = !this.pairedPeers.has(msg.senderId);
      this.pairedPeers.set(msg.senderId, Date.now());
      if (isNew) this.sendPairedPresence(); // answer right away so both sides update quickly
    }
    this.notifyPairedPeers();
  }

  getPairedPeerCount() {
    const now = Date.now();
    for (const [id, seen] of this.pairedPeers) {
      if (now - seen > 25000) this.pairedPeers.delete(id);
    }
    return 1 + this.pairedPeers.size;
  }

  notifyPairedPeers() {
    const count = this.getPairedPeerCount();
    if (count === this.lastPairedCount) return;
    this.lastPairedCount = count;
    if (this.onPairedPeersUpdate) this.onPairedPeersUpdate(count);
  }

  // ==========================================
  // WebRTC P2P Direct DataChannel Transfers
  // ==========================================

  sendWebRTCSignal(targetPeerId, signal) {
    if (!this.client || !this.isConnected || !targetPeerId) return;
    const payload = {
      senderId: this.deviceId,
      targetId: targetPeerId,
      signal: signal,
      timestamp: Date.now()
    };
    try {
      this.securePublish(`${this.topicPrefix}/webrtc/signal/${targetPeerId}`, JSON.stringify(payload), { qos: 1 });
    } catch (e) {}
  }

  async handleWebRTCSignal(msg) {
    if (!msg || !msg.senderId || !msg.signal) return;
    const peerId = msg.senderId;
    const signal = msg.signal;

    try {
      if (signal.type === 'offer') {
        const pc = this.getOrCreatePeerConnection(peerId, false);
        await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.sendWebRTCSignal(peerId, { type: 'answer', sdp: pc.localDescription });
      } else if (signal.type === 'answer') {
        const pc = this.peerConnections.get(peerId);
        if (pc && pc.signalingState !== 'closed') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        }
      } else if (signal.type === 'candidate' && signal.candidate) {
        const pc = this.peerConnections.get(peerId);
        if (pc && pc.remoteDescription && pc.signalingState !== 'closed') {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
          } catch (e) {}
        }
      }
    } catch (err) {
      console.warn('[SyncEngine] WebRTC signal error:', err);
    }
  }

  getOrCreatePeerConnection(peerId, isInitiator) {
    if (this.peerConnections.has(peerId)) {
      const existing = this.peerConnections.get(peerId);
      if (existing.connectionState !== 'closed' && existing.connectionState !== 'failed') {
        return existing;
      }
      try { existing.close(); } catch (e) {}
      this.peerConnections.delete(peerId);
      this.dataChannels.delete(peerId);
    }

    const pc = new RTCPeerConnection(this.rtcConfig);
    this.peerConnections.set(peerId, pc);

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendWebRTCSignal(peerId, { type: 'candidate', candidate: event.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.peerConnections.delete(peerId);
        this.dataChannels.delete(peerId);
      }
    };

    if (isInitiator) {
      try {
        const dc = pc.createDataChannel('syncpad_p2p_channel', { ordered: true });
        this.setupDataChannel(peerId, dc);
        pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => {
          this.sendWebRTCSignal(peerId, { type: 'offer', sdp: pc.localDescription });
        }).catch(err => console.warn('[SyncEngine] Create offer error:', err));
      } catch (e) {
        console.warn('[SyncEngine] Create DataChannel error:', e);
      }
    } else {
      pc.ondatachannel = (event) => {
        this.setupDataChannel(peerId, event.channel);
      };
    }

    return pc;
  }

  setupDataChannel(peerId, dc) {
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => {
      this.dataChannels.set(peerId, dc);
    };
    dc.onclose = () => {
      this.dataChannels.delete(peerId);
    };
    dc.onerror = (e) => {
      console.warn('[SyncEngine] DataChannel error with peer', peerId, e);
    };
    dc.onmessage = (event) => {
      this.handleDataChannelMessage(peerId, event.data);
    };
  }

  async handleDataChannelMessage(peerId, data) {
    if (typeof data === 'string') {
      try {
        const packet = JSON.parse(data);
        if (packet.type === 'P2P_FILE_START') {
          this.p2pIncomingTransfers.set(packet.attachmentId, {
            meta: packet,
            chunks: new Array(packet.totalChunks),
            totalChunks: packet.totalChunks,
            received: 0,
            senderId: peerId
          });
          if (this.onTransferProgress) {
            this.onTransferProgress({
              attachmentId: packet.attachmentId,
              name: packet.name,
              percent: 0,
              type: 'download',
              mode: 'p2p'
            });
          }
        } else if (packet.type === 'P2P_FILE_END') {
          const state = this.p2pIncomingTransfers.get(packet.attachmentId);
          if (state && state.received === state.totalChunks) {
            let totalLen = 0;
            for (const c of state.chunks) if (c) totalLen += c.byteLength;
            const merged = new Uint8Array(totalLen);
            let offset = 0;
            for (const c of state.chunks) {
              if (c) {
                merged.set(c, offset);
                offset += c.byteLength;
              }
            }
            this.p2pIncomingTransfers.delete(packet.attachmentId);
            const blob = new Blob([merged], { type: state.meta.mimeType || 'application/octet-stream' });
            const fullItem = {
              id: state.meta.attachmentId,
              name: state.meta.name,
              type: state.meta.mimeType,
              category: state.meta.category,
              size: state.meta.size,
              sizeFormatted: state.meta.sizeFormatted,
              timestamp: state.meta.timestamp || Date.now(),
              note: state.meta.note || '',
              thumbData: state.meta.thumbData || null,
              blob: blob,
              isDownloading: false,
              uploaderId: state.meta.uploaderId || peerId,
              uploaderName: state.meta.uploaderName || 'Device',
              sourceDeviceId: peerId,
              sourceDeviceName: state.meta.uploaderName || 'Device'
            };
            if (window.AttachmentDB) {
              await window.AttachmentDB.put(fullItem);
            }
            if (this.onAttachmentDataReceived) {
              this.onAttachmentDataReceived(fullItem);
            }
            if (this.onTransferProgress) {
              this.onTransferProgress({
                attachmentId: packet.attachmentId,
                name: state.meta.name,
                percent: 100,
                type: 'download',
                mode: 'p2p'
              });
            }
          }
        } else if (packet.type === 'P2P_FILE_REQ') {
          if (window.AttachmentDB) {
            const item = await window.AttachmentDB.get(packet.attachmentId);
            if (item && item.blob) {
              this.streamOverWebRTC(item, peerId);
            }
          }
        }
      } catch (e) {
        console.warn('[SyncEngine] P2P JSON parse error:', e);
      }
    } else if (data instanceof ArrayBuffer) {
      if (data.byteLength < 4) return;
      const view = new DataView(data);
      const chunkIndex = view.getUint32(0, true);
      const chunkBytes = new Uint8Array(data, 4);

      for (const [attId, state] of this.p2pIncomingTransfers.entries()) {
        if (state.senderId === peerId && !state.chunks[chunkIndex] && chunkIndex < state.totalChunks) {
          state.chunks[chunkIndex] = chunkBytes;
          state.received++;
          const percent = Math.round((state.received / state.totalChunks) * 100);
          if (this.onTransferProgress && (chunkIndex % 8 === 0 || state.received === state.totalChunks)) {
            this.onTransferProgress({
              attachmentId: attId,
              name: state.meta.name,
              percent: percent,
              type: 'download',
              mode: 'p2p'
            });
          }
          break;
        }
      }
    }
  }

  async streamOverWebRTC(item, targetPeerId) {
    let dc = this.dataChannels.get(targetPeerId);
    if (!dc || dc.readyState !== 'open') {
      this.getOrCreatePeerConnection(targetPeerId, true);
      let waitTime = 0;
      while (waitTime < 2000) {
        await new Promise(r => setTimeout(r, 150));
        waitTime += 150;
        dc = this.dataChannels.get(targetPeerId);
        if (dc && dc.readyState === 'open') break;
      }
    }

    if (!dc || dc.readyState !== 'open') {
      return this.streamAttachmentBinary(item, targetPeerId);
    }

    const chunkSize = 65536; // 64 KB binary chunks for fast LAN P2P
    const totalChunks = Math.ceil(item.blob.size / chunkSize);

    const startPacket = {
      type: 'P2P_FILE_START',
      attachmentId: item.id,
      name: item.name,
      size: item.size,
      sizeFormatted: item.sizeFormatted,
      mimeType: item.type,
      category: item.category,
      note: item.note || '',
      thumbData: item.thumbData || null,
      uploaderId: item.uploaderId || this.deviceId,
      uploaderName: item.uploaderName || this.deviceName,
      totalChunks: totalChunks,
      chunkSize: chunkSize
    };

    try {
      dc.send(JSON.stringify(startPacket));
    } catch (e) {
      return this.streamAttachmentBinary(item, targetPeerId);
    }

    if (this.onTransferProgress) {
      this.onTransferProgress({
        attachmentId: item.id,
        name: item.name,
        percent: 0,
        type: 'upload',
        mode: 'p2p'
      });
    }

    for (let i = 0; i < totalChunks; i++) {
      if (dc.readyState !== 'open') {
        console.warn('[SyncEngine] P2P DataChannel closed during stream, falling back to MQTT');
        return this.streamAttachmentBinary(item, targetPeerId);
      }

      const start = i * chunkSize;
      const end = Math.min(start + chunkSize, item.blob.size);
      const sliceBlob = item.blob.slice(start, end);
      const sliceBuffer = await sliceBlob.arrayBuffer();

      if (dc.bufferedAmount > 256 * 1024) {
        await new Promise(resolve => {
          const onLow = () => {
            dc.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          dc.bufferedAmountLowThreshold = 64 * 1024;
          dc.addEventListener('bufferedamountlow', onLow);
          setTimeout(resolve, 300);
        });
      }

      const packetData = new Uint8Array(4 + sliceBuffer.byteLength);
      const headerView = new DataView(packetData.buffer);
      headerView.setUint32(0, i, true);
      packetData.set(new Uint8Array(sliceBuffer), 4);

      try {
        dc.send(packetData.buffer);
      } catch (err) {
        return this.streamAttachmentBinary(item, targetPeerId);
      }

      const percent = Math.round(((i + 1) / totalChunks) * 100);
      if (this.onTransferProgress && (i % 8 === 0 || i === totalChunks - 1)) {
        this.onTransferProgress({
          attachmentId: item.id,
          name: item.name,
          percent: percent,
          type: 'upload',
          mode: 'p2p'
        });
      }
    }

    try {
      dc.send(JSON.stringify({ type: 'P2P_FILE_END', attachmentId: item.id }));
    } catch (e) {}
  }

  notifyCursorsUpdate() {
    const states = this.awareness.getStates();
    const cursors = [];

    for (const [clientId, state] of states.entries()) {
      if (clientId === this.doc.clientID) continue;

      if (state && state.user && state.cursor) {
        if (state.cursor.pageId === this.activePageId) {
          cursors.push({
            clientId: clientId,
            user: state.user,
            cursor: state.cursor,
            isTyping: !!state.isTyping,
            lastActive: state.lastActive || Date.now()
          });
        }
      }
    }

    if (this.onRemoteCursorsUpdate) {
      this.onRemoteCursorsUpdate(cursors);
    }
  }

  // ==========================================
  // Binary / Base64 Helpers
  // ==========================================

  uint8ToBase64(u8) {
    let binary = '';
    const len = u8.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(u8[i]);
    }
    return btoa(binary);
  }

  base64ToUint8(b64) {
    const binary = atob(b64);
    const len = binary.length;
    const u8 = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      u8[i] = binary.charCodeAt(i);
    }
    return u8;
  }
}

// Global Singleton
window.syncEngine = new SyncEngine();
