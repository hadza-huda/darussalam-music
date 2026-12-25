/* =====================================================
   DARUSSALAM MUSIC
   Pemutar musik lokal + scan otomatis Android
   IndexedDB + Android ContentResolver Stream
   ===================================================== */

const $ = id => document.getElementById(id);
const audio = $("audio");

let tracks = [];
let savedTracks = [];
let androidTracks = [];
let current = -1;

let shuffle = false;
let repeat = false;
let speedIndex = 0;
const speeds = [1, 1.25, 1.5, 0.75];

let objectUrl = null;
let db = null;
let audioCtx = null;
let source = null;
let filters = [];
let eqEnabled = true;

const DB_NAME = "darussalam-music-db";
const STORE = "tracks";

/* =========================
   NOTIFIKASI
   ========================= */

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.style.display = "block";

  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => {
    t.style.display = "none";
  }, 2800);
}

/* =========================
   INDEXED DB
   ========================= */

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);

    req.onupgradeneeded = () => {
      const d = req.result;

      if (!d.objectStoreNames.contains(STORE)) {
        const s = d.createObjectStore(STORE, {
          keyPath: "id",
          autoIncrement: true
        });

        s.createIndex("name", "name");
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function store(mode, fn) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const s = tx.objectStore(STORE);

    let result;

    fn(s, value => {
      result = value;
    });

    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function getAll() {
  return store("readonly", (s, set) => {
    const r = s.getAll();
    r.onsuccess = () => set(r.result);
  });
}

async function saveTrack(file) {
  const rec = {
    name: file.name.replace(/\.[^.]+$/, ""),
    filename: file.name,
    type: file.type || "audio/mpeg",
    blob: file,
    cover: null,
    added: Date.now()
  };

  await store("readwrite", s => s.add(rec));
}

async function updateRecord(rec) {
  await store("readwrite", s => s.put(rec));
}

/* =========================
   PENGGABUNG KOLEKSI
   ========================= */

function isAndroidTrack(t) {
  return !!(t && t.androidUri && t.streamUrl);
}

function trackKey(t) {
  if (isAndroidTrack(t)) {
    return "android:" + t.androidUri;
  }

  return "local:" + t.id;
}

function mergeTracks() {
  const previousKey =
    current >= 0 && tracks[current]
      ? trackKey(tracks[current])
      : null;

  const uniqueAndroid = new Map();

  androidTracks.forEach(t => {
    if (t.androidUri && t.streamUrl) {
      uniqueAndroid.set(t.androidUri, t);
    }
  });

  androidTracks = Array.from(uniqueAndroid.values());

  tracks = [...savedTracks, ...androidTracks];

  current = previousKey
    ? tracks.findIndex(t => trackKey(t) === previousKey)
    : -1;

  render();
}

/* =========================
   HASIL SCAN ANDROID
   ========================= */

window.onAndroidAudioScan = function(result) {
  try {
    let data = result;

    if (typeof result === "string") {
      data = JSON.parse(result);
    }

    if (!Array.isArray(data)) {
      console.warn("Hasil scan bukan array:", data);
      toast("Data pemindaian audio tidak valid");
      return;
    }

    const found = [];

    data.forEach(item => {
      const uri = item.uri || item.androidUri;
      const stream = item.streamUrl;

      if (!uri || !stream) return;

      found.push({
        id: "android:" + uri,
        androidUri: uri,
        streamUrl: stream,

        name:
          item.title ||
          item.filename ||
          "Tanpa judul",

        filename:
          item.filename ||
          item.title ||
          "Audio Android",

        artist:
          item.artist &&
          item.artist !== "<unknown>"
            ? item.artist
            : "Artis tidak diketahui",

        album:
          item.album &&
          item.album !== "<unknown>"
            ? item.album
            : "Album tidak diketahui",

        duration: Number(item.duration) || 0,
        type: "audio/android",
        cover: null
      });
    });

    androidTracks = found;
    mergeTracks();

    toast(
      androidTracks.length +
      " lagu ditemukan dari penyimpanan perangkat"
    );

    console.log(
      "Scan Android berhasil:",
      androidTracks.length,
      "lagu"
    );

  } catch (error) {
    console.error("Kesalahan membaca hasil scan:", error);
    toast("Gagal membaca hasil pemindaian lagu");
  }
};

window.onAndroidAudioPermissionDenied = function() {
  toast("Izin akses musik belum diberikan");
};

/* =========================
   FORMAT WAKTU
   ========================= */

function fmt(n) {
  if (!Number.isFinite(n)) return "00:00";

  return (
    String(Math.floor(n / 60)).padStart(2, "0") +
    ":" +
    String(Math.floor(n % 60)).padStart(2, "0")
  );
}

/* =========================
   PEMUTAR AUDIO
   ========================= */

function stopAudio() {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();

  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  $("title").textContent = "Belum ada lagu";
  $("artist").textContent = "Pilih musik dari perangkat";
  $("art").textContent = "♫";

  $("seek").value = 0;
  $("elapsed").textContent = "00:00";
  $("total").textContent = "00:00";
  $("play").textContent = "▶";

  if ("mediaSession" in navigator) {
    navigator.mediaSession.metadata = null;
  }
}

function makeUrl(blob) {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
  }

  objectUrl = URL.createObjectURL(blob);
  return objectUrl;
}

async function loadTrack(i, autoplay = false) {
  if (i < 0 || i >= tracks.length) return;

  current = i;

  const t = tracks[i];

  audio.pause();

  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }

  try {
    if (isAndroidTrack(t)) {
      // Lagu hasil scan memakai URL streaming Android.
      audio.src = t.streamUrl;
    } else {
      // Lagu manual tetap memakai Blob IndexedDB.
      if (!t.blob) {
        toast("File lagu tidak ditemukan");
        return;
      }

      audio.src = makeUrl(t.blob);
    }

    audio.load();

    $("title").textContent = t.name || "Tanpa judul";

    $("artist").textContent = isAndroidTrack(t)
      ? (t.artist || "Artis tidak diketahui") +
        " • " +
        (t.album || "Album tidak diketahui")
      : (t.filename || "Musik lokal");

    setArt(t.cover);

    $("elapsed").textContent = "00:00";

    $("total").textContent =
      t.duration > 0
        ? fmt(t.duration / 1000)
        : "00:00";

    render();
    setMedia();

    if (autoplay) {
      try {
        await audio.play();
      } catch (error) {
        console.error("Gagal memutar lagu:", error);

        toast(
          "Belum dapat memutar lagu. Periksa koneksi pemutar atau coba lagi."
        );
      }
    }

  } catch (error) {
    console.error(error);
    toast("Terjadi kesalahan saat membuka lagu");
  }
}

