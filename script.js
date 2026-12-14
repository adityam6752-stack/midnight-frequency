"use strict";

/* ==========================================
   MIDNIGHT FREQUENCY
   Local browser-based music analysis
========================================== */

const audioUpload = document.getElementById("audioUpload");
const uploadArea = document.getElementById("uploadArea");
const uploadStatus = document.getElementById("uploadStatus");
const trackList = document.getElementById("trackList");
const recommendationList = document.getElementById("recommendationList");

let audioContext = null;
let tracks = [];
let isAnalyzing = false;
let recommendationRequest = 0;

/* ==========================================
   HELPERS
========================================== */

function createElement(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
}

function updateText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

function getAudioContext() {
    if (!audioContext) {
        const AudioContextClass =
            window.AudioContext || window.webkitAudioContext;

        if (!AudioContextClass) {
            throw new Error("Your browser does not support audio analysis.");
        }

        audioContext = new AudioContextClass();
    }

    return audioContext;
}

function showStatus(message, isError = false) {
    if (!uploadStatus) return;

    uploadStatus.className = "empty-state";
    uploadStatus.textContent = message;
    uploadStatus.style.color = isError ? "#ff9292" : "";
}

/* ==========================================
   FILE UPLOAD
========================================== */

if (audioUpload) {
    audioUpload.addEventListener("change", async event => {
        const files = Array.from(event.target.files || []);
        if (files.length) await analyzeFiles(files);
        audioUpload.value = "";
    });
}

if (uploadArea) {
    uploadArea.addEventListener("dragover", event => {
        event.preventDefault();
        uploadArea.classList.add("drag-active");
    });

    uploadArea.addEventListener("dragleave", () => {
        uploadArea.classList.remove("drag-active");
    });

    uploadArea.addEventListener("drop", async event => {
        event.preventDefault();
        uploadArea.classList.remove("drag-active");

        const files = Array.from(event.dataTransfer.files || [])
            .filter(file =>
                file.type === "audio/mpeg" ||
                file.name.toLowerCase().endsWith(".mp3")
            );

        if (files.length) {
            await analyzeFiles(files);
        } else {
            showStatus("Please select valid MP3 files.", true);
        }
    });
}

/* ==========================================
   ANALYSIS PROCESS
========================================== */

async function analyzeFiles(files) {
    if (isAnalyzing) {
        showStatus("One moment. The current analysis is still running.");
        return;
    }

    isAnalyzing = true;
    let successful = 0;
    let failed = 0;

    showStatus(`Preparing ${files.length} track(s)...`);

    try {
        const context = getAudioContext();

        if (context.state === "suspended") {
            await context.resume();
        }

        for (let i = 0; i < files.length; i++) {
            const file = files[i];

            if (
                file.type !== "audio/mpeg" &&
                !file.name.toLowerCase().endsWith(".mp3")
            ) {
                failed++;
                continue;
            }

            showStatus(`Reading ${i + 1}/${files.length}: ${file.name}`);

            try {
                const arrayBuffer = await file.arrayBuffer();
                const audioBuffer = await context.decodeAudioData(arrayBuffer);

                const result = analyzeAudio(audioBuffer);

                tracks.unshift({
                    id: `${Date.now()}-${Math.random()}`,
                    name: file.name.replace(/\.mp3$/i, ""),
                    duration: audioBuffer.duration,
                    sampleRate: audioBuffer.sampleRate,
                    ...result
                });

                successful++;
            } catch (error) {
                console.error("Could not analyze:", file.name, error);
                failed++;
            }
        }

        renderAll();

        if (successful && !failed) {
            showStatus(`${successful} track(s) analyzed. Looking good.`);
        } else if (successful) {
            showStatus(`${successful} analyzed. ${failed} could not be processed.`);
        } else {
            showStatus("No tracks could be analyzed. Check your MP3 files.", true);
        }

    } catch (error) {
        console.error(error);
        showStatus(error.message || "Audio analysis is unavailable.", true);
    } finally {
        isAnalyzing = false;
    }
}

/* ==========================================
   AUDIO ANALYSIS
========================================== */

