/**
 * SD Gallery Extension — Frontend
 * Versión: 1.2.0
 */
(function () {
  "use strict";

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let history = [];
  
  let _offset = 0;
  const LOAD_LIMIT = 50;
  let _hasMore = true;
  let _isLoading = false;
  let _observer = null;

  const DB_NAME = "sdgallery_db", DB_VER = 1;
  let _db = null;

  function openDB() {
    return new Promise((res, rej) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = e => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("store")) db.createObjectStore("store");
      };
      req.onsuccess = e => { _db = e.target.result; res(_db); };
      req.onerror   = e => rej(e.target.error);
    });
  }
  async function dbGet(key) {
    const db = _db || await openDB();
    return new Promise((res, rej) => {
      const req = db.transaction("store", "readonly").objectStore("store").get(key);
      req.onsuccess = e => res(e.target.result);
      req.onerror   = e => rej(e.target.error);
    });
  }
  async function dbSet(key, value) {
    const db = _db || await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction("store", "readwrite");
      tx.objectStore("store").put(value, key);
      tx.oncomplete = () => res();
      tx.onerror    = e => rej(e.target.error);
    });
  }
  async function loadFromDB() {
    try {
      const saved = await dbGet("gallery_history");
      if (Array.isArray(saved) && saved.length) { history = saved; render(); }
    } catch (_) {}
  }
  async function saveToDB() {
    try { await dbSet("gallery_history", history.slice(0, 300)); } catch (_) {}
  }

  function parseSDInfo(info) {
    const p = { prompt:"", neg:"", sampler:"Euler a", steps:20, cfg:7,
                seed:"-1", w:512, h:512, model:"", ts:"",
                scheduleType:"", denoisingStrength:0, clipSkip:0 };
    if (!info) return p;
    try {
      const lines = info.split("\n");
      p.prompt = lines[0]?.trim() ?? "";
      const negLine = lines.find(l => l.startsWith("Negative prompt: "));
      if (negLine) p.neg = negLine.replace("Negative prompt: ", "").trim();
      const last = lines[lines.length - 1] ?? "";
      if (last.includes("Steps: ")) {
        const m = k => { const r = last.match(new RegExp(k + ": ([^,]+)")); return r ? r[1].trim() : null; };
        p.steps          = parseInt(m("Steps"))            || 20;
        p.sampler        = m("Sampler")                    || "Euler a";
        p.scheduleType   = m("Schedule type")              || "";
        p.cfg            = parseFloat(m("CFG scale"))      || 7;
        p.seed           = m("Seed")                       || "-1";
        const sz = m("Size"); if (sz) { const [w,h]=sz.split("x"); p.w=+w; p.h=+h; }
        const mdl = m("Model"); if (mdl) p.model = mdl;
        const ds = m("Denoising strength"); if (ds) p.denoisingStrength = parseFloat(ds);
        const cs = m("Clip skip"); if (cs) p.clipSkip = parseInt(cs);
      }
    } catch (e) { console.error("[SDGallery] parseSDInfo:", e); }
    return p;
  }

  let _tt = null;
  function notify(msg, long=false) {
    const el = $("sdgal-toast"); if (!el) return;
    el.textContent = msg; el.classList.add("visible");
    clearTimeout(_tt); _tt = setTimeout(() => el.classList.remove("visible"), long?4500:2500);
  }

  function render() {
    const body = $("sdgal-body"); if (!body) return;
    body.innerHTML = rGallery();
    
    if (_observer) _observer.disconnect();
    const sentinel = $("sdgal-sentinel");
    if (sentinel && _hasMore) {
        _observer = new IntersectionObserver((entries) => {
            if (entries[0].intersectionRatio > 0) SDGallery.loadMore();
        }, { root: body, rootMargin: "100px" });
        _observer.observe(sentinel);
    }
  }
  
  function getFilename(src) {
    const parts = src.split(/[/\\]/);
    return parts[parts.length - 1].split("?")[0];
  }

  function rGallery() {
    const entries = [];
    history.forEach((job, historyIdx) => {
      if (job.status==="done" && job.images?.length)
        job.images.forEach((src,i) => entries.push({src, jobId:job.id, imgIdx:i, params:job.params}));
    });
    
    if (!entries.length) return `<div style="display:flex;justify-content:flex-end;margin-bottom:10px">
        <button class="sdgal-ebtn" onclick="SDGallery.refresh()">🔄 Refrescar</button>
      </div>
      <div class="sdgal-empty">
        <div class="sdgal-empty-icon">🖼️</div>
        <div style="color:#9ca3af;font-size:14px;font-weight:600;margin-bottom:5px">Galería vacía</div>
        <button class="sdgal-ebtn" onclick="SDGallery.refresh()" style="margin-top:14px;font-size:12px;padding:7px 18px;color:#06b6d4;border-color:#06b6d444">🔄 Refrescar</button>
      </div>`;
      
    const total = entries.length;
    const cards = entries.map(({src, jobId, imgIdx, params}) => {
      const mdl = params?.model ? params.model.replace(/\.[^/.]+$/,"").slice(0,18) : getFilename(src).slice(0, 18);
      const seed = params?.seed ? "🌱 " + String(params.seed).slice(0,10) : "";
      
      return `<div class="sdgal-item" onclick="SDGallery.openLightbox('${jobId}',${imgIdx})">
  <img src="${src}" loading="lazy" class="sdgal-img">
  <div class="sdgal-ovr">
    <div class="sdgal-meta">${esc(mdl)}</div>
    <div class="sdgal-seed">${seed}</div>
  </div>
</div>`;
    }).join("");
    
    let html = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-shrink:0">
  <span style="font-size:12px;color:#6b7280">${total} imágene(s) visualizada(s)</span>
  <div style="display:flex;gap:6px">
    <button class="sdgal-ebtn" onclick="SDGallery.refresh()">🔄 Refrescar</button>
    <button class="sdgal-ebtn" onclick="SDGallery.clearGallery()" style="color:#f87171;border-color:#ef444433">🗑️ Limpiar DB</button>
  </div>
</div>
<div class="sdgal-grid">${cards}</div>`;
    
    if (_hasMore) {
        html += `<div id="sdgal-sentinel" style="padding: 20px; text-align: center; color: #9ca3af; font-size: 12px;">Cargando más...</div>`;
    } else {
        html += `<div style="padding: 20px; text-align: center; color: #4b5563; font-size: 12px; margin-top: 10px;">No hay más imágenes</div>`;
    }
    return html;
  }

  let _lbImages=[], _lbIdx=0, _lbJobId=null;

  async function lbRender() {
    const imgEl = $("sdgal-lb-img"); if (!imgEl) return;
    const entry = _lbImages[_lbIdx]; if (!entry) return;
    imgEl.src = entry.src||"";
    _lbJobId  = entry.jobId||null;

    const prm  = $("sdgal-lb-params");
    const acts = $("sdgal-lb-actions");
    const remixRow = $("sdgal-lb-remix");
    const spinner = `<div style="display:flex;justify-content:center;padding:20px;color:#06b6d4;font-size:12px">↻ Extrayendo metadatos...</div>`;

    if (prm) {
      const job = _lbJobId ? history.find(j=>j.id===_lbJobId) : null;
      
      if (job && !job.params && job.raw_path) {
          prm.innerHTML = spinner;
          acts.style.display = "none";
          remixRow.style.display = "none";
          try {
              const u = "/gallery/v1/metadata?path=" + encodeURIComponent(job.raw_path);
              const res = await fetch(u);
              if (res.ok) {
                  const data = await res.json();
                  job.params = parseSDInfo(data.info);
                  saveToDB();
              }
          } catch(e) {
              console.error("[SDGallery] Meta err:", e);
              job.params = parseSDInfo("");
          }
      }

      if (job?.params) {
        const p   = job.params;
        const mdl = (p.model||"—").replace(/\.[^/.]+$/,"").slice(0,28);
        const safeP = encodeURIComponent(p.prompt||"");
        const safeN = encodeURIComponent(p.neg||"");
        const showSeed = p.seed && p.seed!=="-1" && p.seed!=="\u22121";
        
        let html = "";
        if (p.prompt) {
          html += `<div class="sdgal-prm-box">
            <div class="sdgal-prm-h">
              <span class="sdgal-prm-t">✏️ PROMPT</span>
              <button class="sdgal-cpy" onclick="navigator.clipboard.writeText(decodeURIComponent('${safeP}')).then(()=>SDGallery.msg('📋 Prompt copiado'))">Copiar</button>
            </div>
            <div class="sdgal-prm-c">${esc(p.prompt)}</div>
          </div>`;
        }
        if (p.neg) {
          html += `<div class="sdgal-prm-box">
            <div class="sdgal-prm-h">
              <span class="sdgal-prm-tc">🚫 NEGATIVE</span>
              <button class="sdgal-cpy" onclick="navigator.clipboard.writeText(decodeURIComponent('${safeN}')).then(()=>SDGallery.msg('📋 Negativo copiado'))">Copiar</button>
            </div>
            <div class="sdgal-prm-c">${esc(p.neg)}</div>
          </div>`;
        }
        html += `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:8px">
          <span class="sdgal-chip">${esc(mdl)}</span>
          <span class="sdgal-chip">${p.steps}s · CFG ${p.cfg}</span>
          <span class="sdgal-chip">${p.w}×${p.h}</span>
          ${p.sampler?`<span class="sdgal-chip">${esc(p.sampler)}</span>`:""}
          ${showSeed?`<span class="sdgal-chip sdgal-chip-hl">🌱 ${p.seed}</span>`:""}
        </div>`;
        
        if (!p.prompt && !p.neg && !p.model) {
            html += `<div style="text-align:center;color:#6b7280;font-size:12px;padding:20px">No se encontraron metadatos en esta imagen.</div>`;
        }
        
        prm.innerHTML = html;
        if (acts) acts.style.display = "flex";
        if (remixRow) remixRow.style.display = "flex";
      } else {
        prm.innerHTML = `<div style="text-align:center;color:#6b7280;font-size:12px;padding:20px">No se encontraron metadatos en esta imagen.</div>`;
        if (acts) acts.style.display = "flex";
        if (remixRow) remixRow.style.display = "flex";
      }
    }
    const prev=$("sdgal-lb-prev"), next=$("sdgal-lb-next");
    if (prev) prev.disabled = _lbIdx===0;
    if (next) next.disabled = _lbIdx===_lbImages.length-1;
  }

  function setGradioValue(el, value) {
    if (!el) return;
    const proto = el.tagName==="TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event("input",  {bubbles:true}));
    el.dispatchEvent(new Event("change", {bubbles:true}));
  }
  function setSlider(container, value) {
    if (!container) return;
    const range  = container.querySelector("input[type=range]");
    const number = container.querySelector("input[type=number]");
    if (range)  setGradioValue(range,  value);
    if (number) setGradioValue(number, value);
  }
  function setDropdown(container, value) {
    if (!container) return;
    const sel = container.querySelector("select");
    if (sel) { sel.value=value; sel.dispatchEvent(new Event("change",{bubbles:true})); return; }
    const input = container.querySelector("input");
    if (input) {
      setGradioValue(input, value);
      input.dispatchEvent(new MouseEvent("click",{bubbles:true}));
      setTimeout(()=>{
        container.querySelectorAll("ul[role=listbox] li, .options .item, [data-testid='dropdown-option']").forEach(opt=>{
          if (opt.textContent.trim()===value) opt.click();
        });
      }, 120);
    }
  }
  function findByLabel(root, labelText) {
    if (!root) return null;
    for (const span of root.querySelectorAll("label span, .label-wrap span")) {
      if (span.textContent.trim()===labelText) {
        let el=span;
        for (let i=0;i<6;i++) {
          el=el.parentElement; if (!el) break;
          if (el.classList.contains("gr-block")||el.classList.contains("block")||el.dataset.testid) return el;
        }
        return span.closest(".form")||span.parentElement?.parentElement;
      }
    }
    return null;
  }
  function activateTab(tabName) {
    const tabs = document.querySelectorAll("#tabs > .tab-nav button, .tab-nav button");
    for (const btn of tabs) {
      if (btn.textContent.trim().toLowerCase()===tabName.toLowerCase()) {
        btn.click();
        const idx = Array.from(btn.parentElement.children).indexOf(btn);
        const panels = document.querySelectorAll("#tabs > .tabitem, .tabitem");
        return panels[idx]||null;
      }
    }
    return null;
  }
  
  async function sendToTab(target) {
    const entry = _lbImages[_lbIdx];
    if (!entry) { notify("⚠️ No hay imagen seleccionada"); return; }
    const job = _lbJobId ? history.find(j=>j.id===_lbJobId) : null;
    if (!job?.params && entry.src) {
       notify("⏳ Parametros cargando, espere..."); 
       return;
    }

    notify(`⏳ Enviando a ${target}…`);
    const p = job.params || {};
    const panel = activateTab(target==="txt2img"?"txt2img":"img2img");
    await new Promise(r=>setTimeout(r, 280));
    const root = panel||document.body;
    const tid  = target==="txt2img"?"txt2img":"img2img";

    const promptTA = root.querySelector(`[data-testid="${tid}_prompt"] textarea, #${tid}_prompt textarea`)||
                     root.querySelector(`textarea[placeholder*="prompt" i]:not([placeholder*="negative" i])`);
    if (promptTA && p.prompt) setGradioValue(promptTA, p.prompt||"");

    const negTA = root.querySelector(`[data-testid="${tid}_neg_prompt"] textarea, #${tid}_neg_prompt textarea`)||
                  root.querySelector(`textarea[placeholder*="negative" i]`);
    if (negTA && p.neg) setGradioValue(negTA, p.neg||"");

    if (p.steps) {
        const stepsB = root.querySelector(`#${tid}_steps`)||findByLabel(root,"Sampling steps");
        if (stepsB) setSlider(stepsB, p.steps);
    }
    if (p.cfg) {
        const cfgB = root.querySelector(`#${tid}_cfg_scale`)||findByLabel(root,"CFG Scale");
        if (cfgB) setSlider(cfgB, p.cfg);
    }
    if (p.seed) {
        const seedI = root.querySelector(`#${tid}_seed input[type=number]`)||
                      root.querySelector(`#seed input[type=number]`);
        if (seedI) setGradioValue(seedI, p.seed);
    }
    if (p.w) {
        const wB = root.querySelector(`#${tid}_width`)||findByLabel(root,"Width");
        if (wB) setSlider(wB, p.w);
    }
    if (p.h) {
        const hB = root.querySelector(`#${tid}_height`)||findByLabel(root,"Height");
        if (hB) setSlider(hB, p.h);
    }
    if (p.sampler) {
        const sampB = root.querySelector(`#${tid}_sampling`)||
                      root.querySelector(`#sampler_selection_${tid}`)||
                      findByLabel(root,"Sampling method");
        if (sampB) setDropdown(sampB, p.sampler);
    }

    if (target==="img2img" && entry.src) {
        const acts = $("sdgal-lb-actions");
        const oldHtml = acts.innerHTML;
        const btnNode = acts.querySelector(".sdgal-remix-i2i");
        if (btnNode) btnNode.textContent = "⏳ Cargando...";
        await loadImageIntoImg2img(root, entry.src);
        acts.innerHTML = oldHtml;
    }

    notify(`✅ Parámetros enviados a ${target}`, true);
    setTimeout(()=>SDGallery.closeLightbox(), 700);
  }

  async function loadImageIntoImg2img(root, src) {
    try {
      const blob = await fetch(src).then(r=>r.blob());
      const file = new File([blob], "sdgallery_remix.png", {type: blob.type});
      const fileInput = root.querySelector(
        "#img2img_image input[type=file], .img2img-image input[type=file], [data-testid='image'] input[type=file]"
      );
      if (fileInput) {
        const dt = new DataTransfer(); dt.items.add(file);
        fileInput.files = dt.files;
        fileInput.dispatchEvent(new Event("change",{bubbles:true}));
      } else {
        const canvas = root.querySelector(
          "#img2img_image .svelte-image-upload, #img2img_image .upload-container, #img2img_image .wrap"
        );
        if (canvas) {
          const dt2 = new DataTransfer(); dt2.items.add(file);
          canvas.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:dt2}));
        }
      }
    } catch(e) {
      console.warn("[SDGallery] img2img imagen:", e);
      notify("⚠️ Parámetros enviados — carga la imagen manualmente", true);
    }
  }

  function repositionFAB() {
    const fab = $("sdgal-fab"); if (!fab) return;
    
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const rFab = fab.getBoundingClientRect();
    const fabWidth = rFab.width || 120;
    
    // Definimos un canal de colisión en la derecha (donde vive el botón)
    const safeZone = viewportW - fabWidth - 40;

    const others = Array.from(document.querySelectorAll("body > *, #gradio-app *")).filter(el => {
      if (el === fab || el.closest("#sdgal-root") || el.tagName === "SCRIPT" || el.tagName === "STYLE") return false;
      
      const s = window.getComputedStyle(el);
      const isFloating = s.position === "fixed" || s.position === "sticky";
      if (!isFloating) return false;
      
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return false;
      if (r.top > viewportH || r.bottom < 0) return false; // Fuera de pantalla

      // Comprobar si está en nuestro canal horizontal (derecha)
      const inX = r.right > safeZone;
      // Comprobar si está en la parte inferior (más del 30% de la pantalla)
      const inY = r.bottom > viewportH * 0.3;
      
      return inX && inY;
    });
    
    if (!others.length) {
      fab.style.bottom = "20px";
      return;
    }
    
    // Buscamos el punto más alto de todos los elementos detectados
    const highestOffset = others.reduce((max, el) => {
      const r = el.getBoundingClientRect();
      const distFromBottom = viewportH - r.top;
      // Limitamos a 60% de la pantalla para evitar que desaparezca arriba del todo
      return Math.max(max, Math.min(distFromBottom, viewportH * 0.6));
    }, 0);
    
    fab.style.bottom = (highestOffset + 14) + "px";
  }

  const CSS = `
#sdgal-fab {
  position: fixed !important; bottom: 20px; right: 20px !important;
  z-index: 2147483600 !important; background: linear-gradient(135deg, #7c3aed, #06b6d4);
  color: #fff; border: none; border-radius: 50px; padding: 10px 18px; font-size: 14px; font-weight: 700;
  cursor: pointer; box-shadow: 0 3px 18px rgba(124,58,237,.6); touch-action: manipulation; font-family: system-ui, sans-serif !important;
  display: flex !important; align-items: center; gap: 6px; transition: transform .15s, box-shadow .15s, bottom .35s ease, opacity .2s;
}
#sdgal-fab.sdgal-h { display: none !important; }
#sdgal-fab:hover { transform: translateY(-2px); box-shadow: 0 6px 22px rgba(124,58,237,.7); }
#sdgal-fab:active { transform: scale(.96); }
@media screen and (max-width: 600px) {
  #sdgal-fab { padding: 10px; border-radius: 50%; width: 48px; height: 48px; justify-content: center; overflow: hidden; }
  #sdgal-fab span { display: none; }
}

#sdgal-panel {
  position: fixed !important; top: 0 !important; right: 0 !important; width: 360px; max-width: 100vw; height: 100vh;
  z-index: 2147483500 !important; background: #0e0e16; display: none; flex-direction: column;
  font-family: system-ui, sans-serif !important; font-size: 14px; color: #e5e7eb; box-shadow: -4px 0 30px rgba(0,0,0,.6); border-left: 1px solid #1e1e34;
}
#sdgal-panel.open { display: flex !important; }

.sdgal-header { display: flex; align-items: center; justify-content: space-between; padding: 13px 14px; flex-shrink: 0; background: #0e0e16; border-bottom: 1px solid #1e1e34; }
.sdgal-title { font-size: 15px; font-weight: 700; color: #fff; }
.sdgal-close { background: #1e1e2e; border: none; color: #9ca3af; width: 30px; height: 30px; border-radius: 50%; font-size: 16px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
#sdgal-body { flex: 1; overflow-y: auto; padding: 12px; background: #0e0e16; scrollbar-width: thin; scrollbar-color: #2d2d45 transparent; }
#sdgal-body::-webkit-scrollbar { width: 4px; }
#sdgal-body::-webkit-scrollbar-thumb { background: #2d2d45; border-radius: 4px; }
.sdgal-grid { display: grid; grid-template-columns: repeat(2,1fr); gap: 7px; }
.sdgal-item { position: relative; border-radius: 10px; overflow: hidden; cursor: pointer; aspect-ratio: 1/1; background: #13132a; border: 1px solid #1e1e34; transition: transform .15s, border-color .15s; }
.sdgal-item:active { transform: scale(.97); }
.sdgal-item:hover  { border-color: #7c3aed66; }
.sdgal-img { width: 100%; height: 100%; object-fit: cover; display: block; }
.sdgal-ovr { position: absolute; bottom: 0; left: 0; right: 0; padding: 18px 8px 7px; background: linear-gradient(to top, rgba(0,0,0,.75) 0%, transparent 100%); opacity: 0; transition: opacity .2s; pointer-events:none; }
.sdgal-item:hover .sdgal-ovr { opacity: 1; }
.sdgal-meta { font-size: 10px; color: #e5e7eb; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sdgal-seed { font-size: 9px; color: #9ca3af; margin-top: 1px; }
.sdgal-ebtn { background: #1a1a2e; border: 1px solid #1e1e34; border-radius: 7px; padding: 5px 10px; font-size: 11px; color: #9ca3af; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; touch-action: manipulation; }
.sdgal-ebtn:hover { border-color: #3d3d5e; color: #e5e7eb; }
.sdgal-empty { text-align: center; padding: 52px 20px; color: #4b5563; }
.sdgal-empty-icon { font-size: 46px; margin-bottom: 11px; }
.sdgal-chip { background: #1a1a2e; border: 1px solid #1e1e34; border-radius: 20px; padding: 2px 8px; font-size: 10px; color: #9ca3af; white-space: nowrap; }
.sdgal-chip-hl { color: #06b6d4; border-color: #06b6d455; }
#sdgal-toast { position: fixed; bottom: 75px; right: 20px; background: #1e1e2e; border: 1px solid #2d2d45; color: #e5e7eb; border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; z-index: 2147483700; opacity: 0; pointer-events: none; transition: opacity .25s; max-width: 280px; }
#sdgal-toast.visible { opacity: 1; }
#sdgal-lb { position: fixed; inset: 0; background: rgba(0,0,0,.85); z-index: 2147483800; display: none; align-items: center; justify-content: center; padding: 12px; }
#sdgal-lb.open { display: flex !important; }
.sdgal-lb-panel { background: #13132a; border: 1px solid #1e1e34; border-radius: 14px; width: 100%; max-width: 480px; max-height: 92vh; display: flex; flex-direction: column; overflow: hidden; }
.sdgal-lb-img-wrap { position: relative; background: #0a0a18; display: flex; align-items: center; justify-content: center; padding: 12px; flex-shrink: 0; }
.sdgal-lb-img-wrap img { max-width: 100%; max-height: 40vh; border-radius: 8px; object-fit: contain; cursor: zoom-in; }
.sdgal-lb-nav { position: absolute; top: 50%; left: 0; right: 0; transform: translateY(-50%); display: flex; justify-content: space-between; padding: 0 10px; pointer-events: none; }
.sdgal-lb-navbtn { background: rgba(30,30,46,.85); border: 1px solid #2d2d45; color: #e5e7eb; border-radius: 50%; width: 36px; height: 36px; font-size: 18px; cursor: pointer; display: flex; align-items: center; justify-content: center; pointer-events: auto; touch-action: manipulation; }
.sdgal-lb-navbtn:disabled { opacity: .3; cursor: default; }
.sdgal-lb-info { padding: 12px; overflow-y: auto; flex: 1; }

.sdgal-lb-actions { display: flex; gap: 7px; margin-bottom: 8px; }
.sdgal-lb-act-btn { flex: 1; border-radius: 9px; border: none; font-size: 12px; font-weight: 700; padding: 9px 6px; cursor: pointer; touch-action: manipulation; color: #fff; transition: opacity .15s; white-space: nowrap; }
.sdgal-lb-act-btn:active { opacity: .8; }
.sdgal-lb-act-dl  { background: linear-gradient(135deg,#7c3aed,#06b6d4); }
.sdgal-lb-act-cpy { background: #1e1e2e; border: 1px solid #3d3d5e !important; color: #9ca3af !important; }
.sdgal-lb-act-del { background: #1e1e2e; border: 1px solid #ef444455 !important; color: #ef4444 !important; flex: 0.5; }
.sdgal-lb-act-del:hover { background: #ef444422; border-color:#ef4444 !important; }

.sdgal-lb-remix { display: flex; gap: 7px; margin-bottom: 10px; }
.sdgal-remix-btn { flex: 1; border-radius: 9px; border: none; font-size: 12px; font-weight: 700; padding: 10px 6px; cursor: pointer; touch-action: manipulation; color: #fff; display: flex; align-items: center; justify-content: center; gap: 5px; transition: opacity .15s, transform .1s, box-shadow .15s; white-space: nowrap; }
.sdgal-remix-btn:active { opacity: .8; transform: scale(.97); }
.sdgal-remix-t2i { background: linear-gradient(135deg, #4f46e5, #7c3aed); box-shadow: 0 2px 10px rgba(124,58,237,.4); }
.sdgal-remix-i2i { background: linear-gradient(135deg, #0891b2, #06b6d4); box-shadow: 0 2px 10px rgba(6,182,212,.4); }

.sdgal-prm-box { background: #0a0a18; border: 1px solid #1e1e34; border-radius: 8px; padding: 10px; margin-bottom: 8px; }
.sdgal-prm-h { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.sdgal-prm-t  { font-size: 11px; font-weight: 700; color: #06b6d4; letter-spacing: .05em; }
.sdgal-prm-tc { font-size: 11px; font-weight: 700; color: #ef4444; letter-spacing: .05em; }
.sdgal-prm-c  { font-size: 12px; color: #d1d5db; line-height: 1.5; word-wrap: break-word; }
.sdgal-cpy { background: #1e1e2e; border: 1px solid #2d2d45; color: #9ca3af; border-radius: 6px; padding: 4px 8px; font-size: 11px; cursor: pointer; touch-action: manipulation; }
.sdgal-lb-close-row { display: flex; justify-content: flex-end; padding: 0 12px 12px; }
.sdgal-lb-close-btn { background: #1e1e2e; border: 1px solid #2d2d45; color: #e5e7eb; border-radius: 8px; padding: 9px 20px; font-size: 13px; font-weight: 600; cursor: pointer; touch-action: manipulation; }
`;

  const HTML = `
<button id="sdgal-fab" onclick="SDGallery.toggle()">🖼️ <span>Galería</span></button>
<div id="sdgal-toast"></div>

<div id="sdgal-panel">
  <div class="sdgal-header">
    <span class="sdgal-title">🖼️ SD Gallery</span>
    <button class="sdgal-close" onclick="SDGallery.close()">✕</button>
  </div>
  <div id="sdgal-body"></div>
</div>

<div id="sdgal-lb" onclick="if(event.target===this)SDGallery.closeLightbox()">
  <div class="sdgal-lb-panel">
    <div class="sdgal-lb-img-wrap">
      <img id="sdgal-lb-img" src="" alt="preview" onclick="SDGallery.fsOpen(this.src)">
      <div class="sdgal-lb-nav">
        <button id="sdgal-lb-prev" class="sdgal-lb-navbtn" onclick="SDGallery.lbNav(-1)">‹</button>
        <button id="sdgal-lb-next" class="sdgal-lb-navbtn" onclick="SDGallery.lbNav(1)">›</button>
      </div>
    </div>
    <div class="sdgal-lb-info">
      <div id="sdgal-lb-actions" class="sdgal-lb-actions" style="display:none">
        <button class="sdgal-lb-act-btn sdgal-lb-act-dl"  onclick="SDGallery.lbDownload()">💾 Guardar (S)</button>
        <button class="sdgal-lb-act-btn sdgal-lb-act-cpy" onclick="SDGallery.lbCopyParams()">📋 Copiar (C)</button>
        <button class="sdgal-lb-act-btn sdgal-lb-act-del" onclick="SDGallery.lbDeleteImage()" title="Eliminar del disco">🗑️</button>
      </div>
      <div id="sdgal-lb-remix" class="sdgal-lb-remix" style="display:none">
        <button class="sdgal-remix-btn sdgal-remix-t2i" onclick="SDGallery.remixTxt2img()" title="Enviar parámetros a txt2img">🎨 Remix txt</button>
        <button class="sdgal-remix-btn sdgal-remix-i2i" onclick="SDGallery.remixImg2img()" title="Enviar imagen a img2img">🔁 Remix img</button>
      </div>
      <div id="sdgal-lb-params"></div>
    </div>
    <div class="sdgal-lb-close-row">
      <button class="sdgal-lb-close-btn" onclick="SDGallery.closeLightbox()">✕ Cerrar</button>
    </div>
  </div>
</div>

<div id="sdgal-fs" style="display:none;position:fixed;inset:0;background:#000;z-index:2147483900;cursor:zoom-out;align-items:center;justify-content:center;" onclick="SDGallery.fsClose()">
  <img id="sdgal-fs-img" src="" style="max-width:100%;max-height:100%;object-fit:contain">
</div>`;

  function inject() {
    if ($("sdgal-root")) return;
    const style = document.createElement("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    
    const root = document.createElement("div");
    root.id = "sdgal-root";
    root.innerHTML = HTML;
    document.body.appendChild(root);
  }

  window.SDGallery = {
    toggle() {
      const p=$("sdgal-panel"); if(!p) return;
      if (p.classList.contains("open")) this.close(); else this.open();
    },
    open() {
      const p=$("sdgal-panel"); if(!p) return;
      p.classList.add("open");
      $("sdgal-fab")?.classList.add("sdgal-h");
      if (!history.length) this.refresh(); else render();
    },
    close() {
      $("sdgal-panel")?.classList.remove("open");
      const fab = $("sdgal-fab");
      if (fab) {
        fab.classList.remove("sdgal-h");
        setTimeout(repositionFAB, 50);
      }
    },
    msg(m)  { notify(m); },

    clearGallery() {
      if (!confirm("¿Limpiar la caché local de IndexedDB?")) return;
      history=[]; _offset = 0; saveToDB(); render(); notify("🗑️ DB Local limpiada");
    },

    async refresh() {
      notify("🔍 Escaneando servidor...");
      _offset = 0;
      _hasMore = true;
      history = []; 
      await this.loadMore();
    },
    
    async loadMore() {
      if (_isLoading || !_hasMore) return;
      _isLoading = true;

      let serverJobs=[];
      try {
        const url = "/gallery/v1/scan?limit=" + LOAD_LIMIT + "&offset=" + _offset;
        const res = await fetch(url);
        if (!res.ok) throw new Error("HTTP " + res.status);
        const data = await res.json();
        
        if (data.images && data.images.length > 0) {
          serverJobs=data.images.map(img=>{
            return {
                id:"srv-"+img.mtime, 
                params: null, 
                images:[img.src], 
                status:"done", 
                _fromServer:true,
                raw_path: img.raw_path
            };
          });
          _offset += LOAD_LIMIT;
        } else {
             _hasMore = false;
        }
      } catch(e) {
        console.error("[SDGallery]",e);
        notify("⚠️ Fallo en red — mostrando caché", true);
        _hasMore = false;
      }
      
      let dbHistory=[]; try { dbHistory=(await dbGet("gallery_history"))||[]; } catch(_){}
      this._mergeAndRender(serverJobs, dbHistory);
      _isLoading = false;
    },

    _mergeAndRender(serverJobs, dbHistory=[]) {
      const memIds=new Set(history.map(j=>j.id));
      let toAppend = serverJobs.map(sj => {
          const cached = dbHistory.find(j => j.id === sj.id);
          if (cached && cached.params) sj.params = cached.params; 
          return sj;
      });
      
      toAppend.forEach(j => { if (!memIds.has(j.id)) history.push(j); });
      history.sort((a,b) => b.id.localeCompare(a.id)); 
      saveToDB();
      render();
    },

    openLightbox(jobId, imgIdx) {
      const entries=[];
      history.forEach(j=>{
        if (j.status==="done"&&j.images)
          j.images.forEach((src,i)=>entries.push({src,jobId:j.id,imgIdx:i}));
      });
      const idx=entries.findIndex(e=>e.jobId===jobId&&e.imgIdx===imgIdx);
      if (idx<0) return;
      _lbImages=entries; _lbIdx=idx;
      lbRender();
      $("sdgal-lb").classList.add("open");
    },
    lbNav(dir) { _lbIdx=clamp(_lbIdx+dir,0,_lbImages.length-1); lbRender(); },
    closeLightbox() { $("sdgal-lb")?.classList.remove("open"); },

    lbDownload() {
      const entry=_lbImages[_lbIdx]; if (!entry?.src) return;
      const a=document.createElement("a"); a.href=entry.src;
      a.download = "sdgallery_" + Date.now() + ".png"; a.click();
    },
    
    lbCopyParams() {
      if (!_lbJobId) return;
      const job=history.find(j=>j.id===_lbJobId); if (!job?.params) return;
      const p=job.params;
      let txt = p.prompt || "";
      if (p.neg) txt += "\\nNegative prompt: " + p.neg;
      txt += "\\nSteps: " + p.steps + ", Sampler: " + p.sampler + ", CFG scale: " + p.cfg + ", Seed: " + p.seed + ", Size: " + p.w + "x" + p.h;
      if (p.model) txt += ", Model: " + p.model;
      
      navigator.clipboard.writeText(txt).then(()=>notify("📋 Parámetros copiados"));
    },
    
    async lbDeleteImage() {
      if (!_lbJobId) return;
      const jobIdx = history.findIndex(j => j.id === _lbJobId);
      if (jobIdx < 0) return;
      const job = history[jobIdx];

      if (!confirm("¿Eliminar PERMANENTEMENTE esta imagen del disco duro?")) return;
      
      try {
          const u = "/gallery/v1/image?path=" + encodeURIComponent(job.raw_path);
          const res = await fetch(u, {method: "DELETE"});
          if (!res.ok) throw new Error("HTTP " + res.status);
          
          history.splice(jobIdx, 1);
          saveToDB();
          notify("🗑️ Imagen eliminada", true);
          
          if (_lbImages.length > 1) {
              this.closeLightbox();
              render(); 
          } else {
              this.closeLightbox();
              render();
          }
      } catch(e) {
          console.error("[SDGallery] ERROR al borrar", e);
          notify("⚠️ Error borrando la imagen (Permisos?)", true);
      }
    },

    remixTxt2img() { sendToTab("txt2img"); },
    remixImg2img() { sendToTab("img2img"); },

    fsOpen(src) {
      const fs=$("sdgal-fs"),img=$("sdgal-fs-img");
      if (fs&&img){img.src=src;fs.style.display="flex";}
    },
    fsClose() { const fs=$("sdgal-fs"); if(fs)fs.style.display="none"; },
  };

  function init() {
    inject();
    loadFromDB();

    setTimeout(repositionFAB, 1200);
    setTimeout(repositionFAB, 3000);
    const mo=new MutationObserver(()=>{ clearTimeout(mo._t); mo._t=setTimeout(repositionFAB,700); });
    mo.observe(document.body,{childList:true, subtree:false});

    document.addEventListener("keydown", e=>{
      if (e.key==="Escape") {
        if ($("sdgal-lb")?.classList.contains("open"))      SDGallery.closeLightbox();
        else if ($("sdgal-fs")?.style.display==="flex")     SDGallery.fsClose();
        else if ($("sdgal-panel")?.classList.contains("open")) SDGallery.close();
      }
      
      if ($("sdgal-lb")?.classList.contains("open") && $("sdgal-fs")?.style.display!=="flex") {
        if (e.key==="ArrowLeft")  SDGallery.lbNav(-1);
        if (e.key==="ArrowRight") SDGallery.lbNav(1);
        if (e.key.toLowerCase()==="s") { e.preventDefault(); SDGallery.lbDownload(); }
        if (e.key.toLowerCase()==="c") { e.preventDefault(); SDGallery.lbCopyParams(); }
        if (e.key==="Delete") { e.preventDefault(); SDGallery.lbDeleteImage(); }
      }
    });
  }

  // Fallback to wait for body if it doesn't exist
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    // Some platforms load scripts async after load
    if (document.body) {
      init();
    } else {
      document.addEventListener("DOMContentLoaded", init);
    }
  }

})();
