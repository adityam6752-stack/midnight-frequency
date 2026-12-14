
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
   CURATED SONG CATALOGUE
========================================== */

const songDatabase = [
    { title: "Space Song", artist: "Beach House", tags: ["dreamy", "calm", "slow", "warm"] },
    { title: "Apocalypse", artist: "Cigarettes After Sex", tags: ["dreamy", "calm", "slow", "warm"] },
    { title: "K.", artist: "Cigarettes After Sex", tags: ["dreamy", "calm", "slow"] },
    { title: "Sweater Weather", artist: "The Neighbourhood", tags: ["dreamy", "chill", "mid-tempo", "warm"] },
    { title: "The Night We Met", artist: "Lord Huron", tags: ["dreamy", "calm", "slow", "warm"] },
    { title: "505", artist: "Arctic Monkeys", tags: ["chill", "dreamy", "mid-tempo", "bold"] },
    { title: "Do I Wanna Know?", artist: "Arctic Monkeys", tags: ["bass-heavy", "chill", "mid-tempo", "bold"] },
    { title: "After Dark", artist: "Mr.Kitty", tags: ["dreamy", "bass-heavy", "mid-tempo", "bold"] },
    { title: "The Less I Know The Better", artist: "Tame Impala", tags: ["chill", "mid-tempo", "bass-heavy"] },
    { title: "Midnight City", artist: "M83", tags: ["energetic", "bright", "fast", "dreamy"] },
    { title: "Blinding Lights", artist: "The Weeknd", tags: ["energetic", "bright", "fast", "bold"] },
    { title: "Levitating", artist: "Dua Lipa", tags: ["energetic", "bright", "fast"] },
    { title: "R U Mine?", artist: "Arctic Monkeys", tags: ["energetic", "bass-heavy", "fast", "bold"] },
    { title: "Nights", artist: "Frank Ocean", tags: ["chill", "dreamy", "mid-tempo", "warm"] },
    { title: "505", artist: "Arctic Monkeys", tags: ["dreamy", "mid-tempo", "bold"] },
    { title: "Somebody Else", artist: "The 1975", tags: ["dreamy", "chill", "mid-tempo"] },
    { title: "Eventually", artist: "Tame Impala", tags: ["dreamy", "chill", "mid-tempo"] },
    { title: "The Perfect Girl", artist: "Mareux", tags: ["dark", "dreamy", "mid-tempo", "bass-heavy"] },
    { title: "505", artist: "Arctic Monkeys", tags: ["chill", "dreamy", "mid-tempo", "bold"] },
    { title: "Electric Feel", artist: "MGMT", tags: ["bright", "chill", "mid-tempo"] }
];

// Remove duplicate title/artist entries.
const uniqueSongDatabase = [
    ...new Map(
        songDatabase.map(song => [
            `${song.title.toLowerCase()}-${song.artist.toLowerCase()}`,
            song
        ])
    ).values()
];

function getSongRecommendations() {
    const vibeCounts = {};

    tracks.forEach(track => {
        track.vibes.forEach(vibe => {
            vibeCounts[vibe] = (vibeCounts[vibe] || 0) + 1;
        });
    });

    const topVibes = Object.entries(vibeCounts)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(item => item[0]);

    const uploadedNames = tracks.map(track =>
        track.name.toLowerCase().replace(/\s+/g, " ").trim()
    );

    return uniqueSongDatabase
        .filter(song =>
            !uploadedNames.some(name =>
                name.includes(song.title.toLowerCase()) ||
                song.title.toLowerCase().includes(name)
            )
        )
        .map(song => {
            const matches = song.tags.filter(tag => topVibes.includes(tag));
            return { ...song, matches, score: matches.length };
        })
        .filter(song => song.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 5);
}

function explainMatch(song) {
    const matches = song.matches;

    if (matches.includes("dreamy")) {
        return "Your collection has a dreamy side. This could fit that atmosphere.";
    }

    if (matches.includes("bass-heavy")) {
        return "Your audio profile leans towards stronger low frequencies. Try this direction.";
    }

    if (matches.includes("energetic")) {
        return "Your collection shows a more energetic side. This is another direction to explore.";
    }

    if (matches.includes("calm")) {
        return "Your collection has a calmer profile. This could be a good next listen.";
    }

    return "This track shares some of the audio-pattern tags found in your collection.";
}

/* ==========================================
   ALBUM ARTWORK — FREE ITUNES SEARCH
========================================== */

async function getAlbumArtwork(song) {
    const query = encodeURIComponent(`${song.title} ${song.artist}`);
    const url = `https://itunes.apple.com/search?term=${query}&entity=song&limit=5`;

    try {
        const response = await fetch(url);

        if (!response.ok) throw new Error("Artwork search failed");

        const data = await response.json();

        const match = data.results.find(item =>
            item.trackName &&
            item.artistName &&
            item.trackName.toLowerCase() === song.title.toLowerCase() &&
            item.artistName.toLowerCase().includes(song.artist.toLowerCase())
        ) || data.results[0];

        if (!match || !match.artworkUrl100) return "";

        return match.artworkUrl100.replace("100x100", "600x600");
    } catch (error) {
        console.warn("Could not load artwork:", song.title, error);
        return "";
    }
}

/* ==========================================
   RECOMMENDATION CARDS
========================================== */

async function renderRecommendations() {
    if (!recommendationList) return;

    const requestId = ++recommendationRequest;
    recommendationList.replaceChildren();

    if (!tracks.length) {
        recommendationList.textContent =
            "Add some tracks first. Your next discoveries will show up here.";
        return;
    }

    const recommendations = getSongRecommendations();

    if (!recommendations.length) {
        recommendationList.textContent =
            "Your collection is still building its profile. Add a few more tracks for better matches.";
        return;
    }

    const grid = createElement("div", "recommendation-grid");
    recommendationList.appendChild(grid);

    const cards = recommendations.map(song => {
        const card = createElement("article", "recommendation-item");
        const art = createElement("div", "recommendation-art");
        const image = createElement("img");

        image.alt = `${song.title} album artwork`;
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";

        art.appendChild(image);

        const content = createElement("div", "recommendation-content");

        content.append(
            createElement("h4", "recommendation-title", song.title),
            createElement("p", "recommendation-artist", song.artist),
            createElement("p", "recommendation-reason", explainMatch(song)),
            createElement(
                "span",
                "recommendation-tag",
                `${song.matches.length} vibe match${song.matches.length === 1 ? "" : "es"}`
            )
        );

        card.append(art, content);
        grid.appendChild(card);

        return { song, image };
    });

    for (const item of cards) {
        const artwork = await getAlbumArtwork(item.song);

        if (requestId !== recommendationRequest) return;

        if (artwork) {
            item.image.src = artwork;
        } else {
            item.image.style.display = "none";
        }
    }

    if (requestId !== recommendationRequest) return;

    recommendationList.appendChild(createElement(
        "p",
        "recommendation-note",
        "Recommendations are matched using audio-pattern estimates and a curated song catalogue. Album artwork is retrieved from the iTunes Search service when available."
    ));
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