function analyzeAudio(buffer) {
    const channels = [];

    for (let c = 0; c < buffer.numberOfChannels; c++) {
        channels.push(buffer.getChannelData(c));
    }

    const length = buffer.length;
    const sampleRate = buffer.sampleRate;

    let sumSquares = 0;
    let peak = 0;
    let crossings = 0;
    let previous = 0;

    for (let i = 0; i < length; i++) {
        let sample = 0;

        for (let c = 0; c < channels.length; c++) {
            sample += channels[c][i];
        }

        sample /= channels.length;
        sumSquares += sample * sample;
        peak = Math.max(peak, Math.abs(sample));

        if (
            (sample >= 0 && previous < 0) ||
            (sample < 0 && previous >= 0)
        ) {
            crossings++;
        }

        previous = sample;
    }

    const rms = Math.sqrt(sumSquares / length);
    const loudness = rms > 0 ? 20 * Math.log10(rms) : -100;
    const peakDb = peak > 0 ? 20 * Math.log10(peak) : -100;
    const zeroCrossingRate = crossings / length;

    const spectrum = analyzeSpectrum(channels, sampleRate, length);
    const bpm = estimateBPM(channels, sampleRate, length);

    const energy = Math.min(100, Math.round(rms * 230));

    const data = {
        rms,
        peak,
        bpm,
        energy,
        spectrum,
        loudness,
        peakDb,
        zeroCrossingRate
    };

    return {
        ...data,
        rating: calculateRating(data),
        description: generateDescription(data),
        conclusion: generateConclusion(data),
        vibes: detectVibe(data)
    };
}

/* ==========================================
   FFT
========================================== */

function fft(real, imag) {
    const n = real.length;
    let j = 0;

    for (let i = 1; i < n; i++) {
        let bit = n >> 1;

        while (j & bit) {
            j ^= bit;
            bit >>= 1;
        }

        j ^= bit;

        if (i < j) {
            [real[i], real[j]] = [real[j], real[i]];
            [imag[i], imag[j]] = [imag[j], imag[i]];
        }
    }

    for (let size = 2; size <= n; size *= 2) {
        const half = size / 2;
        const angle = -2 * Math.PI / size;
        const stepReal = Math.cos(angle);
        const stepImag = Math.sin(angle);

        for (let start = 0; start < n; start += size) {
            let wr = 1;
            let wi = 0;

            for (let k = 0; k < half; k++) {
                const even = start + k;
                const odd = even + half;

                const tr = wr * real[odd] - wi * imag[odd];
                const ti = wr * imag[odd] + wi * real[odd];

                real[odd] = real[even] - tr;
                imag[odd] = imag[even] - ti;

                real[even] += tr;
                imag[even] += ti;

                const nextWr = wr * stepReal - wi * stepImag;
                wi = wr * stepImag + wi * stepReal;
                wr = nextWr;
            }
        }
    }
}

function analyzeSpectrum(channels, sampleRate, length) {
    const size = 2048;
    const half = size / 2;
    const windows = 12;

    const bands = { bass: 0, mid: 0, treble: 0 };

    let totalMagnitude = 0;
    let weightedFrequency = 0;

    for (let w = 0; w < windows; w++) {
        const start = Math.floor(
            (w / windows) * Math.max(0, length - size)
        );

        const real = new Float64Array(size);
        const imag = new Float64Array(size);

        for (let i = 0; i < size; i++) {
            let sample = 0;

            for (let c = 0; c < channels.length; c++) {
                sample += channels[c][start + i] || 0;
            }

            sample /= channels.length;

            const windowValue =
                0.5 - 0.5 * Math.cos(2 * Math.PI * i / (size - 1));

            real[i] = sample * windowValue;
        }

        fft(real, imag);

        for (let i = 1; i < half; i++) {
            const magnitude = Math.hypot(real[i], imag[i]);
            const frequency = i * sampleRate / size;

            totalMagnitude += magnitude;
            weightedFrequency += frequency * magnitude;

            if (frequency < 250) {
                bands.bass += magnitude;
            } else if (frequency < 4000) {
                bands.mid += magnitude;
            } else {
                bands.treble += magnitude;
            }
        }
    }

    const total = bands.bass + bands.mid + bands.treble;

    const percentage = value =>
        total > 0 ? Math.round(value / total * 100) : 0;

    return {
        centroid: totalMagnitude > 0
            ? Math.round(weightedFrequency / totalMagnitude)
            : 0,
        bass: percentage(bands.bass),
        mid: percentage(bands.mid),
        treble: percentage(bands.treble)
    };
}

/* ==========================================
   BPM ESTIMATION
========================================== */

