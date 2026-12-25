
/* DARUSSALAM MUSIC - Android + PWA Playlist */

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
let db;
let audioCtx = null;
let source = null;
let filters = [];
let eqEnabled = true;

const DB_NAME = "darussalam-music-db";
const STORE = "tracks";

function toast(msg) {
    const t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.style.display = "block";
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => {
        t.style.display = "none";
    }, 2600);
}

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

        fn(s, value => result = value);

        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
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

function mergeTracks() {
    const combined = [...savedTracks];
    const known = new Set();

    savedTracks.forEach(t => {
        if (t.androidUri) known.add(t.androidUri);
    });

    androidTracks.forEach(t => {
        if (!known.has(t.androidUri)) {
            combined.push(t);
            known.add(t.androidUri);
        }
    });

    const oldTrack = current >= 0 ? tracks[current] : null;
    tracks = combined;

    if (oldTrack) {
        current = tracks.findIndex(t =>
            t.androidUri
                ? t.androidUri === oldTrack.androidUri
                : t.id === oldTrack.id
        );
    }

    render();
}

function isAndroidTrack(t) {
    return !!t.androidUri;
}

function fmt(n) {
    if (!Number.isFinite(n)) return "00:00";

    return `${String(Math.floor(n / 60)).padStart(2, "0")}:` +
        `${String(Math.floor(n % 60)).padStart(2, "0")}`;
}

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
    if (objectUrl) URL.revokeObjectURL(objectUrl);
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

    if (isAndroidTrack(t)) {
        audio.src = t.androidUri;
    } else {
        audio.src = makeUrl(t.blob);
    }

    audio.load();

    $("title").textContent = t.name || t.filename || "Tanpa judul";

    $("artist").textContent =
        [t.artist, t.album].filter(Boolean).join(" • ") ||
        t.filename ||
        "Musik lokal";

    setArt(t.cover);
    render();
    setMedia();

    if (autoplay) {
        try {
            await audio.play();
        } catch (e) {
            toast("Tidak dapat memutar lagu. Coba pilih lagu secara manual.");
        }
    }
}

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

function render() {
    $("count").textContent = `${tracks.length} lagu`;
    $("list").replaceChildren();

    if (!tracks.length) {
        $("list").innerHTML =
            '<div class="empty">Belum ada lagu. Tambahkan file atau folder musik.</div>';
        return;
    }

    tracks.forEach((t, i) => {
        const row = document.createElement("div");
        row.className = "track" + (i === current ? " selected" : "");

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

        small.textContent = isAndroidTrack(t)
            ? [t.artist, t.album].filter(Boolean).join(" • ") || t.filename
            : t.filename || "Audio";

        info.append(name, small);

        const play = document.createElement("button");
        play.textContent = i === current && !audio.paused ? "Ⅱ" : "▶";

        play.onclick = () =>
            i === current ? togglePlay() : loadTrack(i, true);

        const del = document.createElement("button");
        del.textContent = "✕";
        del.title = "Hapus dari playlist";

        del.onclick = async () => {
            if (isAndroidTrack(t)) {
                androidTracks = androidTracks.filter(
                    item => item.androidUri !== t.androidUri
                );
            } else {
                await store("readwrite", s => s.delete(t.id));
                savedTracks = await getAll();
            }

            if (i === current) {
                stopAudio();
                current = -1;
            }

            mergeTracks();
        };

        row.append(thumb, info, play, del);

        row.onclick = e => {
            if (e.target !== play && e.target !== del) {
                loadTrack(i, true);
            }
        };

        $("list").append(row);
    });
}

async function addFiles(files) {
    const valid = [...files].filter(f =>
        f.type.startsWith("audio/") ||
        /\.(mp3|m4a|ogg|wav|aac|flac)$/i.test(f.name)
    );

    if (!valid.length) {
        toast("Tidak ditemukan file audio yang didukung");
        return;
    }

    for (const f of valid) {
        await saveTrack(f);
    }

    savedTracks = await getAll();
    mergeTracks();

    if (current < 0 && tracks.length) {
        await loadTrack(0);
    }

    toast(`${valid.length} lagu ditambahkan`);
}

$("files").addEventListener("change", e => {
    addFiles(e.target.files);
    e.target.value = "";
});

$("folder").addEventListener("change", e => {
    addFiles(e.target.files);
    e.target.value = "";
});

/* PEMINDAIAN MUSIK ANDROID */

window.onAndroidAudioScan = function(json) {
    try {
        const list = JSON.parse(json);

        androidTracks = list.map(item => ({
            androidUri: item.uri,
            name: item.title || item.filename || "Tanpa judul",
            filename: item.filename || "Audio Android",
            artist: item.artist || "",
            album: item.album || "",
            duration: Number(item.duration) || 0,
            type: "audio/android"
        }));

        mergeTracks();

        toast(`${androidTracks.length} lagu ditemukan dari perangkat`);
    } catch (e) {
        console.error(e);
        toast("Gagal membaca daftar musik Android");
    }
};