/* =========================
   SAMPUL LAGU
   ========================= */

function setArt(blob) {
  $("art").replaceChildren();

  if (blob) {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(blob);
    $("art").append(img);
  } else {
    $("art").textContent = "♫";
  }
}

/* =========================
   TAMPILAN DAFTAR LAGU
   ========================= */

function render() {
  $("count").textContent = tracks.length + " lagu";
  $("list").replaceChildren();

  if (!tracks.length) {
    $("list").innerHTML =
      '<div class="empty">Belum ada lagu. Tambahkan file atau folder musik.</div>';
    return;
  }

  tracks.forEach((t, i) => {
    const row = document.createElement("div");

    row.className =
      "track" + (i === current ? " selected" : "");

    const thumb = document.createElement("div");
    thumb.className = "thumb";

    if (t.cover) {
      const img = document.createElement("img");
      img.src = URL.createObjectURL(t.cover);
      thumb.append(img);
    } else {
      thumb.textContent = "♫";
    }

    const info = document.createElement("div");
    info.className = "track-info";

    const name = document.createElement("strong");
    name.textContent = t.name || "Tanpa judul";

    const small = document.createElement("small");

    if (isAndroidTrack(t)) {
      small.textContent =
        (t.artist || "Artis tidak diketahui") +
        " • " +
        (t.album || "Album tidak diketahui");
    } else {
      small.textContent = t.filename || "Audio lokal";
    }

    info.append(name, small);

    const play = document.createElement("button");

    play.textContent =
      i === current && !audio.paused
        ? "Ⅱ"
        : "▶";

    play.onclick = e => {
      e.stopPropagation();

      if (i === current) {
        togglePlay();
      } else {
        loadTrack(i, true);
      }
    };

    const del = document.createElement("button");
    del.textContent = "✕";
    del.title = "Hapus lagu";

    del.onclick = async e => {
      e.stopPropagation();

      const wasCurrent = i === current;

      if (wasCurrent) {
        stopAudio();
      }

      if (isAndroidTrack(t)) {
        androidTracks = androidTracks.filter(
          x => x.androidUri !== t.androidUri
        );
      } else {
        await store("readwrite", s => s.delete(t.id));

        savedTracks = await getAll();
      }

      if (wasCurrent) {
        current = -1;
      }

      mergeTracks();

      toast("Lagu dihapus dari daftar");
    };

    row.append(thumb, info, play, del);

    row.onclick = () => {
      loadTrack(i, true);
    };

    $("list").append(row);
  });
}