function estimateBPM(channels, sampleRate, length) {
    const frameSize = 1024;
    const envelope = [];

    for (let start = 0; start < length; start += frameSize) {
        let energy = 0;
        let count = 0;
        const end = Math.min(start + frameSize, length);

        for (let i = start; i < end; i += 4) {
            let sample = 0;

            for (let c = 0; c < channels.length; c++) {
                sample += channels[c][i] || 0;
            }

            sample /= channels.length;
            energy += sample * sample;
            count++;
        }

        envelope.push(count ? Math.sqrt(energy / count) : 0);
    }

    const rate = sampleRate / frameSize;
    if (envelope.length < 30) return 0;

    const average =
        envelope.reduce((a, b) => a + b, 0) / envelope.length;

    const signal = envelope.map(value => Math.max(0, value - average));

    let bestLag = 0;
    let bestScore = -Infinity;

    const minLag = Math.floor(rate * 60 / 200);
    const maxLag = Math.floor(rate * 60 / 60);

    for (let lag = minLag; lag <= maxLag; lag++) {
        let score = 0;

        for (let i = 0; i < signal.length - lag; i++) {
            score += signal[i] * signal[i + lag];
        }

        if (score > bestScore) {
            bestScore = score;
            bestLag = lag;
        }
    }

    return bestLag ? Math.round(60 * rate / bestLag) : 0;
}

/* ==========================================
   AUDIO PROFILE SCORE
========================================== */

function calculateRating(data) {
    let score = 5;

    if (data.rms > 0.02) score += 1;
    if (data.rms > 0.08) score += 0.5;
    if (data.peak > 0.1) score += 0.5;

    if (data.bpm >= 60 && data.bpm <= 180) {
        score += 1;
    }

    if (data.spectrum.centroid > 100) {
        score += 0.5;
    }

    return Math.min(10, Math.round(score * 10) / 10);
}

/* ==========================================
   VIBE ESTIMATOR
========================================== */

function detectVibe(data) {
    const tags = [];

    if (data.energy < 22) tags.push("calm");
    else if (data.energy < 48) tags.push("chill");
    else tags.push("energetic");

    if (data.bpm > 0) {
        if (data.bpm < 90) tags.push("slow");
        else if (data.bpm < 125) tags.push("mid-tempo");
        else tags.push("fast");
    }

    if (data.spectrum.bass > 40) tags.push("bass-heavy");
    if (data.spectrum.treble > 35) tags.push("bright");
    if (data.spectrum.mid > 60) tags.push("warm");

    if (data.energy < 30 && data.bpm > 0 && data.bpm < 100) {
        tags.push("dreamy");
    }

    if (data.energy >= 30 && data.bpm >= 110) {
        tags.push("bold");
    }

    return tags;
}

/* ==========================================
   REVIEW ENGINE
========================================== */

function generateDescription(data) {
    const energyLine =
        data.energy < 22
            ? "This one's taking the slow lane. The measured energy is pretty low."
            : data.energy < 48
                ? "It's sitting in that comfortable middle ground. Not too quiet, not too intense."
                : "There's more movement here. The measured energy gives it a stronger push.";

    const tempoLine =
        !data.bpm
            ? "I couldn't get a reliable tempo estimate."
            : data.bpm < 90
                ? "The estimated pace is slow, so it doesn't feel rushed on paper."
                : data.bpm < 125
                    ? "The estimated pace is right in the mid-tempo zone."
                    : "The estimated pace is on the faster side.";

    let soundLine;

    if (
        data.spectrum.bass > data.spectrum.mid &&
        data.spectrum.bass > data.spectrum.treble
    ) {
        soundLine = "The lower frequencies are doing most of the talking.";
    } else if (data.spectrum.treble > data.spectrum.mid) {
        soundLine = "The higher frequencies stand out more in the measured sound.";
    } else {
        soundLine = "The mid-range carries a noticeable share of the sound.";
    }

    return `${energyLine} ${tempoLine} ${soundLine}`;
}

function generateConclusion(data) {
    if (data.energy < 22 && data.bpm < 90) {
        return "A laid-back profile. This could fit nicely into a slower listening session.";
    }

    if (data.energy >= 48 && data.bpm >= 125) {
        return "A high-energy profile. This one brings a much faster pace to the collection.";
    }

    if (data.spectrum.bass > 40) {
        return "The low end gives this track profile its main character. A bass-forward addition to your library.";
    }

    return "A fairly balanced profile. It adds a different shade without going too far in one direction.";
}