window.onAndroidAudioPermissionDenied = function() {
    toast("Izin akses musik belum diberikan");
};

/* PEMUTAR MUSIK */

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
        } catch (e) {
            toast("Tidak dapat memutar audio");
        }
    } else {
        audio.pause();
    }
}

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

    loadTrack((current - 1 + tracks.length) % tracks.length, true);
}

$("play").onclick = togglePlay;
$("next").onclick = next;
$("prev").onclick = prev;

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

$("speed").onclick = () => {
    speedIndex = (speedIndex + 1) % speeds.length;
    audio.playbackRate = speeds[speedIndex];
    $("speed").textContent = `Kecepatan ${speeds[speedIndex]}×`;
};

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
        $("seek").value = audio.currentTime / audio.duration * 1000;
        $("elapsed").textContent = fmt(audio.currentTime);
        $("total").textContent = fmt(audio.duration);
    }
};

audio.onloadedmetadata = () => {
    $("total").textContent = fmt(audio.duration);
};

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

$("clear").onclick = async () => {
    if (confirm("Hapus seluruh lagu tersimpan dari aplikasi ini?")) {
        await store("readwrite", s => s.clear());
        savedTracks = [];
        androidTracks = [];
        tracks = [];
        current = -1;
        stopAudio();
        render();
        toast("Koleksi aplikasi dikosongkan");
    }
};

$("editCover").onclick = () => {
    if (current < 0) return toast("Pilih lagu terlebih dahulu");

    if (isAndroidTrack(tracks[current])) {
        return toast("Sampul lagu hasil pemindaian belum bisa diedit");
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

/* EQUALIZER */

function setupAudioGraph() {
    if (audioCtx) return;

    const AC = window.AudioContext || window.webkitAudioContext;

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
            f.Q.value = .8;
            f.gain.value = 0;

            prev.connect(f);
            prev = f;
            filters.push(f);
        });

        prev.connect(audioCtx.destination);

    } catch (e) {
        console.warn(e);
        toast("Equalizer gagal diinisialisasi");
    }
}

$("eq").querySelectorAll("input").forEach(input => {
    input.oninput = () => {
        setupAudioGraph();

        const f = filters[Number(input.dataset.band)];

        if (f) {
            f.gain.value = eqEnabled ? Number(input.value) : 0;
        }
    };
});

$("eqToggle").onclick = () => {
    eqEnabled = !eqEnabled;

    $("eqToggle").textContent = eqEnabled ? "Aktif" : "Nonaktif";
    $("eqToggle").classList.toggle("active", eqEnabled);

    filters.forEach((f, i) => {
        f.gain.value = eqEnabled
            ? Number($("eq").querySelectorAll("input")[i].value)
            : 0;
    });
};

$("eqReset").onclick = () => {
    $("eq").querySelectorAll("input").forEach(i => i.value = 0);
    filters.forEach(f => f.gain.value = 0);
    toast("Equalizer direset");
};

$("volumeBtn").onclick = () => $("volume").focus();

/* MEDIA SESSION */

function setMedia() {
    if (!("mediaSession" in navigator) || current < 0) return;

    const t = tracks[current];

    try {
        navigator.mediaSession.metadata = new MediaMetadata({
            title: t.name,
            artist: t.artist || "Darussalam Music",
            album: t.album || "Koleksi pribadi"
        });

        navigator.mediaSession.setActionHandler("play", () => audio.play());
        navigator.mediaSession.setActionHandler("pause", () => audio.pause());
        navigator.mediaSession.setActionHandler("previoustrack", prev);
        navigator.mediaSession.setActionHandler("nexttrack", next);

        navigator.mediaSession.setActionHandler("seekto", d => {
            if (Number.isFinite(d.seekTime)) {
                audio.currentTime = d.seekTime;
            }
        });

    } catch (e) {
        console.debug(e);
    }
}

/* INISIALISASI */

(async () => {
    try {
        db = await openDB();

        savedTracks = await getAll();
        tracks = [...savedTracks];

        render();

        if (tracks.length) {
            await loadTrack(0, false);
        }

        if (window.AndroidAudio &&
            typeof window.AndroidAudio.scanAudio === "function") {
            window.AndroidAudio.scanAudio();
        }

    } catch (e) {
        console.error(e);
        toast("Penyimpanan lokal tidak tersedia");
    }
})();

if ("serviceWorker" in navigator && location.protocol !== "file:") {
    window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js")
            .catch(console.error);
    });
}