/* =========================
   TAMBAH LAGU MANUAL
   ========================= */

async function addFiles(files) {
  const valid = [...files].filter(f =>
    (f.type && f.type.startsWith("audio/")) ||
    /\.(mp3|m4a|ogg|wav|aac|flac|opus|wma)$/i.test(f.name)
  );

  if (!valid.length) {
    toast("Tidak ditemukan file audio yang didukung");
    return;
  }

  try {
    for (const f of valid) {
      await saveTrack(f);
    }

    savedTracks = await getAll();
    mergeTracks();

    toast(valid.length + " lagu ditambahkan");

  } catch (error) {
    console.error(error);
    toast("Gagal menyimpan lagu");
  }
}

$("files").addEventListener("change", e => {
  addFiles(e.target.files);
  e.target.value = "";
});

$("folder").addEventListener("change", e => {
  addFiles(e.target.files);
  e.target.value = "";
});

/* =========================
   PUTAR / JEDA
   ========================= */

async function togglePlay() {
  if (current < 0) {
    if (tracks.length) {
      await loadTrack(0);
    } else {
      return toast("Tambahkan lagu terlebih dahulu");
    }
  }

  if (audio.paused) {
    try {
      await audio.play();
    } catch (error) {
      console.error(error);
      toast("Browser tidak dapat memulai audio");
    }
  } else {
    audio.pause();
  }
}

/* =========================
   LAGU BERIKUT / SEBELUMNYA
   ========================= */

function next() {
  if (!tracks.length) return;

  let n;

  if (shuffle && tracks.length > 1) {
    do {
      n = Math.floor(Math.random() * tracks.length);
    } while (n === current);
  } else {
    n = (current + 1) % tracks.length;
  }

  loadTrack(n, true);
}

function prev() {
  if (!tracks.length) return;

  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }

  loadTrack(
    (current - 1 + tracks.length) % tracks.length,
    true
  );
}

$("play").onclick = togglePlay;
$("next").onclick = next;
$("prev").onclick = prev;

/* =========================
   ACAK DAN ULANG
   ========================= */

$("shuffle").onclick = () => {
  shuffle = !shuffle;

  $("shuffle").classList.toggle("active", shuffle);

  toast(shuffle ? "Acak aktif" : "Acak nonaktif");
};

$("repeat").onclick = () => {
  repeat = !repeat;

  $("repeat").classList.toggle("active", repeat);

  toast(repeat ? "Ulang lagu aktif" : "Ulang lagu nonaktif");
};

/* =========================
   KECEPATAN
   ========================= */

$("speed").onclick = () => {
  speedIndex = (speedIndex + 1) % speeds.length;

  audio.playbackRate = speeds[speedIndex];

  $("speed").textContent =
    "Kecepatan " + speeds[speedIndex] + "×";
};

/* =========================
   VOLUME DAN SEEK
   ========================= */

$("volume").oninput = e => {
  audio.volume = Number(e.target.value);
};

$("seek").oninput = e => {
  if (Number.isFinite(audio.duration)) {
    audio.currentTime =
      (Number(e.target.value) / 1000) * audio.duration;
  }
};

