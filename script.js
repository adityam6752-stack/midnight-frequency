/* Midnight Frequency 2.0
   Local audio analysis + music discovery through the public iTunes Search API.
   Audio files are decoded in this browser and are never uploaded by this script.
   Important: audio features are estimates, not song recognition or true AI genre detection. */
(() => {
  "use strict";
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const state = { tracks: [], recommendations: [], filter: "all", busy: false, audioContext: null };
  const input = $("#audioInput"), dropzone = $("#dropzone"), trackList = $("#trackList");
  const toastEl = $("#toast"), preview = $("#previewPlayer");

  function toast(message) {
    toastEl.textContent = message; toastEl.classList.add("show");
    clearTimeout(toast._timer); toast._timer = setTimeout(() => toastEl.classList.remove("show"), 2800);
  }
  function safeText(value) { return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
  function formatTime(seconds) {
    if (!Number.isFinite(seconds)) return "—";
    return `${Math.floor(seconds/60)}:${String(Math.floor(seconds%60)).padStart(2,"0")}`;
  }
  function cleanName(filename) {
    return filename.replace(/\.[^.]+$/, "").replace(/[_]+/g," ").replace(/\s*[-–]\s*/g," — ").trim();
  }
  function parseFilename(filename) {
    const cleaned = cleanName(filename);
    const parts = cleaned.split(/\s+—\s+|\s+-\s+/);
    if (parts.length >= 2) return { title: parts[0].trim(), artist: parts.slice(1).join(" ").trim() };
    return { title: cleaned, artist: "" };
  }
  async function getContext() {
    if (!state.audioContext) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) throw new Error("Audio analysis is not supported in this browser.");
      state.audioContext = new Ctx();
    }
    if (state.audioContext.state === "suspended") await state.audioContext.resume();
    return state.audioContext;
  }
  async function analyzeFile(file) {
    const base = parseFilename(file.name);
    const track = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, file, name: base.title, artist: base.artist, duration: 0, bpm: null, energy: null, brightness: null, low: null, analysisError: false };
    try {
      const ctx = await getContext();
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
      track.duration = buffer.duration;
      const data = buffer.getChannelData(0);
      const sampleRate = buffer.sampleRate;
      const hop = Math.max(1, Math.floor(sampleRate * 0.5));
      let squares=0, peak=0, low=0, high=0, count=0;
      const limit = Math.min(data.length, sampleRate * 90);
      for (let i=0;i<limit;i++) {
        const v=data[i]; squares += v*v; peak=Math.max(peak,Math.abs(v)); count++;
        if (i%4===0) { if (i%32<16) low+=Math.abs(v); else high+=Math.abs(v); }
      }
      const rms=Math.sqrt(squares/Math.max(1,count));
      track.energy=Math.max(0,Math.min(100,Math.round(rms*260)));
      track.brightness=Math.max(0,Math.min(100,Math.round((high/(low+high+0.0001))*150)));
      track.low=Math.max(0,Math.min(100,Math.round((low/(low+high+0.0001))*150)));
      track.bpm=estimateTempo(data,sampleRate,hop,limit);
    } catch(err) { track.analysisError=true; }
    return track;
  }
  function estimateTempo(data,sr,hop,limit) {
    const frame=1024, envelope=[];
    for(let i=0;i+frame<limit;i+=hop){
      let sum=0; for(let j=0;j<frame;j+=8) sum+=Math.abs(data[i+j]);
      envelope.push(sum/(frame/8));
    }
    if(envelope.length<12) return null;
    const minLag=Math.max(1,Math.floor((60/180)*sr/hop));
    const maxLag=Math.min(envelope.length-2,Math.floor((60/65)*sr/hop));
    let bestLag=0,best=-Infinity;
    for(let lag=minLag;lag<=maxLag;lag++){
      let score=0; for(let i=lag;i<envelope.length;i++) score+=(envelope[i]-envelope[i-1])*(envelope[i-lag]-envelope[i-lag-1]);
      if(score>best){best=score;bestLag=lag;}
    }
    return bestLag ? Math.round(60*sr/(bestLag*hop)) : null;
  }
  function renderTracks() {
    trackList.innerHTML=state.tracks.map((t,i)=>`<div class="track-row"><span class="track-number">${String(i+1).padStart(2,"0")}</span><div class="track-meta"><b>${safeText(t.name)}</b><small>${safeText(t.artist || t.file.name)} · ${t.analysisError ? "audio details unavailable" : "added locally"}</small></div><span class="track-duration">${formatTime(t.duration)}</span><button class="remove-track" data-remove="${t.id}" aria-label="Remove ${safeText(t.name)}">×</button></div>`).join("");
    $("#analyzeRow").hidden=state.tracks.length===0;
    $("#clearTracks").hidden=state.tracks.length===0;
    $("#trackCountLabel").textContent=`${state.tracks.length} track${state.tracks.length===1?"":"s"} added`;
    $("#uploadStatus").textContent=state.tracks.length ? "Ready when you are. Your files remain on this device." : "Your files stay on this device and are not saved to a server.";
    $("#sidebarLibrary").innerHTML=state.tracks.length ? state.tracks.slice(0,5).map(t=>`<div class="mini-track"><img src="https://placehold.co/60x60/1b2943/c5d7f4?text=♫" alt=""><span>${safeText(t.name)}</span></div>`).join("") : '<div class="empty-library">Your tracks will appear here after you add them.</div>';
  }
  async function addFiles(files) {
    const valid=[...files].filter(f=>f.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(f.name));
    if(!valid.length){toast("Choose an audio file to get started.");return;}
    const room=Math.max(0,30-state.tracks.length);
    if(!room){toast("You can add up to 30 tracks at once.");return;}
    const chosen=valid.slice(0,room);
    toast(`Adding ${chosen.length} track${chosen.length===1?"":"s"}…`);
    for(const file of chosen){ const t=await analyzeFile(file); state.tracks.push(t); renderTracks(); }
    if(valid.length>room) toast("The playlist limit is 30 tracks.");
    else toast(`${chosen.length} track${chosen.length===1?"":"s"} added.`);
  }
  input.addEventListener("change",e=>{addFiles(e.target.files);input.value="";});
  ["dragenter","dragover"].forEach(evt=>dropzone.addEventListener(evt,e=>{e.preventDefault();dropzone.classList.add("dragging");}));
  ["dragleave","drop"].forEach(evt=>dropzone.addEventListener(evt,e=>{e.preventDefault();dropzone.classList.remove("dragging");}));
  dropzone.addEventListener("drop",e=>addFiles(e.dataTransfer.files));
  trackList.addEventListener("click",e=>{const btn=e.target.closest("[data-remove]");if(!btn)return;state.tracks=state.tracks.filter(t=>t.id!==btn.dataset.remove);renderTracks();});
  $("#clearTracks").addEventListener("click",()=>{state.tracks=[];state.recommendations=[];renderTracks();$("#insightsSection").hidden=true;renderRecommendations();});
  $("#heroUpload").addEventListener("click",()=>input.click());
  $("#exploreBtn").addEventListener("click",()=>$("#uploadPanel").scrollIntoView({behavior:"smooth",block:"center"}));

  function average(key){const vals=state.tracks.map(t=>t[key]).filter(Number.isFinite);return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;}
  function profile() {
    const energy=average("energy"), brightness=average("brightness"), low=average("low"), bpm=average("bpm");
    let mood="A little bit of everything", copy="Your playlist crosses different sounds. We'll keep the discovery wide instead of squeezing it into one label.";
    if(energy!==null && energy<22 && (bpm===null||bpm<105)){mood="Soft & unhurried";copy="Your tracks lean gentle and spacious. We'll look for melodies with room to breathe, without assuming every song has to be sad.";}
    else if(energy!==null && energy>48 && bpm!==null && bpm>118){mood="High-energy pulse";copy="There's movement in this playlist. We'll explore rhythmic, bass-forward tracks and a few unexpected turns.";}
    else if(brightness!==null && brightness<45 && energy!==null && energy<43){mood="Dark & atmospheric";copy="The sound leans warm, deep or shadowy. We'll search around atmosphere and melody, not just one artist or genre.";}
    else if(energy!==null && energy>25){mood="A mixed-frequency mind";copy="Your playlist has contrast. We'll balance close matches with discoveries from neighbouring sounds.";}
    $("#profileMood").textContent=mood;$("#profileText").textContent=copy;
    $("#energyValue").textContent=energy===null?"Unknown":energy<22?"Gentle":energy<48?"Balanced":"High";
    $("#energyMeter").style.width=`${energy??0}%`;
    $("#tempoValue").textContent=bpm===null?"Not clear":`${Math.round(bpm)} BPM avg.`;
    $("#insightsSection").hidden=false;
  }

  const genreTerms = [
    {key:"dark pop",terms:["dark pop","alternative r&b","dream pop"]},
    {key:"soft indie",terms:["indie folk","dream pop","soft indie"]},
    {key:"electronic",terms:["electronic","melodic techno","electronica"]},
    {key:"phonk",terms:["phonk","drift phonk","Brazilian funk"]},
    {key:"japanese",terms:["Japanese alternative","Japanese city pop","Japanese electronic"]},
    {key:"k-pop",terms:["K-pop","Korean R&B","Korean alternative"]},
    {key:"alternative",terms:["alternative rock","indie rock","alternative pop"]}
  ];
  function makeSearchTerms() {
    const terms=[];
    const artists=state.tracks.map(t=>t.artist).filter(Boolean);
    artists.slice(0,3).forEach(a=>terms.push({term:a,kind:"match",label:"From your artists"}));
    const energy=average("energy"), bpm=average("bpm"), bright=average("brightness");
    let moodTerms;
    if(energy!==null&&energy<24) moodTerms=["dream pop","indie folk","ambient pop","soft alternative"];
    else if(energy!==null&&energy>48&&bpm!==null&&bpm>115) moodTerms=["Brazilian funk","phonk","electronic dance","bass music"];
    else if(bright!==null&&bright<48) moodTerms=["dark pop","alternative R&B","trip hop","shoegaze"];
    else moodTerms=["alternative pop","indie electronic","synth pop","indie rock"];
    moodTerms.forEach(t=>terms.push({term:t,kind:"match",label:"Sound neighbour"}));
    // Add varied paths even when the playlist has no parseable artist names.
    ["left-field indie","Japanese electronic","neo soul","underground electronic","dream pop"].forEach(t=>terms.push({term:t,kind:"leftfield",label:"A different direction"}));
    return terms;
  }
  async function searchITunes(term) {
    const url=`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&entity=song&limit=12&country=US`;
    const response=await fetch(url);
    if(!response.ok) throw new Error("Music catalogue is not responding.");
    const data=await response.json();
    return (data.results||[]).filter(x=>x.trackName&&x.artistName&&x.artworkUrl100).map(x=>({
      id:String(x.trackId),title:x.trackName,artist:x.artistName,album:x.collectionName||"",art:x.artworkUrl100.replace("100x100bb","300x300bb"),
      preview:x.previewUrl||"",url:x.trackViewUrl||"",genre:x.primaryGenreName||"Music",kind:"match",label:"Sound neighbour"
    }));
  }
  function recommendationReason(track,kind,seed) {
    const artistMatch=seed.some(t=>t.artist&&t.artist.toLowerCase()===track.artist.toLowerCase());
    if(artistMatch) return `A familiar artist from your playlist — a useful way to explore beyond the tracks you already know.`;
    const reasons=[
      `This came from the ${track.genre.toLowerCase()} side of the search. Give the melody a moment before deciding.`,
      `A different route from your playlist, but still worth a listen if you like exploring new textures.`,
      `Not a copy of what you uploaded. Think of it as a small detour into a neighbouring sound.`,
      `The catalogue places this near ${track.genre.toLowerCase()}. See whether its mood clicks with yours.`
    ];
    return reasons[Math.floor(Math.random()*reasons.length)];
  }
  async function discover() {
    if(state.busy)return;
    if(!state.tracks.length){toast("Add a few tracks first, then we'll shape your discovery feed.");return;}
    state.busy=true;$("#analyzeBtn").disabled=true;$("#analyzeBtn").textContent="Finding your sound…";
    profile();$("#railIntro").textContent="Searching a music catalogue around your artists and the sound profile of your playlist.";
    try{
      const searches=makeSearchTerms();
      const uniqueTerms=[...new Map(searches.map(x=>[x.term.toLowerCase(),x])).values()];
      const results=await Promise.allSettled(uniqueTerms.slice(0,9).map(async q=>({q,tracks:await searchITunes(q.term)})));
      const used=new Set(), picks=[];
      for(const result of results){
        if(result.status!=="fulfilled")continue;
        const {q,tracks}=result.value;
        for(const t of tracks){
          const key=t.id;
          if(used.has(key))continue;
          used.add(key);t.kind=q.kind;t.label=q.label;
          // Skip exact uploaded title matches to make room for discovery.
          if(state.tracks.some(s=>s.name.toLowerCase()===t.title.toLowerCase()))continue;
          t.reason=recommendationReason(t,q.kind,state.tracks);picks.push(t);
        }
      }
      // Mix close and left-field results, not just one repeated query type.
      const close=picks.filter(x=>x.kind==="match"), left=picks.filter(x=>x.kind==="leftfield");
      state.recommendations=[];
      while(state.recommendations.length<18&&(close.length||left.length)){
        if(close.length)state.recommendations.push(close.shift());
        if(left.length)state.recommendations.push(left.shift());
      }
      if(!state.recommendations.length) throw new Error("No tracks came back from the catalogue. Try again in a moment.");
      $("#railIntro").textContent="A mix of close matches and unexpected turns. The catalogue results are starting points — preview before saving.";
      $("#pageLabel").textContent="Your discoveries";
      renderRecommendations();
      toast(`Found ${state.recommendations.length} tracks to explore.`);
    }catch(err){toast(err.message||"Couldn't reach the music catalogue. Check your connection and try again.");$("#railIntro").textContent="Discovery needs an internet connection to search the music catalogue.";}
    finally{state.busy=false;$("#analyzeBtn").disabled=false;$("#analyzeBtn").innerHTML='Analyze my taste <span>→</span>';}
  }
  function renderRecommendations(){
    let list=state.recommendations;
    if(state.filter==="match")list=list.filter(t=>t.kind==="match");
    if(state.filter==="leftfield")list=list.filter(t=>t.kind==="leftfield");
    if(!list.length){$("#recommendationList").innerHTML='<div class="rail-empty"><div class="empty-orb">∿</div><b>No discoveries in this lane yet.</b><p>Try another filter or refresh your search.</p></div>';return;}
    $("#recommendationList").innerHTML=list.map((t,i)=>`<article class="rec-card">
      <img class="rec-cover" src="${safeText(t.art)}" alt="Artwork for ${safeText(t.title)}" loading="lazy" onerror="this.src='https://placehold.co/300x300/1b2943/c5d7f4?text=MF'">
      <div class="rec-topline"><span class="rec-tag">${safeText(t.kind==="leftfield"?"LEFT-FIELD FIND":"CLOSE TO YOUR SOUND")}</span><span class="rec-score">${safeText(t.genre)}</span></div>
      <div class="rec-title">${safeText(t.title)}</div><div class="rec-artist">${safeText(t.artist)}</div>
      <p class="rec-reason">${safeText(t.reason||"A new track to explore.")}</p>
      <div class="rec-actions">${t.preview?`<button class="play-preview" data-preview="${safeText(t.id)}">▶ Preview</button>`:""}<a class="open-track" href="${safeText(t.url||"#")}" target="_blank" rel="noopener">Open track ↗</a></div>
      <div class="rec-source">CATALOGUE: APPLE ITUNES · PREVIEW MAY NOT BE AVAILABLE</div>
    </article>`).join("");
  }
  $("#analyzeBtn").addEventListener("click",discover);
  $("#refreshRecs").addEventListener("click",()=>{if(state.tracks.length)discover();else toast("Add tracks first to personalise discoveries.");});
  $$(".filter-tab").forEach(btn=>btn.addEventListener("click",()=>{$$(".filter-tab").forEach(b=>b.classList.toggle("active",b===btn));state.filter=btn.dataset.filter;renderRecommendations();}));
  $("#recommendationList").addEventListener("click",e=>{
    const btn=e.target.closest("[data-preview]");if(!btn)return;
    const track=state.recommendations.find(t=>t.id===btn.dataset.preview);
    if(!track?.preview){toast("A preview isn't available for this track.");return;}
    if(preview.src===track.preview&&!preview.paused){preview.pause();btn.textContent="▶ Preview";return;}
    preview.src=track.preview;preview.play().then(()=>{ $$(".play-preview").forEach(b=>b.textContent="▶ Preview");btn.textContent="Ⅱ Pause"; }).catch(()=>toast("Preview could not be played here."));
    preview.onended=()=>{btn.textContent="▶ Preview";};
  });
  $$(".nav-item").forEach(btn=>btn.addEventListener("click",()=>{
    $$(".nav-item").forEach(b=>b.classList.toggle("active",b===btn));
    const view=btn.dataset.view;$("#pageLabel").textContent=btn.textContent.trim();
    if(view==="analyzer")$("#uploadPanel").scrollIntoView({behavior:"smooth",block:"center"});
    else if(view==="library"){$("#trackList").scrollIntoView({behavior:"smooth",block:"center"});}
    else window.scrollTo({top:0,behavior:"smooth"});
  }));
  renderTracks();
})();