function getReview(track) {
    const good = [];
    const missing = [];

    if (track.energy < 22) {
        good.push("A restrained energy profile.");
        missing.push("Less intensity in the measured dynamics.");
    } else if (track.energy >= 48) {
        good.push("A strong measured energy level.");
        missing.push("It may feel less relaxed than slower tracks in your library.");
    } else {
        good.push("A middle-ground energy profile.");
        missing.push("It doesn't lean strongly towards either extreme.");
    }

    if (track.spectrum.bass > 40) {
        good.push("A noticeable low-frequency presence.");
    } else {
        missing.push("The low-frequency range isn't dominant.");
    }

    if (track.spectrum.treble > 35) {
        good.push("A noticeable high-frequency presence.");
    } else {
        missing.push("The high-frequency range isn't especially prominent.");
    }

    if (track.bpm > 0 && track.bpm < 90) {
        good.push("A slower estimated tempo.");
    } else if (track.bpm >= 125) {
        good.push("A faster estimated tempo.");
    }

    const verdict = track.energy < 22
        ? "A slow-burn kind of profile. No need to rush this one."
        : track.energy >= 48
            ? "More energy, more movement. This track doesn't sit quietly in the background."
            : "A balanced addition. Not trying to do too much, and that's its own lane.";

    return {
        intro: track.energy < 22
            ? "Okay, this one is keeping things low-key. Let's see what the sound profile says."
            : track.energy >= 48
                ? "This one has a little more drive. Let's break down the sound."
                : "A middle-ground sound profile. Here's what stands out.",
        good: good.slice(0, 3),
        missing: missing.slice(0, 3),
        verdict
    };
}

/* ==========================================
   DURATION FORMAT
========================================== */

function formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remaining = Math.floor(seconds % 60);

    return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

/* ==========================================
   TRACK REVIEW CARD
========================================== */

function renderTracks() {
    if (!trackList) return;
    trackList.replaceChildren();

    if (!tracks.length) {
        trackList.appendChild(createElement(
            "div",
            "empty-state",
            "No tracks added yet. Your collection starts here."
        ));
        return;
    }

    tracks.forEach(track => {
        const card = createElement("div", "track-item");
        const info = createElement("div", "track-info");

        info.append(
            createElement("strong", "track-title", track.name),
            createElement(
                "small",
                "track-artist",
                `${formatDuration(track.duration)} · ${track.bpm || "Unknown"} BPM`
            )
        );

        const score = createElement(
            "div",
            "track-score",
            `${track.rating}/10`
        );

        card.append(info, score);

        const review = getReview(track);
        const reviewCard = createElement("div", "review-card");

        const heading = createElement("div", "review-heading");
        heading.append(
            createElement("span", "review-label", "First impression"),
            createElement("span", "recommendation-tag", track.vibes.slice(0, 2).join(" · "))
        );

        reviewCard.append(
            heading,
            createElement("p", "review-intro", review.intro + " " + track.description)
        );

        const goodBlock = createElement("div", "review-block");
        goodBlock.appendChild(createElement("h4", "", "The good stuff"));

        const goodList = createElement("ul");
        review.good.forEach(item => {
            goodList.appendChild(createElement("li", "", item));
        });
        goodBlock.appendChild(goodList);

        const missingBlock = createElement("div", "review-block");
        missingBlock.appendChild(createElement("h4", "", "What's missing"));

        const missingList = createElement("ul");
        review.missing.forEach(item => {
            missingList.appendChild(createElement("li", "", item));
        });
        missingBlock.appendChild(missingList);

        const verdict = createElement(
            "div",
            "review-verdict",
            `FINAL VERDICT — ${review.verdict}`
        );

        reviewCard.append(goodBlock, missingBlock, verdict);
        card.appendChild(reviewCard);

        const removeButton = createElement("button", "remove-track", "Remove");
        removeButton.type = "button";

        removeButton.addEventListener("click", () => {
            tracks = tracks.filter(item => item.id !== track.id);
            renderAll();
        });

        card.appendChild(removeButton);
        trackList.appendChild(card);
    });
}

/* ==========================================
   DASHBOARD
========================================== */

function renderStats() {
    updateText("tracksCount", tracks.length);

    if (!tracks.length) {
        updateText("averageRating", "--");
        updateText("topGenre", "--");
        updateText("profileScore", "--");
        updateText("diversityScore", "--");
        updateText("profileType", "Unknown");

        const bar = document.getElementById("diversityBar");
        if (bar) bar.style.width = "0%";
        return;
    }

    const average =
        tracks.reduce((sum, track) => sum + track.rating, 0) / tracks.length;

    updateText("averageRating", average.toFixed(1) + "/10");
    updateText("topGenre", "Undetected");
    updateText("profileScore", Math.round(average * 10));

    const energies = tracks.map(track => track.energy);
    const bpms = tracks.map(track => track.bpm).filter(Boolean);

    const energyRange = Math.max(...energies) - Math.min(...energies);
    const tempoRange = bpms.length > 1
        ? Math.max(...bpms) - Math.min(...bpms)
        : 0;

    const diversity = Math.min(
        100,
        Math.round(energyRange + tempoRange * 0.25)
    );

    updateText("diversityScore", diversity + "%");

    const bar = document.getElementById("diversityBar");
    if (bar) bar.style.width = diversity + "%";

    const avgEnergy =
        energies.reduce((a, b) => a + b, 0) / energies.length;

    let profile = "Balanced Listener";

    if (avgEnergy < 20) profile = "Calm Explorer";
    else if (avgEnergy > 50) profile = "High Energy";
    else if (diversity > 60) profile = "Versatile Listener";

    updateText("profileType", profile);
}