audio.ontimeupdate = () => {
  if (Number.isFinite(audio.duration)) {
    $("seek").value =
      audio.currentTime / audio.duration * 1000;

    $("elapsed").textContent = fmt(audio.currentTime);
    $("total").textContent = fmt(audio.duration);
  }
};

audio.onloadedmetadata = () => {
  $("total").textContent = fmt(audio.duration);
};

/* =========================
   STATUS PEMUTAR
   ========================= */

audio.onplay = () => {
  $("play").textContent = "Ⅱ";

  render();

  if (audioCtx && audioCtx.state === "suspended") {
    audioCtx.resume();
  }
};

audio.onpause = () => {
  $("play").textContent = "▶";
  render();
};

audio.onended = () => {
  if (repeat) {
    audio.currentTime = 0;
    audio.play();
  } else if (shuffle || current < tracks.length - 1) {
    next();
  } else {
    $("play").textContent = "▶";
  }
};

audio.onerror = () => {
  console.error("Audio error:", audio.error);

  toast("Lagu tidak dapat dibuka atau format tidak didukung");
};

/* =========================
   HAPUS SELURUH KOLEKSI
   ========================= */

async function deleteAll() {
  await store("readwrite", s => s.clear());

  savedTracks = [];
  androidTracks = [];
  tracks = [];
  current = -1;

  stopAudio();
  render();

  toast("Semua lagu dihapus dari koleksi");
}

$("clear").onclick = () => {
  if (
    confirm(
      "Hapus seluruh lagu tersimpan dan daftar hasil scan dari aplikasi ini?"
    )
  ) {
    deleteAll();
  }
};

/* =========================
   GANTI SAMPUL
   ========================= */

$("editCover").onclick = () => {
  if (current < 0) {
    return toast("Pilih lagu terlebih dahulu");
  }

  if (isAndroidTrack(tracks[current])) {
    return toast("Sampul lagu hasil scan belum bisa diedit");
  }

  $("coverFile").click();
};

$("coverFile").onchange = async e => {
  const file = e.target.files[0];

  if (!file || current < 0) return;

  const rec = tracks[current];

  if (isAndroidTrack(rec)) return;

  rec.cover = file;

  await updateRecord(rec);

  savedTracks = await getAll();
  mergeTracks();

  setArt(file);

  toast("Sampul lagu diperbarui");

  e.target.value = "";
};

/* =========================
   EQUALIZER WEB AUDIO API
   ========================= */

function setupAudioGraph() {
  if (audioCtx) return;

  const AC =
    window.AudioContext ||
    window.webkitAudioContext;

  if (!AC) {
    toast("Equalizer tidak didukung browser ini");
    return;
  }

  try {
    audioCtx = new AC();

    source = audioCtx.createMediaElementSource(audio);

    const defs = [
      ["lowshelf", 60],
      ["peaking", 230],
      ["peaking", 910],
      ["peaking", 3600],
      ["highshelf", 14000]
    ];

    let prev = source;

    defs.forEach(([type, freq]) => {
      const f = audioCtx.createBiquadFilter();

      f.type = type;
      f.frequency.value = freq;
      f.Q.value = 0.8;
      f.gain.value = 0;

      prev.connect(f);
      prev = f;

      filters.push(f);
    });

    prev.connect(audioCtx.destination);

  } catch (error) {
    console.warn(error);
    toast("Equalizer gagal diinisialisasi");
  }
}

$("eq").querySelectorAll("input").forEach(input => {
  input.oninput = () => {
    setupAudioGraph();

    const f = filters[Number(input.dataset.band)];

    if (f) {
      f.gain.value =
        eqEnabled ? Number(input.value) : 0;
    }
  };
});

$("eqToggle").onclick = () => {
  eqEnabled = !eqEnabled;

  $("eqToggle").textContent =
    eqEnabled ? "Aktif" : "Nonaktif";

  $("eqToggle").classList.toggle("active", eqEnabled);

  filters.forEach((f, i) => {
    f.gain.value = eqEnabled
      ? Number($("eq").querySelectorAll("input")[i].value)
      : 0;
  });
};

$("eqReset").onclick = () => {
  $("eq").querySelectorAll("input").forEach(i => {
    i.value = 0;
  });

  filters.forEach(f => {
    f.gain.value = 0;
  });

  toast("Equalizer direset");
};

