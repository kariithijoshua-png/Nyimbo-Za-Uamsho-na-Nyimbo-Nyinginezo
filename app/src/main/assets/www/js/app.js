(function () {
  "use strict";

  var STORAGE_FONT = "nzu_font_size";
  var STORAGE_TRANS = "nzu_transition";
  var STORAGE_BOOK = "nzu_book";
  var STORAGE_FAVORITES = "nzu_favorites";
  var STORAGE_NIGHT = "nzu_night_mode";
  var AUDIO_DB_NAME = "nzu_audio_db";
  var AUDIO_STORE = "tracks";
  var MIN_FONT = 12;
  var MAX_FONT = 32;
  var DEFAULT_FONT = 16;
  var DEFAULT_TRANS = "slide";
  var DEFAULT_BOOK = "uamsho";
  var AUDIO_MAP = window.UAMSHO_AUDIO || {};

  var BOOKS = window.BOOKS || {};
  var BOOK_ORDER = ["uamsho", "injili", "worship"];
  var THEMES = {
    uamsho: { color: "#5C6BC0" },
    injili: { color: "#787269" },
    worship: { color: "#2B7B87" }
  };
  var NIGHT_THEME_COLOR = "#161A2E";

  var currentBookId = DEFAULT_BOOK;
  var songs = [];
  var currentIndex = 0;
  var filtered = [];
  var fontSize = DEFAULT_FONT;
  var transitionType = DEFAULT_TRANS;
  var nightMode = false;
  var arrowsTimer = null;
  var drawerOpen = false;
  var currentScreen = "list";
  var splashDone = false;
  var lastScreen = "list";
  var favorites = { uamsho: [], injili: [], worship: [] };

  var $ = function (id) { return document.getElementById(id); };

  function closestEl(el, selector) {
    if (!el) return null;
    if (el.closest) return el.closest(selector);
    while (el && el.nodeType === 1) {
      if (el.id === "audio-player" && selector === "#audio-player") return el;
      if (el.matches && el.matches(selector)) return el;
      el = el.parentElement;
    }
    return null;
  }

  var splash = $("splash");
  var app = $("app");
  var songListEl = $("song-list");
  var searchInput = $("search-input");
  var searchInputSong = $("search-input-song");
  var screenList = $("screen-list");
  var screenSong = $("screen-song");
  var screenSettings = $("screen-settings");
  var songTitleEl = $("song-title");
  var songStageEl = $("song-stage");
  var songBodyEl = $("song-body");
  var navPrev = $("nav-prev");
  var navNext = $("nav-next");
  var drawer = $("drawer");
  var backdrop = $("drawer-backdrop");
  var exitModal = $("exit-modal");
  var fontValue = $("font-value");
  var audioPlayer = $("audio-player");
  var audioDownloadBtn = $("audio-download");
  var audioDownloadLabel = $("audio-download-label");
  var audioDownloadIcon = $("audio-download-icon");
  var audioPlayBtn = $("audio-play");
  var audioPlayLabel = $("audio-play-label");
  var audioPlayIcon = $("audio-play-icon");
  var audioSeek = $("audio-seek");
  var audioCurrentEl = $("audio-current");
  var audioDurationEl = $("audio-duration");

  var audioEl = new Audio();
  audioEl.preload = "auto";
  audioEl.setAttribute("playsinline", "true");
  audioEl.setAttribute("webkit-playsinline", "true");
  audioEl.controls = false;
  audioEl.autoplay = false;
  try { audioEl.crossOrigin = "anonymous"; } catch (e) {}
  var audioDbPromise = null;
  var audioMemCache = {};
  var audioSongNumber = null;
  var audioBlobUrl = null;
  var audioDownloaded = false;
  var audioDownloading = false;
  var audioSeeking = false;
  var audioSeekValue = 0;
  var AUDIO_SEEK_MAX = 1000;
  var audioInFlight = {};
  var audioWantPlay = false;
  var audioResumeTimer = null;
  var audioUseNativePlayer = false;
  var audioNativePlaying = false;
  var audioNativeCurrent = 0;
  var audioNativeDuration = 0;

  var ICON_DOWNLOAD = '<path fill="currentColor" d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>';
  var ICON_CHECK = '<path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/>';
  var ICON_PLAY = '<path fill="currentColor" d="M8 5v14l11-7z"/>';
  var ICON_PAUSE = '<path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/>';

  function currentBook() {
    return BOOKS[currentBookId] || BOOKS[DEFAULT_BOOK] || { songs: [], searchHint: "Tafuta wimbo", name: "" };
  }

  function audioKey(number) {
    return "uamsho-" + String(number);
  }

  function driveDownloadUrl(fileId) {
    return "https://drive.usercontent.google.com/download?id=" + encodeURIComponent(fileId) + "&export=download&confirm=t";
  }

  function hasNativeAudio() {
    try {
      return !!(window.AndroidBridge && AndroidBridge.hasNativeAudio());
    } catch (e) {
      return false;
    }
  }

  function hasNativePlayer() {
    try {
      return !!(window.AndroidBridge && AndroidBridge.playAudio);
    } catch (e) {
      return false;
    }
  }

  function nativeAudioUrl(number) {
    try {
      if (!hasNativeAudio()) return "";
      var key = audioKey(number);
      if (AndroidBridge.hasAudio(key)) return AndroidBridge.audioUrl(key) || "";
    } catch (e) {}
    return "";
  }

  function formatTime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return "0:00";
    var total = Math.floor(seconds);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }

  function openAudioDb() {
    if (audioDbPromise) return audioDbPromise;
    audioDbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error("no-idb"));
        return;
      }
      var req = indexedDB.open(AUDIO_DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(AUDIO_STORE)) {
          db.createObjectStore(AUDIO_STORE);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return audioDbPromise;
  }

  function idbGet(key) {
    return openAudioDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(AUDIO_STORE, "readonly");
        var req = tx.objectStore(AUDIO_STORE).get(key);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return null; });
  }

  function idbPut(key, blob) {
    return openAudioDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(AUDIO_STORE, "readwrite");
        tx.objectStore(AUDIO_STORE).put(blob, key);
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function revokeAudioUrl() {
    if (audioBlobUrl) {
      try { URL.revokeObjectURL(audioBlobUrl); } catch (e) {}
      audioBlobUrl = null;
    }
  }

  function clearAudioResumeTimer() {
    if (audioResumeTimer) {
      clearTimeout(audioResumeTimer);
      audioResumeTimer = null;
    }
  }

  function resumeAudioPlayback() {
    if (!audioWantPlay || !audioDownloaded) return;
    if (!audioEl.paused) return;
    var playPromise = audioEl.play();
    if (playPromise && playPromise.catch) {
      playPromise.catch(function () {
        clearAudioResumeTimer();
        audioResumeTimer = setTimeout(resumeAudioPlayback, 250);
      });
    }
  }

  function stopAudioPlayback() {
    audioWantPlay = false;
    audioNativePlaying = false;
    audioNativeCurrent = 0;
    clearAudioResumeTimer();
    if (hasNativePlayer()) {
      try { AndroidBridge.stopAudio(); } catch (e) {}
    }
    try {
      audioEl.pause();
      audioEl.currentTime = 0;
    } catch (e) {}
    audioEl.removeAttribute("src");
    try { audioEl.load(); } catch (e2) {}
    revokeAudioUrl();
  }

  function updateSeekFill(ratio) {
    var pct = Math.round(Math.min(1, Math.max(0, ratio)) * 1000) / 10;
    audioSeek.style.setProperty("--seek-pct", pct + "%");
  }

  function setSeekEnabled(enabled) {
    if (enabled) audioSeek.removeAttribute("aria-disabled");
    else audioSeek.setAttribute("aria-disabled", "true");
  }

  function isSeekEnabled() {
    return audioSeek.getAttribute("aria-disabled") !== "true";
  }

  function setSeekProgress(current, duration) {
    var ratio = duration > 0 ? Math.min(1, Math.max(0, current / duration)) : 0;
    if (!audioSeeking) {
      audioSeekValue = ratio;
      audioSeek.setAttribute("aria-valuenow", String(Math.round(ratio * AUDIO_SEEK_MAX)));
      updateSeekFill(ratio);
    }
    audioCurrentEl.textContent = formatTime(current);
    audioDurationEl.textContent = formatTime(duration);
  }

  function setPlayUi(playing) {
    if (playing) {
      audioPlayLabel.textContent = "Simamisha";
      audioPlayIcon.innerHTML = ICON_PAUSE;
    } else {
      audioPlayLabel.textContent = "Cheza";
      audioPlayIcon.innerHTML = ICON_PLAY;
    }
  }

  function setDownloadUi(state) {
    audioDownloadBtn.classList.remove("downloaded", "busy");
    audioDownloadBtn.disabled = false;
    if (state === "downloaded") {
      audioDownloadLabel.textContent = "Imepakuliwa";
      audioDownloadIcon.innerHTML = ICON_DOWNLOAD;
      audioDownloadBtn.classList.add("downloaded");
      audioDownloadBtn.disabled = true;
    } else if (state === "busy") {
      audioDownloadLabel.textContent = "Inapakua...";
      audioDownloadIcon.innerHTML = ICON_DOWNLOAD;
      audioDownloadBtn.classList.add("busy");
      audioDownloadBtn.disabled = true;
    } else {
      audioDownloadLabel.textContent = "Pakua";
      audioDownloadIcon.innerHTML = ICON_DOWNLOAD;
    }
  }

  function setPlayEnabled(enabled) {
    audioPlayBtn.disabled = !enabled;
    if (enabled) audioPlayBtn.classList.add("enabled");
    else audioPlayBtn.classList.remove("enabled");
    if (!enabled) setPlayUi(false);
  }

  function resetAudioUi() {
    setDownloadUi("idle");
    setPlayEnabled(false);
    setSeekEnabled(false);
    audioSeekValue = 0;
    audioSeek.setAttribute("aria-valuenow", "0");
    updateSeekFill(0);
    audioCurrentEl.textContent = "0:00";
    audioDurationEl.textContent = "0:00";
    setPlayUi(false);
  }

  function hideAudioPlayer() {
    stopAudioPlayback();
    audioSongNumber = null;
    audioDownloaded = false;
    audioDownloading = false;
    audioUseNativePlayer = false;
    audioNativePlaying = false;
    audioNativeCurrent = 0;
    audioNativeDuration = 0;
    audioPlayer.hidden = true;
    screenSong.classList.remove("has-audio");
    resetAudioUi();
  }

  function attachBlob(blob) {
    revokeAudioUrl();
    audioBlobUrl = URL.createObjectURL(blob);
    audioEl.src = audioBlobUrl;
    try { audioEl.load(); } catch (e) {}
  }

  function attachNativeUrl(url) {
    revokeAudioUrl();
    audioEl.src = url;
    try { audioEl.load(); } catch (e) {}
  }

  function markReadyFromUrl(url) {
    audioDownloaded = true;
    audioUseNativePlayer = hasNativePlayer();
    if (!audioUseNativePlayer) attachNativeUrl(url);
    setDownloadUi("downloaded");
    setPlayEnabled(true);
    setSeekEnabled(true);
  }

  function cacheBlob(number, blob) {
    audioMemCache[audioKey(number)] = blob;
    idbPut(audioKey(number), blob).catch(function () {});
  }

  function getCachedBlob(number) {
    var key = audioKey(number);
    if (audioMemCache[key]) return Promise.resolve(audioMemCache[key]);
    return idbGet(key).then(function (blob) {
      if (blob) audioMemCache[key] = blob;
      return blob || null;
    });
  }

  function markReady(blob) {
    audioDownloaded = true;
    audioUseNativePlayer = false;
    attachBlob(blob);
    setDownloadUi("downloaded");
    setPlayEnabled(true);
    setSeekEnabled(true);
  }

  function syncAudioForSong(song) {
    stopAudioPlayback();
    audioDownloaded = false;
    audioDownloading = false;
    audioUseNativePlayer = false;
    audioNativePlaying = false;
    audioNativeCurrent = 0;
    audioNativeDuration = 0;
    resetAudioUi();

    if (currentBookId !== "uamsho" || !song) {
      hideAudioPlayer();
      return;
    }

    var fileId = AUDIO_MAP[String(song.number)];
    if (!fileId) {
      hideAudioPlayer();
      return;
    }

    audioSongNumber = song.number;
    audioPlayer.hidden = false;
    screenSong.classList.add("has-audio");

    var nativeUrl = nativeAudioUrl(song.number);
    if (nativeUrl) {
      markReadyFromUrl(nativeUrl);
      return;
    }

    getCachedBlob(song.number).then(function (blob) {
      if (audioSongNumber !== song.number) return;
      if (blob) {
        markReady(blob);
        return;
      }
      if (audioInFlight[audioKey(song.number)]) {
        audioDownloading = true;
        setDownloadUi("busy");
      }
    });
  }

  function xhrGetBlob(url, onProgress) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", url, true);
      xhr.responseType = "blob";
      xhr.withCredentials = false;
      xhr.onprogress = function (ev) {
        if (!onProgress || !ev.lengthComputable || !ev.total) return;
        onProgress(ev.loaded / ev.total);
      };
      xhr.onload = function () {
        var blob = xhr.response;
        var type = "";
        try {
          type = ((xhr.getResponseHeader("content-type") || (blob && blob.type) || "") + "").toLowerCase();
        } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && blob && blob.size >= 1024 && type.indexOf("text/html") === -1) {
          resolve(blob);
          return;
        }
        reject(new Error("bad-response"));
      };
      xhr.onerror = function () { reject(new Error("network")); };
      xhr.send();
    });
  }

  function fetchDriveBlob(fileId, onProgress) {
    var urls = [
      driveDownloadUrl(fileId),
      "https://drive.google.com/uc?export=download&id=" + encodeURIComponent(fileId)
    ];
    function get(i) {
      return xhrGetBlob(urls[i], onProgress).catch(function (err) {
        if (i + 1 < urls.length) return get(i + 1);
        throw err;
      });
    }
    return get(0);
  }

  window.onNativeAudioProgress = function (number, percent) {
    if (String(audioSongNumber) !== String(number)) return;
    audioDownloadLabel.textContent = "Inapakua " + percent + "%";
  };

    window.onNativeAudioTime = function (currentMs, durationMs) {
      audioNativeCurrent = (currentMs || 0) / 1000;
      audioNativeDuration = (durationMs || 0) / 1000;
      if (!audioDownloaded) return;
      setSeekProgress(audioNativeCurrent, audioNativeDuration);
    };

    window.onNativeAudioState = function (state) {
      if (state === "playing") {
        audioNativePlaying = true;
        audioWantPlay = true;
        setPlayUi(true);
      } else if (state === "paused" || state === "stopped") {
        audioNativePlaying = false;
        setPlayUi(false);
      } else if (state === "ended") {
        audioWantPlay = false;
        audioNativePlaying = false;
        audioNativeCurrent = 0;
        setPlayUi(false);
        setSeekProgress(0, audioNativeDuration || 0);
      } else if (state === "error") {
        audioNativePlaying = false;
        setPlayUi(false);
      }
    };

    window.onNativeAudioDone = function (number, ok, url) {
    var key = audioKey(number);
    delete audioInFlight[key];
    if (String(audioSongNumber) !== String(number)) return;
    audioDownloading = false;
    if (ok && url) {
      markReadyFromUrl(url);
    } else {
      setDownloadUi("idle");
      setPlayEnabled(false);
    }
  };

  function downloadCurrentAudio() {
    var song = songs[currentIndex];
    if (!song || audioDownloading || audioDownloaded) return;
    var fileId = AUDIO_MAP[String(song.number)];
    if (!fileId) return;
    var key = audioKey(song.number);
    if (audioInFlight[key]) return;

    audioDownloading = true;
    audioInFlight[key] = true;
    setDownloadUi("busy");
    audioDownloadLabel.textContent = "Inapakua...";

    if (hasNativeAudio()) {
      try {
        AndroidBridge.downloadAudio(fileId, key, String(song.number));
        return;
      } catch (e) {
        delete audioInFlight[key];
        audioDownloading = false;
        setDownloadUi("idle");
        setPlayEnabled(false);
        return;
      }
    }

    fetchDriveBlob(fileId, function (ratio) {
      if (audioSongNumber !== song.number) return;
      audioDownloadLabel.textContent = "Inapakua " + Math.round(ratio * 100) + "%";
    })
      .then(function (blob) {
        cacheBlob(song.number, blob);
        delete audioInFlight[key];
        if (audioSongNumber !== song.number) return;
        audioDownloading = false;
        markReady(blob);
      })
      .catch(function () {
        delete audioInFlight[key];
        if (audioSongNumber !== song.number) return;
        audioDownloading = false;
        setDownloadUi("idle");
        setPlayEnabled(false);
      });
  }

  function isAudioPaused() {
    if (audioUseNativePlayer) return !audioNativePlaying;
    return audioEl.paused;
  }

  function togglePlayback() {
    if (!audioDownloaded || audioPlayBtn.disabled) return;
    if (isAudioPaused()) {
      audioWantPlay = true;
      if (audioUseNativePlayer) {
        try {
          var key = audioKey(audioSongNumber);
          if (audioNativePlaying === false && audioNativeCurrent > 0) {
            AndroidBridge.resumeAudio();
          } else {
            AndroidBridge.playAudio(key);
          }
          audioNativePlaying = true;
          setPlayUi(true);
        } catch (e) {
          audioUseNativePlayer = false;
          resumeAudioPlayback();
        }
      } else {
        resumeAudioPlayback();
      }
    } else {
      audioWantPlay = false;
      clearAudioResumeTimer();
      if (audioUseNativePlayer) {
        try { AndroidBridge.pauseAudio(); } catch (e) {}
        audioNativePlaying = false;
        setPlayUi(false);
      } else {
        audioEl.pause();
      }
    }
  }

  function loadSettings() {
    try {
      var f = parseInt(localStorage.getItem(STORAGE_FONT), 10);
      if (!isNaN(f) && f >= MIN_FONT && f <= MAX_FONT) fontSize = f;
      var t = localStorage.getItem(STORAGE_TRANS);
      if (t === "flip" || t === "slide" || t === "fade") transitionType = t;
      var b = localStorage.getItem(STORAGE_BOOK);
      if (BOOKS[b]) currentBookId = b;
      var n = localStorage.getItem(STORAGE_NIGHT);
      nightMode = n === "1" || n === "true";
    } catch (e) {}
    loadFavorites();
    applyFont();
    syncTransitionUI();
    applyNightMode();
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_FONT, String(fontSize));
      localStorage.setItem(STORAGE_TRANS, transitionType);
      localStorage.setItem(STORAGE_BOOK, currentBookId);
      localStorage.setItem(STORAGE_NIGHT, nightMode ? "1" : "0");
    } catch (e) {}
  }

  function loadFavorites() {
    try {
      var raw = localStorage.getItem(STORAGE_FAVORITES);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          BOOK_ORDER.forEach(function (b) {
            if (Array.isArray(parsed[b])) {
              favorites[b] = parsed[b].map(function (n) { return parseInt(n, 10); }).filter(function (n) { return !isNaN(n); });
            }
          });
        }
      }
    } catch (e) {}
  }

  function saveFavorites() {
    try {
      localStorage.setItem(STORAGE_FAVORITES, JSON.stringify(favorites));
    } catch (e) {}
  }

  function isFavorite(bookId, songNumber) {
    var list = favorites[bookId] || [];
    return list.indexOf(songNumber) !== -1;
  }

  function toggleFavorite(bookId, songNumber) {
    var list = favorites[bookId] || [];
    var idx = list.indexOf(songNumber);
    var nowFav;
    if (idx === -1) {
      list.push(songNumber);
      list.sort(function (a, b) { return a - b; });
      nowFav = true;
    } else {
      list.splice(idx, 1);
      nowFav = false;
    }
    favorites[bookId] = list;
    saveFavorites();
    return nowFav;
  }

  function updateFavToggle() {
    var btn = $("fav-toggle");
    if (!btn) return;
    var song = songs[currentIndex];
    if (!song) {
      btn.classList.remove("is-favorite");
      return;
    }
    if (isFavorite(currentBookId, song.number)) {
      btn.classList.add("is-favorite");
    } else {
      btn.classList.remove("is-favorite");
    }
  }

  function renderFavoritesPage() {
    BOOK_ORDER.forEach(function (bookId) {
      var book = BOOKS[bookId];
      if (!book) return;
      var listEl = document.querySelector('.fav-song-list[data-book="' + bookId + '"]');
      var emptyEl = listEl ? listEl.parentElement.querySelector(".fav-empty") : null;
      if (!listEl) return;
      var nums = favorites[bookId] || [];
      var html = "";
      var songMap = {};
      (book.songs || []).forEach(function (s) { songMap[s.number] = s; });
      nums.forEach(function (num) {
        var s = songMap[num];
        if (s) {
          html += '<button type="button" class="song-item fav-song-item" data-book="' + bookId + '" data-id="' + s.id + '">' +
            escapeHtml(s.title) + "</button>";
        }
      });
      listEl.innerHTML = html;
      if (emptyEl) {
        emptyEl.hidden = nums.length > 0;
      }
    });
  }

  function applyFont() {
    document.documentElement.style.setProperty("--song-body-size", fontSize + "px");
    fontValue.textContent = fontSize + "sp";
  }

  function syncTransitionUI() {
    var opts = document.querySelectorAll(".transition-option");
    for (var i = 0; i < opts.length; i++) {
      if (opts[i].getAttribute("data-transition") === transitionType) {
        opts[i].classList.add("selected");
      } else {
        opts[i].classList.remove("selected");
      }
    }
  }

  function setThemeColor(color) {
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", color);
    try {
      if (window.AndroidBridge && AndroidBridge.setThemeColor) {
        AndroidBridge.setThemeColor(color);
      }
    } catch (e) {}
  }

  function applyNightMode() {
    if (nightMode) {
      document.body.classList.add("night-mode");
    } else {
      document.body.classList.remove("night-mode");
    }
    var toggle = $("night-toggle");
    if (toggle) {
      toggle.setAttribute("aria-checked", nightMode ? "true" : "false");
    }
    // Re-apply book theme so status bar color matches night or day
    applyBookTheme();
  }

  function applyBookTheme() {
    document.body.classList.remove("theme-uamsho", "theme-injili", "theme-worship");
    document.body.classList.add("theme-" + currentBookId);
    if (nightMode) {
      setThemeColor(NIGHT_THEME_COLOR);
    } else {
      var theme = THEMES[currentBookId] || THEMES.uamsho;
      setThemeColor(theme.color);
    }
    var links = document.querySelectorAll(".book-link");
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute("data-book") === currentBookId) {
        links[i].classList.add("active");
      } else {
        links[i].classList.remove("active");
      }
    }
  }

  function setSearchHint(hint) {
    searchInput.placeholder = hint;
    searchInputSong.placeholder = hint;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatLyricLine(line) {
    var raw = String(line == null ? "" : line);
    // Convert {italic text} markers used in books.js to <i> tags
    raw = raw.replace(/\{([^}]*)\}/g, "<i>$1</i>");
    var parts = [];
    var re = /<i>([\s\S]*?)<\/i>/gi;
    var last = 0;
    var match;
    while ((match = re.exec(raw))) {
      if (match.index > last) parts.push(escapeHtml(raw.slice(last, match.index)));
      parts.push("<i>" + escapeHtml(match[1]) + "</i>");
      last = match.index + match[0].length;
    }
    if (last < raw.length) parts.push(escapeHtml(raw.slice(last)));
    return parts.join("");
  }

  function chorusKey(line) {
    return String(line || "")
      .replace(/<\/?i>/gi, "")
      .replace(/[:.,]+$/g, "")
      .trim()
      .toUpperCase();
  }

  function isChorusLine(line, chorus) {
    var upper = chorusKey(line);
    if (!upper) return false;
    if (chorus && upper === chorusKey(chorus)) return true;
    if (/^KIITIKI?O(\s+\d+)?$/.test(upper)) return true;
    if (/^CHORUS(\s+\d+)?$/.test(upper)) return true;
    return false;
  }

  function chorusLabel(line, chorus) {
    var t = String(line || "").replace(/<\/?i>/gi, "").trim();
    return t || chorus || "KIITIKIO";
  }

  function renderList(query) {
    var q = (query || "").trim().toLowerCase();
    filtered = songs.filter(function (s) {
      if (!q) return true;
      var num = String(s.number);
      var title = (s.title || "").toLowerCase();
      var titleText = (s.titleText || "").toLowerCase();
      // Also search full lyrics body so e.g. "666" finds the matching song by title
      var body = Array.isArray(s.lines) ? s.lines.join(" ").toLowerCase() : "";
      return num.indexOf(q) !== -1 ||
        title.indexOf(q) !== -1 ||
        titleText.indexOf(q) !== -1 ||
        body.indexOf(q) !== -1;
    });
    var html = "";
    for (var i = 0; i < filtered.length; i++) {
      html += '<button type="button" class="song-item" data-id="' + filtered[i].id + '">' +
        escapeHtml(filtered[i].title) + "</button>";
    }
    songListEl.innerHTML = html;
  }

  function renderSong(index, direction) {
    if (index < 0) index = 0;
    if (index >= songs.length) index = songs.length - 1;
    currentIndex = index;
    var song = songs[index];
    if (!song) return;
    songTitleEl.textContent = song.title;

    var html = "";
    var lines = song.lines || [];
    var chorus = song.chorus || "KIITIKIO";
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line === "") {
        html += '<div class="song-blank"></div>';
      } else if (isChorusLine(line, chorus)) {
        html += '<div class="song-line chorus">' + formatLyricLine(chorusLabel(line, chorus)) + "</div>";
      } else {
        html += '<div class="song-line">' + formatLyricLine(line) + "</div>";
      }
    }
    var stage = songStageEl || songBodyEl;
    if (direction) {
      stage.style.visibility = "hidden";
      stage.classList.remove("anim-slide-in", "anim-slide-out", "anim-fade-in", "anim-flip-in");
    }
    songBodyEl.innerHTML = html;
    songBodyEl.scrollTop = 0;
    void songBodyEl.offsetHeight;
    syncAudioForSong(song);

    navPrev.style.visibility = index === 0 ? "hidden" : "visible";
    navNext.style.visibility = index === songs.length - 1 ? "hidden" : "visible";

    if (direction) playSongTransition(direction);
    else stage.style.visibility = "";
    showArrows();
    updateFavToggle();
  }

  function playSongTransition(direction) {
    var stage = songStageEl || songBodyEl;
    function clearAnims() {
      stage.classList.remove("anim-slide-in", "anim-slide-out", "anim-fade-in", "anim-flip-in");
    }
    if (stage._animDone) {
      stage.removeEventListener("animationend", stage._animDone);
      stage._animDone = null;
    }
    clearAnims();
    stage.style.opacity = "0";
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        stage.style.visibility = "";
        void stage.offsetWidth;
        if (transitionType === "fade") {
          stage.classList.add("anim-fade-in");
        } else if (transitionType === "flip") {
          stage.classList.add("anim-flip-in");
        } else {
          stage.classList.add(direction === "next" ? "anim-slide-in" : "anim-slide-out");
        }
        stage.style.opacity = "";
        var done = function () {
          stage.removeEventListener("animationend", done);
          stage._animDone = null;
          clearAnims();
        };
        stage._animDone = done;
        stage.addEventListener("animationend", done);
      });
    });
  }

  function showScreen(name, fromSwipe) {
    lastScreen = currentScreen;
    currentScreen = name;
    screenList.hidden = name !== "list";
    screenSong.hidden = name !== "song";
    screenSettings.hidden = name !== "settings";
    var screenFavorites = $("screen-favorites");
    if (screenFavorites) screenFavorites.hidden = name !== "favorites";

    var target = name === "list" ? screenList : name === "song" ? screenSong : name === "favorites" ? screenFavorites : screenSettings;
    target.classList.remove("anim-slide-in", "anim-slide-out", "anim-fade-in", "anim-flip-in");
    if (!fromSwipe) {
      void target.offsetWidth;
      if (transitionType === "fade") target.classList.add("anim-fade-in");
      else if (transitionType === "flip") target.classList.add("anim-flip-in");
      else target.classList.add("anim-slide-in");
    }
    if (name === "song") {
      showArrows();
    } else if (name !== "settings") {
      hideAudioPlayer();
    }
  }

  function openSongById(id) {
    var idx = -1;
    for (var i = 0; i < songs.length; i++) {
      if (songs[i].id === id) { idx = i; break; }
    }
    if (idx === -1) return;
    renderSong(idx);
    showScreen("song");
    closeDrawer();
  }

  function goPrev() {
    if (currentIndex <= 0) return;
    renderSong(currentIndex - 1, "prev");
  }

  function goNext() {
    if (currentIndex >= songs.length - 1) return;
    renderSong(currentIndex + 1, "next");
  }

  function showArrows() {
    navPrev.classList.remove("hidden");
    navNext.classList.remove("hidden");
    if (arrowsTimer) clearTimeout(arrowsTimer);
    arrowsTimer = setTimeout(function () {
      navPrev.classList.add("hidden");
      navNext.classList.add("hidden");
    }, 2000);
  }

  function openDrawer() {
    drawerOpen = true;
    drawer.classList.add("open");
    backdrop.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
  }

  function closeDrawer() {
    drawerOpen = false;
    drawer.classList.remove("open");
    backdrop.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
  }

  function onSearch(value, source) {
    if (currentScreen !== "list") {
      showScreen("list", true);
      searchInput.value = value;
    } else if (source !== searchInput) {
      searchInput.value = value;
    }
    if (source !== searchInputSong) {
      searchInputSong.value = value;
    }
    renderList(value);
    if (currentScreen === "list" && source === searchInputSong) {
      searchInput.focus();
    }
  }

  function openBook(bookId, keepScreen) {
    if (!BOOKS[bookId]) return;
    currentBookId = bookId;
    var book = currentBook();
    songs = book.songs || [];
    currentIndex = 0;
    applyBookTheme();
    setSearchHint(book.searchHint || "Tafuta wimbo");
    searchInput.value = "";
    searchInputSong.value = "";
    renderList("");
    saveSettings();
    closeDrawer();
    if (!keepScreen) {
      showScreen("list", true);
    }
  }

  function bind() {
    songListEl.addEventListener("click", function (e) {
      var btn = e.target.closest(".song-item");
      if (!btn) return;
      openSongById(parseInt(btn.getAttribute("data-id"), 10));
    });

    searchInput.addEventListener("input", function () {
      onSearch(searchInput.value, searchInput);
    });
    searchInputSong.addEventListener("input", function () {
      onSearch(searchInputSong.value, searchInputSong);
    });
    searchInput.addEventListener("keydown", function (e) {
      e.stopPropagation();
    });
    searchInputSong.addEventListener("keydown", function (e) {
      e.stopPropagation();
    });

    $("menu-btn").addEventListener("click", function (e) {
      e.stopPropagation();
      openDrawer();
    });
    $("menu-btn-song").addEventListener("click", function (e) {
      e.stopPropagation();
      openDrawer();
    });
    backdrop.addEventListener("click", closeDrawer);
    $("drawer-settings").addEventListener("click", function () {
      closeDrawer();
      showScreen("settings");
    });
    $("settings-back").addEventListener("click", function () {
      showScreen(lastScreen === "song" ? "song" : "list");
    });

    var favDrawer = $("drawer-favorites");
    if (favDrawer) {
      favDrawer.addEventListener("click", function () {
        closeDrawer();
        var headers = document.querySelectorAll(".fav-section-header");
        for (var h = 0; h < headers.length; h++) {
          headers[h].setAttribute("aria-expanded", "false");
          var content = headers[h].nextElementSibling;
          if (content) content.hidden = true;
        }
        renderFavoritesPage();
        showScreen("favorites");
      });
    }
    var favBack = $("favorites-back");
    if (favBack) {
      favBack.addEventListener("click", function () {
        showScreen(lastScreen === "song" ? "song" : "list");
      });
    }

    var favToggle = $("fav-toggle");
    if (favToggle) {
      favToggle.addEventListener("click", function (e) {
        e.stopPropagation();
        var song = songs[currentIndex];
        if (!song) return;
        var now = toggleFavorite(currentBookId, song.number);
        if (now) favToggle.classList.add("is-favorite");
        else favToggle.classList.remove("is-favorite");
      });
    }

    document.querySelectorAll(".fav-section-header").forEach(function (hdr) {
      hdr.addEventListener("click", function () {
        var expanded = this.getAttribute("aria-expanded") === "true";
        this.setAttribute("aria-expanded", expanded ? "false" : "true");
        var content = this.nextElementSibling;
        if (content) content.hidden = expanded;
      });
    });

    var favBody = $("favorites-body");
    if (favBody) {
      favBody.addEventListener("click", function (e) {
        var btn = closestEl(e.target, ".fav-song-item");
        if (!btn) return;
        var bookId = btn.getAttribute("data-book");
        var id = parseInt(btn.getAttribute("data-id"), 10);
        if (!bookId || isNaN(id)) return;
        openBook(bookId, true);
        openSongById(id);
      });
    }

    var links = document.querySelectorAll(".book-link:not(.favorites-link)");
    for (var i = 0; i < links.length; i++) {
      links[i].addEventListener("click", function () {
        openBook(this.getAttribute("data-book"));
      });
    }

    $("font-minus").addEventListener("click", function () {
      if (fontSize > MIN_FONT) {
        fontSize -= 1;
        applyFont();
        saveSettings();
      }
    });
    $("font-plus").addEventListener("click", function () {
      if (fontSize < MAX_FONT) {
        fontSize += 1;
        applyFont();
        saveSettings();
      }
    });

    var nightToggle = $("night-toggle");
    if (nightToggle) {
      nightToggle.addEventListener("click", function () {
        nightMode = !nightMode;
        applyNightMode();
        saveSettings();
      });
    }

    var opts = document.querySelectorAll(".transition-option");
    for (var j = 0; j < opts.length; j++) {
      opts[j].addEventListener("click", function () {
        transitionType = this.getAttribute("data-transition");
        syncTransitionUI();
        saveSettings();
      });
    }

    navPrev.addEventListener("click", function (e) {
      e.stopPropagation();
      goPrev();
    });
    navNext.addEventListener("click", function (e) {
      e.stopPropagation();
      goNext();
    });

    audioDownloadBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      downloadCurrentAudio();
    });
    audioPlayBtn.addEventListener("click", function (e) {
      e.stopPropagation();
      togglePlayback();
    });
    function audioDuration() {
      if (audioUseNativePlayer && audioNativeDuration > 0) return audioNativeDuration;
      var d = audioEl.duration;
      return (isFinite(d) && d > 0) ? d : 0;
    }

    function seekToRatio(ratio) {
      if (!audioDownloaded || !isSeekEnabled()) return false;
      ratio = Math.min(1, Math.max(0, ratio));
      audioSeekValue = ratio;
      audioSeek.setAttribute("aria-valuenow", String(Math.round(ratio * AUDIO_SEEK_MAX)));
      updateSeekFill(ratio);
      var duration = audioDuration();
      if (duration <= 0) {
        audioCurrentEl.textContent = formatTime(0);
        return false;
      }
      var t = ratio * duration;
      audioCurrentEl.textContent = formatTime(t);
      if (audioUseNativePlayer) {
        audioNativeCurrent = t;
        try { AndroidBridge.seekAudio(Math.round(t * 1000)); } catch (e) {}
      } else {
        try { audioEl.currentTime = t; } catch (e) {}
      }
      return true;
    }

    function ratioFromClientX(clientX) {
      var rect = audioSeek.getBoundingClientRect();
      if (!rect.width) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    }

    function pointerX(e) {
      if (e.touches && e.touches[0]) return e.touches[0].clientX;
      if (e.changedTouches && e.changedTouches[0]) return e.changedTouches[0].clientX;
      if (typeof e.clientX === "number") return e.clientX;
      return null;
    }

    function onSeekStart(e) {
      e.preventDefault();
      e.stopPropagation();
      if (!isSeekEnabled()) return;
      audioSeeking = true;
      var x = pointerX(e);
      if (x !== null) seekToRatio(ratioFromClientX(x));
    }

    function onSeekMove(e) {
      if (!audioSeeking) return;
      e.preventDefault();
      e.stopPropagation();
      var x = pointerX(e);
      if (x !== null) seekToRatio(ratioFromClientX(x));
    }

    function onSeekEnd(e) {
      if (!audioSeeking) return;
      e.preventDefault();
      e.stopPropagation();
      var x = pointerX(e);
      if (x !== null) seekToRatio(ratioFromClientX(x));
      audioSeeking = false;
    }

    audioSeek.addEventListener("pointerdown", onSeekStart);
    audioSeek.addEventListener("mousedown", onSeekStart);
    audioSeek.addEventListener("touchstart", onSeekStart, { passive: false });
    document.addEventListener("pointermove", onSeekMove);
    document.addEventListener("mousemove", onSeekMove);
    document.addEventListener("touchmove", onSeekMove, { passive: false });
    document.addEventListener("pointerup", onSeekEnd);
    document.addEventListener("mouseup", onSeekEnd);
    document.addEventListener("touchend", onSeekEnd, { passive: false });
    document.addEventListener("pointercancel", function () { audioSeeking = false; });
    audioPlayer.addEventListener("touchstart", function (e) { e.stopPropagation(); }, { passive: true });
    audioPlayer.addEventListener("touchmove", function (e) { e.stopPropagation(); }, { passive: false });
    audioPlayer.addEventListener("mousedown", function (e) { e.stopPropagation(); });

    audioEl.addEventListener("play", function () {
      if (audioUseNativePlayer) return;
      audioWantPlay = true;
      setPlayUi(true);
    });
    audioEl.addEventListener("pause", function () {
      if (audioUseNativePlayer) return;
      setPlayUi(false);
      if (audioWantPlay && audioDownloaded && currentScreen === "song") {
        clearAudioResumeTimer();
        audioResumeTimer = setTimeout(resumeAudioPlayback, 120);
      }
    });
    audioEl.addEventListener("ended", function () {
      audioWantPlay = false;
      clearAudioResumeTimer();
      setPlayUi(false);
      try { audioEl.currentTime = 0; } catch (e) {}
      setSeekProgress(0, audioEl.duration || 0);
    });
    audioEl.addEventListener("timeupdate", function () {
      if (!audioDownloaded) return;
      setSeekProgress(audioEl.currentTime || 0, audioEl.duration || 0);
    });
    audioEl.addEventListener("loadedmetadata", function () {
      setSeekProgress(audioEl.currentTime || 0, audioEl.duration || 0);
    });
    audioEl.addEventListener("durationchange", function () {
      setSeekProgress(audioEl.currentTime || 0, audioEl.duration || 0);
    });
    audioEl.addEventListener("stalled", function () {
      if (audioWantPlay) resumeAudioPlayback();
    });
    audioEl.addEventListener("waiting", function () {
      if (audioWantPlay) resumeAudioPlayback();
    });
    audioEl.addEventListener("error", function () {
      if (!audioWantPlay || !audioDownloaded) return;
      clearAudioResumeTimer();
      audioResumeTimer = setTimeout(function () {
        try { audioEl.load(); } catch (e) {}
        resumeAudioPlayback();
      }, 300);
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && audioWantPlay) resumeAudioPlayback();
    });
    window.addEventListener("focus", function () {
      if (audioWantPlay) resumeAudioPlayback();
    });

    screenSong.addEventListener("touchstart", function () {
      if (currentScreen === "song") showArrows();
    }, { passive: true });
    screenSong.addEventListener("mousedown", function () {
      if (currentScreen === "song") showArrows();
    });

    $("exit-no").addEventListener("click", function () {
      exitModal.hidden = true;
    });
    $("exit-yes").addEventListener("click", function () {
      exitModal.hidden = true;
      try {
        if (window.AndroidBridge && AndroidBridge.exitApp) {
          AndroidBridge.exitApp();
          return;
        }
      } catch (e) {}
      try { window.close(); } catch (e2) {}
      history.back();
    });

    setupSwipe();
    setupBack();
  }

  function setupSwipe() {
    var startX = 0;
    var startY = 0;
    var tracking = false;
    var drawerStart = 0;
    var drawerTracking = false;
    var drawerWasOpen = false;

    document.addEventListener("touchstart", function (e) {
      if (!e.touches || !e.touches.length) return;
      if (exitModal.hidden === false) return;
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) {
        tracking = false;
        drawerTracking = false;
        return;
      }
      if (closestEl(e.target, "#audio-player")) {
        tracking = false;
        drawerTracking = false;
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
      drawerWasOpen = drawerOpen;
      if (drawerOpen) {
        drawerTracking = true;
        drawerStart = startX;
        drawer.style.transition = "none";
      } else if (startX < 24 && currentScreen !== "settings") {
        drawerTracking = true;
        drawerStart = startX;
        drawer.style.transition = "none";
      } else {
        drawerTracking = false;
      }
    }, { passive: true });

    document.addEventListener("touchmove", function (e) {
      if (!tracking || !e.touches || !e.touches.length) return;
      var x = e.touches[0].clientX;
      var dx = x - startX;
      if (drawerTracking) {
        var w = drawer.offsetWidth;
        var tx;
        if (drawerWasOpen) {
          tx = Math.min(0, Math.max(-w, dx));
        } else {
          tx = Math.min(0, Math.max(-w, -w + dx));
        }
        drawer.style.transform = "translateX(" + tx + "px)";
        var p = (tx + w) / w;
        backdrop.style.opacity = String(Math.max(0, Math.min(1, p)) * 0.45);
        backdrop.style.pointerEvents = p > 0.05 ? "auto" : "none";
      }
    }, { passive: true });

    document.addEventListener("touchend", function (e) {
      if (!tracking) return;
      tracking = false;
      var touch = (e.changedTouches && e.changedTouches[0]) || null;
      var x = touch ? touch.clientX : startX;
      var y = touch ? touch.clientY : startY;
      var dx = x - startX;
      var dy = y - startY;
      var absX = Math.abs(dx);
      var absY = Math.abs(dy);

      if (drawerTracking) {
        drawerTracking = false;
        drawer.style.transition = "";
        drawer.style.transform = "";
        backdrop.style.opacity = "";
        backdrop.style.pointerEvents = "";
        if (drawerWasOpen) {
          if (dx < -50) closeDrawer();
          else openDrawer();
        } else {
          if (dx > 50) openDrawer();
          else closeDrawer();
        }
        return;
      }

      if (drawerOpen) return;
      if (currentScreen === "song" && absX > 50 && absX > absY * 1.2) {
        if (dx < 0) goNext();
        else goPrev();
      }
    }, { passive: true });
  }

  function setupBack() {
    history.replaceState({ page: "list" }, "");
    window.addEventListener("popstate", function () {
      if (!splashDone) {
        history.pushState({ page: "hold" }, "");
        return;
      }
      if (exitModal.hidden === false) {
        exitModal.hidden = true;
        history.pushState({ page: currentScreen }, "");
        return;
      }
      if (drawerOpen) {
        closeDrawer();
        history.pushState({ page: currentScreen }, "");
        return;
      }
      if (currentScreen === "settings") {
        showScreen(lastScreen === "song" ? "song" : "list", true);
        history.pushState({ page: currentScreen }, "");
        return;
      }
      if (currentScreen === "song") {
        showScreen("list", true);
        history.pushState({ page: "list" }, "");
        return;
      }
      showExit();
      history.pushState({ page: "list" }, "");
    });
    history.pushState({ page: "list" }, "");
  }

  function showExit() {
    exitModal.hidden = false;
  }

  window.handleAndroidBack = function () {
    if (!splashDone) return true;
    if (exitModal.hidden === false) {
      exitModal.hidden = true;
      return true;
    }
    if (drawerOpen) {
      closeDrawer();
      return true;
    }
    if (currentScreen === "settings") {
      showScreen(lastScreen === "song" ? "song" : "list", true);
      return true;
    }
    if (currentScreen === "song") {
      showScreen("list", true);
      return true;
    }
    showExit();
    return true;
  };

  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") {
      if (exitModal.hidden === false) {
        exitModal.hidden = true;
        return;
      }
      if (drawerOpen) {
        closeDrawer();
        return;
      }
      if (currentScreen === "settings") {
        showScreen(lastScreen === "song" ? "song" : "list");
        return;
      }
      if (currentScreen === "song") {
        showScreen("list");
        return;
      }
      showExit();
    } else if (currentScreen === "song") {
      if (e.key === "ArrowLeft") goPrev();
      if (e.key === "ArrowRight") goNext();
    }
  });

  function finishSplash() {
    if (splashDone) return;
    splashDone = true;
    splash.hidden = true;
    app.hidden = false;
    document.body.style.background = nightMode ? "#121420" : "#ffffff";
  }

  function startSplash() {
    loadSettings();
    currentBookId = DEFAULT_BOOK;
    openBook(DEFAULT_BOOK, true);
    bind();

    var splashImage = $("splash-image");
    var splashBrand = document.querySelector(".splash-brand");
    var minDone = false;
    var imageReady = false;

    function maybeFinish() {
      if (minDone && imageReady) finishSplash();
    }

    function showSplashContent() {
      if (splashImage) splashImage.classList.add("visible");
      if (splashBrand) splashBrand.classList.add("visible");
    }

    function markImageReady() {
      if (imageReady) return;
      imageReady = true;
      showSplashContent();
      maybeFinish();
    }

    if (splashImage) {
      if (splashImage.complete && splashImage.naturalWidth > 0) {
        markImageReady();
      } else {
        splashImage.addEventListener("load", markImageReady);
        splashImage.addEventListener("error", markImageReady);
      }
    } else {
      markImageReady();
    }

    setTimeout(function () {
      minDone = true;
      maybeFinish();
    }, 1400);

    setTimeout(function () {
      imageReady = true;
      minDone = true;
      finishSplash();
    }, 4000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startSplash);
  } else {
    startSplash();
  }
})();