/* ==========================================
   DISCOVERY ENGINE
   Live catalogue search + varied recommendations
========================================== */

// Only recommendation IDs and feedback are saved.
// Uploaded MP3 files and audio data are never stored.
const DISCOVERY_HISTORY_KEY = "midnightFrequency.recentRecommendations.v2";
const DISCOVERY_LIKES_KEY = "midnightFrequency.likedRecommendations.v2";
const DISCOVERY_SKIPS_KEY = "midnightFrequency.skippedRecommendations.v2";

function injectDiscoveryStyles() {
    if (document.getElementById("midnightDiscoveryStyles")) return;

    const style = document.createElement("style");
    style.id = "midnightDiscoveryStyles";
    style.textContent = `
        .recommendation-toolbar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            flex-wrap: wrap;
            gap: 12px;
            margin-bottom: 16px;
        }
        .recommendation-toolbar .recommendation-note { margin: 0; }
        .recommendation-refresh,
        .recommendation-feedback {
            border: 1px solid rgba(174, 190, 255, .24);
            border-radius: 999px;
            padding: 9px 14px;
            color: #e9edff;
            background: rgba(111, 130, 205, .13);
            font: inherit;
            font-size: .82rem;
            cursor: pointer;
            transition: background .2s ease, border-color .2s ease, transform .2s ease;
        }
        .recommendation-refresh:hover,
        .recommendation-feedback:hover {
            background: rgba(130, 151, 235, .23);
            border-color: rgba(174, 190, 255, .48);
            transform: translateY(-1px);
        }
        .recommendation-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 8px;
            margin-top: 12px;
        }
        .recommendation-feedback { padding: 7px 11px; font-size: .76rem; }
        .recommendation-link {
            display: inline-block;
            margin-top: 9px;
            color: #b8c6ff;
            font-size: .82rem;
            text-decoration: underline;
            text-underline-offset: 3px;
        }
        .recommendation-art-fallback {
            display: grid;
            place-items: center;
            min-height: 120px;
            color: #c5ceff;
            font-size: 2rem;
            background: rgba(111, 130, 205, .12);
        }
        @media (max-width: 560px) {
            .recommendation-toolbar { align-items: flex-start; flex-direction: column; }
            .recommendation-refresh { width: 100%; }
        }
    `;
    document.head.appendChild(style);
}

injectDiscoveryStyles();