$("volumeBtn").onclick = () => {
  $("volume").focus();
};

/* =========================
   MEDIA SESSION
   ========================= */

function setMedia() {
  if (!("mediaSession" in navigator) || current < 0) {
    return;
  }

  const t = tracks[current];

  try {
    navigator.mediaSession.metadata =
      new MediaMetadata({
        title: t.name || "Darussalam Music",
        artist: t.artist || "Darussalam Music",
        album: t.album || "Koleksi pribadi"
      });

    navigator.mediaSession.setActionHandler(
      "play",
      () => audio.play()
    );

    navigator.mediaSession.setActionHandler(
      "pause",
      () => audio.pause()
    );

    navigator.mediaSession.setActionHandler(
      "previoustrack",
      prev
    );

    navigator.mediaSession.setActionHandler(
      "nexttrack",
      next
    );

    navigator.mediaSession.setActionHandler(
      "seekto",
      d => {
        if (Number.isFinite(d.seekTime)) {
          audio.currentTime = d.seekTime;
        }
      }
    );

  } catch (error) {
    console.debug(error);
  }
}

/* =========================
   SCAN OTOMATIS ANDROID
   ========================= */

function startAndroidScan() {
  try {
    let bridge = null;

    if (
      window.AndroidAudio &&
      typeof window.AndroidAudio.scanAudio === "function"
    ) {
      bridge = window.AndroidAudio;
    } else if (
      window.AndroidAudioBridge &&
      typeof window.AndroidAudioBridge.scanAudio === "function"
    ) {
      bridge = window.AndroidAudioBridge;
    }

    if (bridge) {
      toast("Memindai musik di penyimpanan perangkat...");
      bridge.scanAudio();
    } else {
      console.log(
        "Android Audio Bridge tidak tersedia. Mode browser biasa."
      );
    }

  } catch (error) {
    console.error("Gagal memulai scan Android:", error);
    toast("Gagal memulai pemindaian musik");
  }
}

/* =========================
   MULAI APLIKASI
   ========================= */

(async function init() {
  try {
    db = await openDB();

    savedTracks = await getAll();

    mergeTracks();

    if (tracks.length) {
      await loadTrack(0, false);
    }

    // Scan otomatis setelah aplikasi siap.
    startAndroidScan();

  } catch (error) {
    console.error(error);

    toast(
      "Penyimpanan lokal tidak tersedia; coba browser lain"
    );
  }
})();

/* =========================
   SERVICE WORKER
   ========================= */

if (
  "serviceWorker" in navigator &&
  location.protocol !== "file:"
) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js")
      .catch(console.error);
  });
}

// =====================================
// FITUR TAMBAHAN REDESIGN
// =====================================

// Tombol STOP
document.getElementById("stop")?.addEventListener("click", () => {
  const audio = document.getElementById("audio");
  if (!audio) return;

  audio.pause();
  audio.currentTime = 0;

  const seek = document.getElementById("seek");
  const elapsed = document.getElementById("elapsed");
  const play = document.getElementById("play");

  if (seek) seek.value = 0;
  if (elapsed) elapsed.textContent = "00:00";
  if (play) play.textContent = "▶";

  audio.dispatchEvent(new Event("timeupdate"));
});

// Tombol tampil/sembunyikan playlist
document.getElementById("playlistToggle")?.addEventListener("click", () => {
  const panel = document.getElementById("playlistPanel");
  const button = document.getElementById("playlistToggle");

  if (!panel) return;

  panel.classList.toggle("hidden");

  if (panel.classList.contains("hidden")) {
    button.textContent = "🎶 Tampilkan Playlist";
  } else {
    button.textContent = "🎶 Sembunyikan Playlist";
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});

// Tombol SCAN AUDIO
document.getElementById("scanAudio")?.addEventListener("click", () => {
  if (typeof startAndroidScan === "function") {
    startAndroidScan();
    return;
  }

  const bridge = window.AndroidAudio || window.AndroidAudioBridge;

  if (bridge && typeof bridge.scanAudio === "function") {
    bridge.scanAudio();
  } else {
    alert("Fitur Scan Audio hanya tersedia di aplikasi Android.");
  }
});