function readSavedList(key) {
    try {
        const value = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function saveList(key, list, limit = 60) {
    try {
        localStorage.setItem(key, JSON.stringify(list.slice(-limit)));
    } catch (error) {
        console.warn("Could not save discovery preference:", error);
    }
}

function shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

function getDiscoveryProfile() {
    const counts = {};
    let energyTotal = 0;
    let bpmTotal = 0;
    let bpmCount = 0;

    tracks.forEach(track => {
        energyTotal += track.energy || 0;
        if (track.bpm) {
            bpmTotal += track.bpm;
            bpmCount++;
        }

        (track.vibes || []).forEach(vibe => {
            counts[vibe] = (counts[vibe] || 0) + 1;
        });
    });

    const orderedVibes = Object.entries(counts)
        .sort((a, b) => b[1] - a[1])
        .map(([vibe]) => vibe);

    const averageEnergy = tracks.length ? energyTotal / tracks.length : 30;
    const averageBpm = bpmCount ? bpmTotal / bpmCount : 110;
    const likedGenres = readSavedList(DISCOVERY_LIKES_KEY)
        .map(item => typeof item === "string" ? "" : (item.genre || ""))
        .filter(Boolean);

    // Give less common traits a chance too, so every search isn't identical.
    const secondaryVibes = shuffle(orderedVibes.slice(1));
    const primaryVibes = orderedVibes.slice(0, 2);

    return {
        vibes: [...primaryVibes, ...secondaryVibes].slice(0, 5),
        averageEnergy,
        averageBpm,
        likedGenres
    };
}

const discoverySearchTerms = {
    dreamy: ["dream pop indie", "shoegaze alternative", "ethereal indie"],
    calm: ["indie folk mellow", "ambient alternative", "soft indie"],
    chill: ["chill alternative", "indie soul", "laid back indie"],
    energetic: ["indie rock upbeat", "alternative dance", "energetic alt pop"],
    slow: ["slowcore indie", "dream pop", "mellow alternative"],
    "mid-tempo": ["indie alternative", "alternative R&B", "indie pop"],
    fast: ["indie rock", "alt pop upbeat", "electronic alternative"],
    "bass-heavy": ["alternative R&B", "dark electronic", "bass driven alternative"],
    bright: ["synth pop", "indie dance", "bright alternative pop"],
    warm: ["indie soul", "indie folk", "warm alternative"],
    bold: ["alternative rock", "dark pop", "indie rock"],
    dark: ["darkwave", "dark alternative", "moody electronic"]
};

function buildDiscoveryQueries(profile) {
    const chosen = [];
    const add = term => {
        if (term && !chosen.includes(term)) chosen.push(term);
    };

    profile.vibes.forEach(vibe => {
        const options = shuffle(discoverySearchTerms[vibe] || []);
        if (options.length) add(options[0]);
    });

    profile.likedGenres.forEach(genre => add(`${genre} alternative music`));

    if (profile.averageEnergy < 22) add("mellow indie alternative");
    else if (profile.averageEnergy > 48) add("upbeat alternative music");
    else add("indie pop alternative");

    if (profile.averageBpm < 90) add("slow atmospheric music");
    else if (profile.averageBpm > 125) add("upbeat indie electronic");

    return shuffle(chosen).slice(0, 4);
}

function songIdentity(song) {
    return `${song.title || ""}::${song.artist || ""}`.toLowerCase().trim();
}

function getUploadedTrackNames() {
    return tracks.map(track => track.name.toLowerCase().replace(/\.mp3$/i, "").trim());
}

function isAlreadyInCollection(song, uploadedNames) {
    const title = (song.title || "").toLowerCase().trim();
    return uploadedNames.some(name =>
        name && (name.includes(title) || title.includes(name))
    );
}

async function searchMusicCatalogue(query) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&entity=song&limit=35&country=IN`;

    const response = await fetch(url);
    if (!response.ok) throw new Error("Music catalogue is temporarily unavailable.");

    const data = await response.json();

    return (data.results || [])
        .filter(item => item.trackId && item.trackName && item.artistName)
        .map(item => ({
            id: String(item.trackId),
            title: item.trackName,
            artist: item.artistName,
            album: item.collectionName || "",
            genre: item.primaryGenreName || "",
            artwork: item.artworkUrl100
                ? item.artworkUrl100.replace("100x100", "600x600")
                : "",
            url: item.trackViewUrl || "",
            preview: item.previewUrl || ""
        }));
}

function scoreDiscoverySong(song, profile) {
    const genreText = `${song.genre} ${song.title} ${song.album}`.toLowerCase();
    let score = 1;

    const genreSignals = {
        dreamy: ["dream", "shoegaze", "ethereal", "ambient", "atmospheric"],
        calm: ["folk", "acoustic", "ambient", "singer-songwriter"],
        chill: ["indie", "soul", "r&b", "alternative"],
        energetic: ["rock", "dance", "electronic", "pop"],
        slow: ["slow", "ambient", "folk", "acoustic"],
        "mid-tempo": ["indie", "alternative", "soul"],
        fast: ["rock", "dance", "electronic", "punk"],
        "bass-heavy": ["r&b", "hip-hop", "electronic", "dance"],
        bright: ["pop", "synth", "dance", "disco"],
        warm: ["soul", "folk", "acoustic", "indie"],
        bold: ["rock", "alternative", "metal", "dark"],
        dark: ["dark", "goth", "electronic", "wave", "alternative"]
    };

    const matched = [];
    profile.vibes.forEach(vibe => {
        const signals = genreSignals[vibe] || [];
        if (signals.some(signal => genreText.includes(signal))) {
            score += 1.5;
            matched.push(vibe);
        }
    });

    if (song.genre && profile.likedGenres.some(genre =>
        genreText.includes(genre.toLowerCase()) ||
        genre.toLowerCase().includes(song.genre.toLowerCase())
    )) {
        score += 2;
    }

    score += Math.random() * 1.25;

    return { ...song, score, matched };
}

function chooseDiverseRecommendations(songs, count = 5) {
    const recent = new Set(readSavedList(DISCOVERY_HISTORY_KEY));
    const skipped = new Set(readSavedList(DISCOVERY_SKIPS_KEY));
    const uploadedNames = getUploadedTrackNames();

    const clean = songs.filter(song =>
        !isAlreadyInCollection(song, uploadedNames) &&
        !skipped.has(song.id)
    );

    const fresh = clean.filter(song => !recent.has(song.id));
    const pool = fresh.length >= count ? fresh : clean;

    const ranked = shuffle(pool).sort((a, b) => b.score - a.score);
    const chosen = [];
    const usedArtists = new Set();

    // First pass: one track per artist for a more varied playlist.
    for (const song of ranked) {
        const artistKey = song.artist.toLowerCase();
        if (!usedArtists.has(artistKey)) {
            chosen.push(song);
            usedArtists.add(artistKey);
        }
        if (chosen.length === count) break;
    }

    // Second pass: fill any remaining slots if the catalogue is narrow.
    if (chosen.length < count) {
        for (const song of ranked) {
            if (!chosen.some(item => item.id === song.id)) chosen.push(song);
            if (chosen.length === count) break;
        }
    }

    const history = [...readSavedList(DISCOVERY_HISTORY_KEY), ...chosen.map(song => song.id)];
    saveList(DISCOVERY_HISTORY_KEY, history, 80);

    return chosen;
}

const recommendationOpeners = [
    "Okay, hear me out —",
    "This one could be your next repeat.",
    "A little different, but stay with me.",
    "I can see this fitting into your playlist.",
    "This feels like a solid next discovery.",
    "Not the obvious pick, and that's the fun part.",
    "Your current sound led me to this one."
];

const recommendationReasons = {
    dreamy: [
        "Your tracks have that floaty, late-night side. This leans into it without being a copy.",
        "You seem to enjoy music with atmosphere. This one has a similar kind of space.",
        "There's a dreamy thread in your uploads, and this could fit right into that mood."
    ],
    calm: [
        "Your collection has room for slower, softer sounds. This is worth a listen.",
        "If you want something that doesn't rush, give this one a chance.",
        "This keeps things relaxed while bringing a slightly different flavour."
    ],
    energetic: [
        "Your uploads have some movement, and this brings another kind of energy.",
        "For the moments when you want the playlist to wake up a little.",
        "This has a stronger push, but it still sits near your current taste."
    ],
    "bass-heavy": [
        "You seem to like a noticeable low end. This explores that side in a different way.",
        "The sound profile points towards fuller, heavier sounds — this could work.",
        "A good pick if you want that deeper, bass-led feel."
    ],
    bright: [
        "There's a brighter side to your collection. This takes that in a fresh direction.",
        "This could add a little colour to your current playlist.",
        "A brighter sound, without feeling completely out of place."
    ],
    warm: [
        "Your uploads have a warm side. This feels like a natural little detour.",
        "This could sit nicely between the softer tracks in your collection.",
        "A warm-sounding discovery that doesn't feel like the same old pick."
    ],
    dark: [
        "There's a moodier side to your taste. This explores that lane.",
        "If you're in the mood for something darker, this one's worth checking.",
        "This adds another shade to the atmosphere in your collection."
    ],
    chill: [
        "This keeps the relaxed feel but gives your playlist a new direction.",
        "A laid-back pick that could grow on you after a couple of listens.",
        "Your collection has a chill side, and this fits without copying it."
    ],
    default: [
        "It shares a few broad music signals with your uploads, but brings its own sound.",
        "This is a small step outside your usual lane — sometimes that's where the good finds are.",
        "A fresh direction based on the overall feel of your collection."
    ]
};

function explainMatch(song) {
    const bestVibe = song.matched && song.matched.length
        ? song.matched[0]
        : "default";
    const reasons = recommendationReasons[bestVibe] || recommendationReasons.default;
    return `${recommendationOpeners[Math.floor(Math.random() * recommendationOpeners.length)]} ${reasons[Math.floor(Math.random() * reasons.length)]}`;
}

function createRecommendationCard(song) {
    const card = createElement("article", "recommendation-item");
    const art = createElement("div", "recommendation-art");
    const image = createElement("img");

    image.alt = `${song.title} album artwork`;
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";

    if (song.artwork) {
        image.src = song.artwork;
        art.appendChild(image);
    } else {
        art.appendChild(createElement("div", "recommendation-art-fallback", "♪"));
    }

    const content = createElement("div", "recommendation-content");
    content.append(
        createElement("h4", "recommendation-title", song.title),
        createElement("p", "recommendation-artist", song.artist),
        createElement("p", "recommendation-reason", explainMatch(song)),
        createElement(
            "span",
            "recommendation-tag",
            song.genre || "A new discovery"
        )
    );

    if (song.url) {
        const link = createElement("a", "recommendation-link", "Find this track");
        link.href = song.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        content.appendChild(link);
    }

    const actions = createElement("div", "recommendation-actions");
    const likeButton = createElement("button", "recommendation-feedback", "More like this");
    const skipButton = createElement("button", "recommendation-feedback", "Not my vibe");

    likeButton.type = "button";
    skipButton.type = "button";

    likeButton.addEventListener("click", () => {
        const likes = readSavedList(DISCOVERY_LIKES_KEY);
        if (!likes.some(item => item && item.id === song.id)) {
            likes.push({ id: song.id, genre: song.genre, title: song.title });
        }
        saveList(DISCOVERY_LIKES_KEY, likes);
        showStatus(`Got it. I'll look for more around ${song.genre || "this sound"}.`);
        renderRecommendations();
    });

    skipButton.addEventListener("click", () => {
        const skips = readSavedList(DISCOVERY_SKIPS_KEY);
        if (!skips.includes(song.id)) skips.push(song.id);
        saveList(DISCOVERY_SKIPS_KEY, skips);
        showStatus("Fair enough. I'll leave this one out of your next picks.");
        renderRecommendations();
    });

    actions.append(likeButton, skipButton);
    content.appendChild(actions);
    card.append(art, content);

    return card;
}

/* ==========================================
   RECOMMENDATION DISPLAY
========================================== */

async function renderRecommendations() {
    if (!recommendationList) return;

    const requestId = ++recommendationRequest;
    recommendationList.replaceChildren();

    if (!tracks.length) {
        recommendationList.textContent =
            "Add a few tracks first. I'll use their sound to find your next discoveries.";
        return;
    }

    const heading = createElement("div", "recommendation-toolbar");
    heading.appendChild(createElement(
        "p",
        "recommendation-note",
        "Fresh picks, based on the sound of your collection."
    ));

    const refreshButton = createElement(
        "button",
        "recommendation-refresh",
        "Find me something new"
    );

    refreshButton.type = "button";
    refreshButton.addEventListener("click", () => renderRecommendations());

    heading.appendChild(refreshButton);
    recommendationList.appendChild(heading);

    const loading = createElement(
        "p",
        "recommendation-loading",
        "Looking beyond your usual playlist..."
    );

    recommendationList.appendChild(loading);

    try {
        const profile = getDiscoveryProfile();
        const queries = buildDiscoveryQueries(profile);

        const results = await Promise.allSettled(
            queries.map(query => searchMusicCatalogue(query))
        );

        if (requestId !== recommendationRequest) return;

        const catalogue = results
            .filter(result => result.status === "fulfilled")
            .flatMap(result => result.value);

        const unique = [...new Map(
            catalogue.map(song => [song.id, song])
        ).values()];

        if (!unique.length) {
            loading.textContent =
                "The music catalogue isn't responding right now. Try again in a moment.";
            return;
        }

        const scored = unique.map(song =>
            scoreDiscoverySong(song, profile)
        );

        const recommendations = chooseDiverseRecommendations(scored, 5);

        if (requestId !== recommendationRequest) return;

        loading.remove();

        if (!recommendations.length) {
            recommendationList.appendChild(createElement(
                "p",
                "recommendation-empty",
                "You've explored most of these picks. Add a few more tracks or try again later for a wider search."
            ));
            return;
        }

        const grid = createElement("div", "recommendation-grid");

        recommendations.forEach(song => {
            grid.appendChild(createRecommendationCard(song));
        });

        recommendationList.appendChild(grid);

        recommendationList.appendChild(createElement(
            "p",
            "recommendation-note",
            "Picks are discovered through the iTunes music catalogue and matched using estimated audio patterns and catalogue genres. Your recent picks help reduce repeats on this browser."
        ));

    } catch (error) {
        console.error("Recommendation search failed:", error);

        if (requestId === recommendationRequest) {
            loading.textContent =
                "Couldn't reach the music catalogue. Check your connection and try again.";
        }
    }
}

/* ==========================================
   RENDER EVERYTHING
========================================== */

function renderAll() {
    renderTracks();
    renderStats();
    renderRecommendations();
}

/* ==========================================
   INITIAL STATE
========================================== */

renderAll();

console.log("Midnight Frequency is ready.");
