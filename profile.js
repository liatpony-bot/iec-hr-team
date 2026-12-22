/* תמונת פרופיל מקצועית — עיבוד מקומי בדפדפן בלבד */
(function(){
const PP = {
  img:null, mask:null, maskW:0, maskH:0, segState:'idle', segError:null,
  bg:'navy', replaceBg:true, light:false, zoom:1, ox:0, oy:0,
  mode:'profile', circle:false, out:null, logo:null, token:0,
  box:null, conf:null, fg:null
};
window.PP = PP;
const el = id => document.getElementById(id);
let segmenterPromise = null;

function getSegmenter(){
  if(!segmenterPromise){
    segmenterPromise = (async()=>{
      // The MediaPipe runtime (JS + WASM) is loaded from the jsDelivr CDN; the segmentation model is served from this site.
      const CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21';
      const mp = await import(CDN + '/vision_bundle.mjs');
      const vision = await mp.FilesetResolver.forVisionTasks(CDN + '/wasm');
      const modelPath = './models/selfie_segmenter.tflite';
      const opts = (delegate)=>({baseOptions:{modelAssetPath:modelPath, delegate}, runningMode:'IMAGE', outputConfidenceMasks:true, outputCategoryMask:false});
      try{ return await mp.ImageSegmenter.createFromOptions(vision, opts('GPU')); }
      catch(e){ return await mp.ImageSegmenter.createFromOptions(vision, opts('CPU')); }
    })().catch(e=>{ segmenterPromise=null; throw e; });
  }
  return segmenterPromise;
}

function setStatus(msg, kind){
  const s = el('ppStatus');
  if(!s) return;
  s.textContent = msg || '';
  s.hidden = !msg;
  s.className = 'pp-status' + (kind ? ' '+kind : '');
}

function dims(bmp){
  const w = bmp.naturalWidth || bmp.width || 0;
  const h = bmp.naturalHeight || bmp.height || 0;
  return [w, h];
}
function validBmp(bmp){
  if(!bmp) return false;
  const [w,h] = dims(bmp);
  return w > 0 && h > 0;
}

async function sniffHeic(file){
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if(/^image\/(heic|heif)/.test(type) || /\.(heic|heif)$/.test(name)) return true;
  try{
    const buf = new Uint8Array(await file.slice(0, 32).arrayBuffer());
    let str = '';
    for(let i=0;i<buf.length;i++) str += String.fromCharCode(buf[i]);
    if(str.slice(4, 8) === 'ftyp'){
      const brands = str.slice(8).toLowerCase();
      if(/heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(brands)) return true;
    }
  }catch(e){}
  return false;
}

async function bitmapFromBlob(blob){
  try{
    const b = await createImageBitmap(blob, {imageOrientation:'from-image'});
    if(validBmp(b)) return b;
  }catch(e){}
  try{
    const b = await createImageBitmap(blob);
    if(validBmp(b)) return b;
  }catch(e){}
  return null;
}

function imageFromUrl(url, revoke){
  return new Promise((res)=>{
    const im = new Image();
    im.onload = async ()=>{
      try{ if(im.decode) await im.decode(); }catch(e){}
      if(revoke) URL.revokeObjectURL(url);
      res(validBmp(im) ? im : null);
    };
    im.onerror = ()=>{ if(revoke) URL.revokeObjectURL(url); res(null); };
    im.src = url;
  });
}

function readAsDataURL(blob){
  return new Promise((res)=>{
    try{
      const fr = new FileReader();
      fr.onload = ()=>res(fr.result);
      fr.onerror = ()=>res(null);
      fr.readAsDataURL(blob);
    }catch(e){ res(null); }
  });
}

async function decodeNative(file){
  // make sure the bytes are readable (Android gallery content URIs / cloud-backed files)
  let blob = file;
  let buf = null;
  try{ buf = await file.arrayBuffer(); }catch(e){ buf = null; }
  if(buf && buf.byteLength){
    blob = new Blob([buf], {type: file.type || 'image/jpeg'});
  }
  const candidates = blob === file ? [file] : [file, blob];
  for(const c of candidates){
    const b = await bitmapFromBlob(c);
    if(b) return b;
  }
  for(const c of candidates){
    let url = null;
    try{ url = URL.createObjectURL(c); }catch(e){ url = null; }
    if(url){
      const im = await imageFromUrl(url, true);
      if(im) return im;
    }
  }
  for(const c of candidates){
    const d = await readAsDataURL(c);
    if(d){
      const im = await imageFromUrl(d, false);
      if(im) return im;
    }
  }
  // last resort: if the type was missing/odd, retry as jpeg data URL
  if(buf && buf.byteLength && !/^image\//.test(file.type || '')){
    const d = await readAsDataURL(new Blob([buf], {type:'image/jpeg'}));
    if(d){
      const im = await imageFromUrl(d, false);
      if(im) return im;
    }
  }
  return null;
}

let heicLibPromise = null;
function loadHeicLib(){
  if(window.heic2any) return Promise.resolve(window.heic2any);
  if(!heicLibPromise){
    heicLibPromise = new Promise((res, rej)=>{
      const sc = document.createElement('script');
      sc.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
      sc.async = true;
      sc.onload = ()=> window.heic2any ? res(window.heic2any) : rej(new Error('heic2any missing'));
      sc.onerror = ()=>{ heicLibPromise = null; rej(new Error('heic2any load failed')); };
      document.head.appendChild(sc);
    });
  }
  return heicLibPromise;
}

async function convertHeic(file){
  const lib = await loadHeicLib();
  let blob = file;
  try{
    const buf = await file.arrayBuffer();
    if(buf && buf.byteLength) blob = new Blob([buf], {type: /^image\/hei/.test(file.type || '') ? file.type : 'image/heic'});
  }catch(e){}
  const out = await lib({blob, toType:'image/jpeg', quality:0.92});
  const jpg = Array.isArray(out) ? out[0] : out;
  if(!jpg) throw new Error('heic convert empty');
  const b = await decodeNative(jpg);
  if(!b) throw new Error('heic jpeg decode failed');
  return b;
}

async function loadBitmap(file){
  const heic = await sniffHeic(file);
  if(!heic){
    const b = await decodeNative(file);
    if(b) return b;
  }
  // HEIC/HEIF, or every native decoder failed (some phones hand over HEIC without a type)
  setStatus('ממיר תמונה מהטלפון...', 'busy');
  try{
    return await convertHeic(file);
  }catch(e){
    console.warn('HEIC conversion failed', e);
  }
  if(heic){
    // maybe misdetected: give native decoders one more chance
    const b = await decodeNative(file);
    if(b) return b;
  }
  const err = new Error('decode');
  err.fileInfo = ((file.name || '').split('.').length > 1 ? '.' + (file.name || '').split('.').pop() : 'ללא סיומת') + ', ' + (file.type || 'ללא סוג');
  throw err;
}

async function onFile(file){
  if(!file) return;
  const my = ++PP.token;
  setStatus('טוען תמונה...', 'busy');
  let bmp;
  try{ bmp = await loadBitmap(file); }
  catch(e){ setStatus('לא הצלחנו לפתוח את התמונה' + (e && e.fileInfo ? ' (' + e.fileInfo + ')' : '') + '. כדאי לנסות תמונה אחרת, או לצלם סלפי חדש.', 'err'); return; }
  // downscale large photos for smooth mobile performance
  const [w0, h0] = dims(bmp);
  if(!w0 || !h0){ setStatus('לא הצלחנו לפתוח את התמונה. כדאי לנסות תמונה אחרת.', 'err'); return; }
  const k = Math.min(1, 1600/Math.max(w0,h0));
  const c = document.createElement('canvas');
  c.width = Math.round(w0*k); c.height = Math.round(h0*k);
  const cx = c.getContext('2d');
  cx.drawImage(bmp, 0, 0, c.width, c.height);
  if(bmp.close) bmp.close();
  PP.img = c; PP.mask = null; PP.fg = null; PP.box = null; PP.conf = null; PP.zoom = 1; PP.ox = 0; PP.oy = 0;
  el('ppZoom').value = 100;
  el('ppEditor').hidden = false;
  el('ppPickLabel').textContent = '🖼️ החלפה מהגלריה'; el('ppCamLabel').textContent = '📷 צילום סלפי חדש';
  render();
  setStatus('מנקה רקע...', 'busy');
  PP.segState = 'loading';
  updateBgToggle();
  try{
    const seg = await getSegmenter();
    if(my !== PP.token) return;
    const res = seg.segment(c);
    const m = res.confidenceMasks[0];
    const arr = Float32Array.from(m.getAsFloat32Array());
    PP.maskW = m.width; PP.maskH = m.height;
    res.close();
    // clean cut-out with safety nets: the person must never disappear.
    // 1) v=6 refined path (largest component + tighter matte + de-fringed PP.fg), wrapped in try/catch
    // 2) if the refined mask / PP.fg has no (or almost only) visible pixels -> proven v=5 soft mask
    // 3) if even that is empty -> show the original photo with its background
    const raw = Float32Array.from(arr);          // untouched copy of the model output
    const mw = PP.maskW, mh = PP.maskH;
    let confForBox = arr;
    PP.fg = null; PP.cutPath = 'refined';
    let alpha8 = null;
    try{
      const tSeg0 = performance.now();
      PP.removedSpecks = keepLargestComponent(arr, mw, mh);
      alpha8 = refineAlpha(arr, mw, mh);
      PP.mask = alphaCanvas(alpha8, mw, mh);
      PP.refineMs = Math.round(performance.now() - tSeg0);
    }catch(e){ console.warn('refine failed', e); PP.mask = null; alpha8 = null; }
    const refinedVis = PP.mask ? visibleFraction(PP.mask) : 0;
    if(PP.mask && refinedVis >= 0.02 && refinedVis <= 0.99 && alpha8){
      try{
        const fg = buildForeground(c, alpha8, mw, mh);
        const fv = fg ? visibleFraction(fg) : 0;
        PP.fgVis = fv;
        PP.fg = (fv >= 0.02 && fv <= 0.995) ? fg : null;
        if(!PP.fg) console.warn('PP.fg empty/invalid, using mask path', fv);
      }catch(e){ console.warn('defringe failed', e); PP.fg = null; }
    }else{
      PP.mask = null;
      try{ PP.mask = buildV5Mask(raw, mw, mh); }catch(e){ console.warn('v5 mask failed', e); PP.mask = null; }
      confForBox = raw;
      PP.cutPath = 'v5';
    }
    PP.maskVis = PP.mask ? visibleFraction(PP.mask) : 0;
    let personOk = !!PP.mask && PP.maskVis >= 0.02 && PP.maskVis <= 0.995;
    if(personOk){
      try{
        const probe = cutProbe(c, PP.fg, PP.mask);
        PP.probeVis = probe;
        if(probe < 0.02) personOk = false;
      }catch(e){ console.warn('probe failed', e); }
    }
    if(!personOk && PP.cutPath === 'refined'){
      PP.fg = null;
      try{ PP.mask = buildV5Mask(raw, mw, mh); }catch(e){ PP.mask = null; }
      confForBox = raw; PP.cutPath = 'v5';
      PP.maskVis = PP.mask ? visibleFraction(PP.mask) : 0;
      personOk = !!PP.mask && PP.maskVis >= 0.02 && PP.maskVis <= 0.995;
      if(personOk){ try{ if(cutProbe(c, null, PP.mask) < 0.02) personOk = false; }catch(e){} }
    }
    PP.conf = {arr: confForBox, w:mw, h:mh};
    PP.box = personBox(confForBox, mw, mh, c.width, c.height);
    if(!personOk){
      // never show a blank circle: keep the original photo
      PP.mask = null; PP.fg = null; PP.box = null; PP.cutPath = 'original';
      PP.segState = 'fail';
      setStatus('לא הצלחנו לנקות את הרקע בתמונה הזו, התמונה מוצגת עם הרקע המקורי. אפשר לנסות תמונה אחרת.', 'err');
    }else{
      PP.segState = 'ok';
      setStatus('הרקע נוקה. אפשר לבחור רקע, להזיז ולשנות גודל.', 'ok');
    }
  }catch(e){
    if(my !== PP.token) return;
    console.warn('segmentation failed', e);
    PP.segState = 'fail';
    PP.mask = null; PP.fg = null;
    setStatus('ניקוי הרקע האוטומטי לא זמין כרגע, התמונה מוצגת עם הרקע המקורי.', 'err');
  }
  updateBgToggle();
  render();
}

function updateBgToggle(){
  const b = el('ppBgToggle');
  const canRemove = PP.segState === 'ok' && !!PP.mask;
  b.disabled = !canRemove;
  b.textContent = (canRemove && PP.replaceBg) ? 'רקע מקורי' : 'החלפת רקע';
  const active = canRemove && PP.replaceBg;
  document.querySelectorAll('.pp-swatch').forEach(s=>{ s.disabled = !active; s.classList.toggle('dim', !active); });
}

function drawBackground(x, W, H, kind){
  let g;
  if(kind === 'white'){
    x.fillStyle = '#ffffff'; x.fillRect(0,0,W,H);
    g = x.createRadialGradient(W/2, H*0.42, W*0.25, W/2, H*0.5, W*0.85);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(205,210,218,0.55)');
    x.fillStyle = g; x.fillRect(0,0,W,H);
  }else if(kind === 'gray'){
    g = x.createLinearGradient(0,0,0,H);
    g.addColorStop(0, '#f1f2f4'); g.addColorStop(0.55, '#dfe2e6'); g.addColorStop(1, '#c9ced5');
    x.fillStyle = g; x.fillRect(0,0,W,H);
    const r = x.createRadialGradient(W/2, H*0.35, W*0.1, W/2, H*0.4, W*0.8);
    r.addColorStop(0, 'rgba(255,255,255,0.55)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = r; x.fillRect(0,0,W,H);
  }else if(kind === 'navy'){
    g = x.createLinearGradient(0,0,W,H);
    g.addColorStop(0, '#1d3557'); g.addColorStop(0.55, '#12243f'); g.addColorStop(1, '#0a1628');
    x.fillStyle = g; x.fillRect(0,0,W,H);
    const r = x.createRadialGradient(W/2, H*0.32, W*0.05, W/2, H*0.4, W*0.75);
    r.addColorStop(0, 'rgba(90,130,190,0.35)'); r.addColorStop(1, 'rgba(90,130,190,0)');
    x.fillStyle = r; x.fillRect(0,0,W,H);
  }else if(kind === 'iec'){
    g = x.createLinearGradient(0,0,W*0.3,H);
    g.addColorStop(0, '#1b4fa8'); g.addColorStop(0.5, '#0f3478'); g.addColorStop(1, '#071c43');
    x.fillStyle = g; x.fillRect(0,0,W,H);
    const r = x.createRadialGradient(W*0.5, H*0.3, W*0.05, W*0.5, H*0.35, W*0.8);
    r.addColorStop(0, 'rgba(120,170,240,0.28)'); r.addColorStop(1, 'rgba(120,170,240,0)');
    x.fillStyle = r; x.fillRect(0,0,W,H);
    // subtle orange accent curve
    x.save();
    x.strokeStyle = 'rgba(255,105,0,0.55)'; x.lineWidth = W*0.012;
    x.beginPath(); x.arc(W*1.02, H*0.02, W*0.42, 0, Math.PI*2); x.stroke();
    x.strokeStyle = 'rgba(255,105,0,0.25)'; x.lineWidth = W*0.006;
    x.beginPath(); x.arc(W*1.02, H*0.02, W*0.50, 0, Math.PI*2); x.stroke();
    x.restore();
  }else{ // warm cream
    g = x.createLinearGradient(0,0,0,H);
    g.addColorStop(0, '#fbf5ea'); g.addColorStop(0.6, '#f3e8d6'); g.addColorStop(1, '#e8d8c0');
    x.fillStyle = g; x.fillRect(0,0,W,H);
    const r = x.createRadialGradient(W/2, H*0.35, W*0.1, W/2, H*0.4, W*0.8);
    r.addColorStop(0, 'rgba(255,255,255,0.5)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = r; x.fillRect(0,0,W,H);
  }
}

function personCanvas(pw, ph){
  // person cut out at processing resolution
  const img = PP.img;
  const pc = document.createElement('canvas');
  pc.width = img.width; pc.height = img.height;
  const p = pc.getContext('2d');
  const cutout = PP.replaceBg && PP.mask && PP.segState === 'ok';
  if(PP.light) p.filter = 'brightness(1.07) contrast(1.05) saturate(1.05)';
  if(cutout && PP.fg){
    p.drawImage(PP.fg, 0, 0);   // de-fringed foreground with clean alpha
    p.filter = 'none';
    return pc;
  }
  p.drawImage(img, 0, 0);
  p.filter = 'none';
  if(cutout){
    p.globalCompositeOperation = 'destination-in';
    p.imageSmoothingEnabled = true; p.imageSmoothingQuality = 'high';
    p.drawImage(PP.mask, 0, 0, img.width, img.height);
    p.globalCompositeOperation = 'source-over';
  }
  return pc;
}


// ---------- safety nets for the cut-out (v=7) ----------
function visibleFraction(cv){
  try{
    const w = cv.width, h = cv.height;
    if(!w || !h) return 0;
    const sw = Math.min(w, 200), sh = Math.max(1, Math.round(h*sw/w));
    const t = document.createElement('canvas'); t.width = sw; t.height = sh;
    const x = t.getContext('2d');
    if(!x) return 0.5;
    x.drawImage(cv, 0, 0, sw, sh);
    const d = x.getImageData(0, 0, sw, sh).data;
    let vis = 0;
    for(let i=3;i<d.length;i+=4) if(d[i] > 40) vis++;
    return vis/(sw*sh);
  }catch(e){ return 0.5; }
}

function cutProbe(img, fg, mask){
  const sw = Math.min(img.width, 200), sh = Math.max(1, Math.round(img.height*sw/img.width));
  const t = document.createElement('canvas'); t.width = sw; t.height = sh;
  const x = t.getContext('2d');
  if(!x) return 0.5;
  if(fg){ x.drawImage(fg, 0, 0, sw, sh); }
  else{
    x.drawImage(img, 0, 0, sw, sh);
    x.globalCompositeOperation = 'destination-in';
    x.drawImage(mask, 0, 0, sw, sh);
    x.globalCompositeOperation = 'source-over';
  }
  const d = x.getImageData(0, 0, sw, sh).data;
  let vis = 0;
  for(let i=3;i<d.length;i+=4) if(d[i] > 40) vis++;
  return vis/(sw*sh);
}

function alphaCanvas(alpha8, w, h){
  const fc = document.createElement('canvas');
  fc.width = w; fc.height = h;
  const fctx = fc.getContext('2d');
  const fid = fctx.createImageData(w, h);
  for(let i=0;i<alpha8.length;i++){ fid.data[i*4] = 255; fid.data[i*4+1] = 255; fid.data[i*4+2] = 255; fid.data[i*4+3] = alpha8[i]; }
  fctx.putImageData(fid, 0, 0);
  return fc;
}

function buildV5Mask(raw, w, h){
  const mc = document.createElement('canvas');
  mc.width = w; mc.height = h;
  const mctx = mc.getContext('2d');
  const id = mctx.createImageData(w, h);
  for(let i=0;i<w*h;i++){
    let v = raw[i];
    v = (v - 0.12) / 0.76;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    v = v*v*(3-2*v);
    id.data[i*4] = 255; id.data[i*4+1] = 255; id.data[i*4+2] = 255;
    id.data[i*4+3] = Math.round(v*255);
  }
  mctx.putImageData(id, 0, 0);
  const fc = document.createElement('canvas');
  fc.width = w; fc.height = h;
  const fctx = fc.getContext('2d');
  const blurPx = Math.max(1, Math.round(Math.max(w, h)/420));
  try{ fctx.filter = 'blur('+blurPx+'px)'; }catch(e){}
  fctx.drawImage(mc, 0, 0);
  fctx.filter = 'none';
  return fc;
}

// ---------- clean cut-out: largest component, tighter matte, colour decontamination ----------
// Keeps only the largest connected foreground region (removes stray specks near hair/temples)
function keepLargestComponent(arr, w, h){
  const n = w*h;
  const lab = new Int32Array(n);       // 0 = background, >0 = component id
  const stack = new Int32Array(n);
  let count = 0, best = 0, bestSize = 0;
  for(let s=0; s<n; s++){
    if(lab[s] || !(arr[s] > 0.35)) continue;
    count++;
    let sp = 0, size = 0;
    stack[sp++] = s; lab[s] = count;
    while(sp){
      const i = stack[--sp]; size++;
      const x = i % w, y = (i / w) | 0;
      const x0 = x > 0 ? x-1 : 0, x1 = x < w-1 ? x+1 : w-1;
      const y0 = y > 0 ? y-1 : 0, y1 = y < h-1 ? y+1 : h-1;
      for(let yy=y0; yy<=y1; yy++){
        const row = yy*w;
        for(let xx=x0; xx<=x1; xx++){
          const j = row+xx;
          if(!lab[j] && arr[j] > 0.35){ lab[j] = count; stack[sp++] = j; }
        }
      }
    }
    if(size > bestSize){ bestSize = size; best = count; }
  }
  if(count <= 1) return 0;
  // Chebyshev distance from the main component, breadth-first, only out to 4px (we only test dMain > 3)
  const dMain = new Uint8Array(n).fill(255);
  let q = stack; let qh = 0, qt = 0;   // reuse the stack array as a queue
  for(let i=0;i<n;i++) if(lab[i] === best){ dMain[i] = 0; q[qt++] = i; }
  while(qh < qt){
    const i = q[qh++];
    const d = dMain[i];
    if(d >= 4) continue;
    const x = i % w, y = (i / w) | 0;
    const x0 = x > 0 ? x-1 : 0, x1 = x < w-1 ? x+1 : w-1;
    const y0 = y > 0 ? y-1 : 0, y1 = y < h-1 ? y+1 : h-1;
    for(let yy=y0; yy<=y1; yy++){
      const row = yy*w;
      for(let xx=x0; xx<=x1; xx++){
        const j = row+xx;
        if(dMain[j] > d+1){ dMain[j] = d+1; q[qt++] = j; }
      }
    }
  }
  // drop islands and their soft fringe (within 8px), but never pixels close to the real person
  const seen = new Uint8Array(n);
  qh = 0; qt = 0;
  let removed = 0;
  for(let i=0;i<n;i++) if(arr[i] > 0.35 && lab[i] !== best){ seen[i] = 1; q[qt++] = i; arr[i] = 0; removed++; }
  while(qh < qt){
    const i = q[qh++];
    const d = seen[i];
    if(d > 8) continue;
    const x = i % w, y = (i / w) | 0;
    const x0 = x > 0 ? x-1 : 0, x1 = x < w-1 ? x+1 : w-1;
    const y0 = y > 0 ? y-1 : 0, y1 = y < h-1 ? y+1 : h-1;
    for(let yy=y0; yy<=y1; yy++){
      const row = yy*w;
      for(let xx=x0; xx<=x1; xx++){
        const j = row+xx;
        if(seen[j] || lab[j] === best) continue;
        seen[j] = d+1;
        if(dMain[j] > 3) arr[j] = 0;
        q[qt++] = j;
      }
    }
  }
  return removed;
}

// separable min filter (3x3) on a Float32 alpha
function minFilter3(a, w, h){
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for(let y=0;y<h;y++){
    const r=y*w;
    for(let x=0;x<w;x++){
      let v=a[r+x];
      if(x>0) v=Math.min(v, a[r+x-1]);
      if(x<w-1) v=Math.min(v, a[r+x+1]);
      t[r+x]=v;
    }
  }
  for(let y=0;y<h;y++){
    for(let x=0;x<w;x++){
      const i=y*w+x; let v=t[i];
      if(y>0) v=Math.min(v, t[i-w]);
      if(y<h-1) v=Math.min(v, t[i+w]);
      o[i]=v;
    }
  }
  return o;
}

// separable box blur (radius r) on Float32
function boxBlur(a, w, h, r){
  if(r < 1) return a;
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  const norm = 1/(2*r+1);
  for(let y=0;y<h;y++){
    const row=y*w; let sum=0;
    for(let x=-r;x<=r;x++) sum += a[row + Math.min(w-1, Math.max(0,x))];
    for(let x=0;x<w;x++){
      t[row+x] = sum*norm;
      sum += a[row + Math.min(w-1, x+r+1)] - a[row + Math.max(0, x-r)];
    }
  }
  for(let x=0;x<w;x++){
    let sum=0;
    for(let y=-r;y<=r;y++) sum += t[Math.min(h-1, Math.max(0,y))*w + x];
    for(let y=0;y<h;y++){
      o[y*w+x] = sum*norm;
      sum += t[Math.min(h-1, y+r+1)*w + x] - t[Math.max(0, y-r)*w + x];
    }
  }
  return o;
}

// refined alpha matte (0..255) at mask resolution
function refineAlpha(arr, w, h){
  const n = w*h;
  let a = new Float32Array(n);
  const lo = 0.22, hi = 0.85;
  for(let i=0;i<n;i++){
    let v = (arr[i] - lo) / (hi - lo);
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    a[i] = v*v*(3-2*v);
  }
  // gentle erosion of the weak outer rim only, so bright background just outside the hair is dropped
  const mn = minFilter3(a, w, h);
  for(let i=0;i<n;i++) if(a[i] < 0.55 && mn[i] < a[i]) a[i] = mn[i];
  // subtle ~1px feather
  a = boxBlur(a, w, h, 1);
  const out = new Uint8ClampedArray(n);
  for(let i=0;i<n;i++) out[i] = Math.round(a[i]*255);
  return out;
}

// de-fringed foreground RGBA canvas at image resolution: alpha from the refined matte,
// edge pixel colours replaced by nearby solid foreground colour (removes bright halos)
function buildForeground(img, alpha8, mw, mh){
  const w = img.width, h = img.height;
  // alpha at image resolution
  const mc = document.createElement('canvas'); mc.width = mw; mc.height = mh;
  const mctx = mc.getContext('2d');
  const mid = mctx.createImageData(mw, mh);
  for(let i=0;i<mw*mh;i++){ mid.data[i*4]=255; mid.data[i*4+1]=255; mid.data[i*4+2]=255; mid.data[i*4+3]=alpha8[i]; }
  mctx.putImageData(mid, 0, 0);
  const ac = document.createElement('canvas'); ac.width = w; ac.height = h;
  const ax = ac.getContext('2d', {willReadFrequently:true});
  ax.imageSmoothingEnabled = true; ax.imageSmoothingQuality = 'high';
  ax.drawImage(mc, 0, 0, w, h);
  const A = ax.getImageData(0, 0, w, h).data;

  const fg = document.createElement('canvas'); fg.width = w; fg.height = h;
  const fx = fg.getContext('2d', {willReadFrequently:true});
  fx.drawImage(img, 0, 0);
  const F = fx.getImageData(0, 0, w, h);
  const P = F.data;

  // solid-foreground colour, gathered at half resolution for speed
  const hw = Math.ceil(w/2), hh = Math.ceil(h/2), hn = hw*hh;
  const wsum = new Float32Array(hn);
  const cr = new Float32Array(hn), cg = new Float32Array(hn), cb = new Float32Array(hn);
  for(let y=0;y<hh;y++){
    for(let x=0;x<hw;x++){
      let cnt=0, r=0, g=0, b=0, tot=0;
      for(let dy=0; dy<2; dy++){
        const yy = y*2+dy; if(yy>=h) continue;
        for(let dx=0; dx<2; dx++){
          const xx = x*2+dx; if(xx>=w) continue;
          const i = yy*w+xx; tot++;
          if(A[i*4+3] >= 242){ cnt++; r += P[i*4]; g += P[i*4+1]; b += P[i*4+2]; }   // alpha >= 0.95
        }
      }
      const j = y*hw+x;
      if(cnt){ wsum[j] = cnt/tot; cr[j] = r/cnt*cnt/tot; cg[j] = g/cnt*cnt/tot; cb[j] = b/cnt*cnt/tot; }
    }
  }
  const R = 4;   // ~8px radius at full resolution
  const bw = boxBlur(wsum, hw, hh, R);
  const br = boxBlur(cr, hw, hh, R), bgc = boxBlur(cg, hw, hh, R), bb = boxBlur(cb, hw, hh, R);

  const X0 = new Int32Array(w), X1 = new Int32Array(w), TX = new Float32Array(w);
  for(let x=0;x<w;x++){
    const fx2 = (x - 0.5)/2;
    let x0 = Math.floor(fx2), tx = fx2 - x0;
    if(x0 < 0){ x0 = 0; tx = 0; }
    let x1 = x0 + 1; if(x1 > hw-1){ x1 = hw-1; }
    if(x0 > hw-1){ x0 = hw-1; }
    X0[x]=x0; X1[x]=x1; TX[x]=tx;
  }
  for(let y=0;y<h;y++){
    const fy = (y - 0.5)/2;
    let y0 = Math.floor(fy), ty = fy - y0;
    if(y0 < 0){ y0 = 0; ty = 0; }
    let y1 = y0 + 1; if(y1 > hh-1){ y1 = hh-1; }
    if(y0 > hh-1){ y0 = hh-1; }
    const r0 = y0*hw, r1 = y1*hw, row = y*w;
    for(let x=0;x<w;x++){
      const i = (row + x)*4;
      const al = A[i+3];
      if(al <= 5 || al >= 254) { P[i+3] = al; continue; }   // outside or solid: keep colour
      const x0=X0[x], x1=X1[x], tx=TX[x];
      const i00 = r0+x0, i10 = r0+x1, i01 = r1+x0, i11 = r1+x1;
      const w00=(1-tx)*(1-ty), w10=tx*(1-ty), w01=(1-tx)*ty, w11=tx*ty;
      const ws = bw[i00]*w00 + bw[i10]*w10 + bw[i01]*w01 + bw[i11]*w11;
      if(ws > 0.01){
        P[i]   = (br[i00]*w00 + br[i10]*w10 + br[i01]*w01 + br[i11]*w11) / ws;
        P[i+1] = (bgc[i00]*w00 + bgc[i10]*w10 + bgc[i01]*w01 + bgc[i11]*w11) / ws;
        P[i+2] = (bb[i00]*w00 + bb[i10]*w10 + bb[i01]*w01 + bb[i11]*w11) / ws;
      }
      P[i+3] = al;
    }
  }
  fx.putImageData(F, 0, 0);
  return fg;
}

// bounding box of the foreground person from the confidence mask (normalised 0..1 image coords)
function personBox(arr, mw, mh, iw, ih){
  const thr = 0.35;
  const rows = new Float32Array(mh), cols = new Float32Array(mw);
  let total = 0;
  for(let y=0;y<mh;y++){
    for(let x=0;x<mw;x++){
      if(arr[y*mw+x] > thr){ rows[y]++; cols[x]++; total++; }
    }
  }
  if(total < mw*mh*0.01) return null;
  // ignore rows/cols with very little mass (stray specks), then trim 1% of the remaining mass on each side
  const rowMin = Math.max(2, mw*0.02), colMin = Math.max(2, mh*0.02);
  let rMass = 0, cMass = 0;
  for(let y=0;y<mh;y++) if(rows[y] >= rowMin) rMass += rows[y];
  for(let x=0;x<mw;x++) if(cols[x] >= colMin) cMass += cols[x];
  if(!rMass || !cMass) return null;
  const pct = (arrMass, n, minMass, totalMass, lo, hi)=>{
    let acc = 0, a = -1, b = -1;
    for(let i=0;i<n;i++){
      if(arrMass[i] < minMass) continue;
      const before = acc; acc += arrMass[i];
      if(a < 0 && acc >= totalMass*lo) a = i;
      if(b < 0 && acc >= totalMass*hi) b = i;
    }
    return [a, b];
  };
  let [minY, maxY] = pct(rows, mh, rowMin, rMass, 0.005, 0.995);
  let [minX, maxX] = pct(cols, mw, colMin, cMass, 0.005, 0.995);
  if(minX < 0 || minY < 0 || maxX <= minX || maxY <= minY) return null;
  const box = {minX:minX/mw, maxX:(maxX+1)/mw, minY:minY/mh, maxY:(maxY+1)/mh};
  // does the person run to the bottom edge of the photo? (torso cut by the frame)
  let bottomRows = 0;
  for(let y=Math.floor(mh*0.97); y<mh; y++) if(rows[y] >= rowMin) bottomRows++;
  box.touchesBottom = bottomRows >= Math.max(1, Math.round(mh*0.015));
  // head: horizontal centre of the upper part of the person (top ~38% of the body height),
  // so a shoulder cut off at one edge does not pull the face off-centre
  const bhPx = Math.max(1, maxY - minY);
  const headEnd = Math.min(mh-1, Math.round(minY + bhPx*0.20));   // top ~20% of the body: the head only, before the shoulders widen
  const hcols = new Float32Array(mw);
  for(let y=minY; y<=headEnd; y++){
    for(let x=0; x<mw; x++) if(arr[y*mw+x] > thr) hcols[x]++;
  }
  const headRows = Math.max(1, headEnd - minY + 1);
  const hMin = Math.max(1, headRows*0.06);
  let hMass = 0;
  for(let x=0; x<mw; x++) if(hcols[x] >= hMin) hMass += hcols[x];
  let hL = -1, hR = -1;
  if(hMass > 0){
    let acc = 0;
    for(let x=0; x<mw; x++){
      if(hcols[x] < hMin) continue;
      acc += hcols[x];
      if(hL < 0 && acc >= hMass*0.01) hL = x;
      if(hR < 0 && acc >= hMass*0.99) hR = x;
    }
  }
  box.headCx = (hL >= 0 && hR > hL) ? ((hL + hR + 1)/2)/mw : (box.minX + box.maxX)/2;
  box.headBottom = (minY + bhPx*0.42)/mh;
  box.headW = (hL >= 0 && hR > hL) ? (hR - hL + 1)/mw : (box.maxX - box.minX);
  return box;
}

// placement of the source image inside the portrait area: returns {k, dx, dy} (scale + top-left)
function placement(W, areaH, mode){
  const img = PP.img;
  const iw = img.width, ih = img.height;
  const box = PP.box;
  if(mode === 'cut' && box){
    const bh = (box.maxY - box.minY) * ih, bw = (box.maxX - box.minX) * iw;
    const cx = (box.headCx != null ? box.headCx : (box.minX + box.maxX) / 2) * iw;
    const baseK = Math.min(W/iw, areaH*0.97/ih);
    const headroom = 0.15;
    let kA = (1 - headroom) * areaH / bh;          // person ~85% of the portrait height, ~15% above the head
    kA = Math.min(kA, 0.96 * W / bw);               // keep wide shoulders inside the frame
    kA = Math.min(kA, baseK * 2.2);                 // don't over-enlarge a tiny/distant person
    // never zoom out below the size where the photo covers the portrait (avoids empty edges on close-ups)
    const coverK = Math.max(W/iw, areaH/ih);
    kA = Math.max(kA, Math.min(coverK, baseK));
    const k = kA * PP.zoom;
    const dx = W/2 - cx * k + PP.ox * W;
    let dy = areaH - box.maxY * ih * k + PP.oy * areaH;
    return {k, dx, dy};
  }
  if(mode === 'cover'){
    const k = Math.max(W/iw, areaH/ih) * PP.zoom;
    const dw = iw*k, dh = ih*k;
    return {k, dx:(W-dw)/2 + PP.ox*W, dy:(areaH-dh)/2 + PP.oy*areaH};
  }
  const k = Math.min(W/iw, areaH*0.97/ih) * PP.zoom;
  const dw = iw*k, dh = ih*k;
  return {k, dx:(W-dw)/2 + PP.ox*W, dy:areaH - dh + PP.oy*areaH};
}

function drawPerson(x, W, areaH){
  const img = PP.img;
  const cut = (PP.replaceBg && PP.mask && PP.segState === 'ok');
  const src = (cut || PP.light) ? personCanvas() : img;
  const pl = placement(W, areaH, cut ? 'cut' : 'cover');
  const dw = img.width*pl.k, dh = img.height*pl.k;
  x.save(); x.beginPath(); x.rect(0,0,W,areaH); x.clip();
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  if(!cut && PP.light && src === img) x.filter = 'brightness(1.07) contrast(1.05) saturate(1.05)';
  x.drawImage(src, pl.dx, pl.dy, dw, dh);
  x.restore();
}

function drawLogoBadge(x, cx, cy, w){
  const lg = PP.logo;
  if(!lg || !lg.complete || !lg.naturalWidth) return 0;
  const h = w * lg.naturalHeight / lg.naturalWidth;
  const pad = w*0.06;
  x.save();
  x.fillStyle = '#ffffff';
  roundRect(x, cx - w/2 - pad, cy - h/2 - pad, w + pad*2, h + pad*2, w*0.08);
  x.fill();
  x.drawImage(lg, cx - w/2, cy - h/2, w, h);
  x.restore();
  return h + pad*2;
}

function roundRect(x, X, Y, w, h, r){
  x.beginPath();
  x.moveTo(X+r, Y); x.arcTo(X+w, Y, X+w, Y+h, r); x.arcTo(X+w, Y+h, X, Y+h, r);
  x.arcTo(X, Y+h, X, Y, r); x.arcTo(X, Y, X+w, Y, r); x.closePath();
}

function fitText(x, text, maxW, size, weight){
  let s = size;
  do { x.font = weight + ' ' + s + 'px Arial'; if(x.measureText(text).width <= maxW) break; s -= 2; } while(s > 18);
  return s;
}

function drawLuxuryBackdrop(x, W, H){
  const g = x.createLinearGradient(0, 0, W*0.35, H);
  g.addColorStop(0, '#051129');
  g.addColorStop(0.48, '#0b2454');
  g.addColorStop(1, '#071636');
  x.fillStyle = g; x.fillRect(0, 0, W, H);

  // subtle geometric grid in the upper corners
  x.save();
  x.strokeStyle = 'rgba(150,190,255,0.055)'; x.lineWidth = 1;
  const step = 54;
  for(let gx = 0; gx <= W; gx += step){ x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, 760); x.stroke(); }
  for(let gy = 0; gy <= 760; gy += step){ x.beginPath(); x.moveTo(0, gy); x.lineTo(W, gy); x.stroke(); }
  // fade the grid toward the middle
  const fade = x.createRadialGradient(540, 430, 180, 540, 430, 760);
  fade.addColorStop(0, 'rgba(7,20,48,0.0)');
  x.restore();
  x.save();
  const mask = x.createRadialGradient(540, 420, 120, 540, 420, 620);
  mask.addColorStop(0, 'rgba(8,24,58,0.55)');
  mask.addColorStop(1, 'rgba(8,24,58,0)');
  x.fillStyle = mask; x.fillRect(0, 0, W, 800);
  x.restore();

  // soft radial glow behind the portrait: electric blue + warm amber halo
  x.save();
  const b = x.createRadialGradient(540, 420, 40, 540, 420, 560);
  b.addColorStop(0, 'rgba(36,118,255,0.35)');
  b.addColorStop(0.55, 'rgba(36,118,255,0.12)');
  b.addColorStop(1, 'rgba(36,118,255,0)');
  x.fillStyle = b; x.fillRect(0, 0, W, H);
  const a = x.createRadialGradient(540, 470, 120, 540, 470, 470);
  a.addColorStop(0, 'rgba(255,115,0,0.18)');
  a.addColorStop(0.6, 'rgba(255,115,0,0.06)');
  a.addColorStop(1, 'rgba(255,115,0,0)');
  x.fillStyle = a; x.fillRect(0, 0, W, H);
  x.restore();

  // delicate translucent concentric energy arcs, upper right and lower left
  x.save();
  x.lineCap = 'round';
  const arcs = [
    [W + 40, -60, 300, 'rgba(255,140,43,0.30)', 3],
    [W + 40, -60, 380, 'rgba(255,140,43,0.18)', 2],
    [W + 40, -60, 460, 'rgba(120,170,255,0.14)', 2],
    [-60, 900, 260, 'rgba(120,170,255,0.12)', 2],
    [-60, 900, 330, 'rgba(255,140,43,0.12)', 2]
  ];
  for(const [cx, cy, r, col, lw] of arcs){
    x.strokeStyle = col; x.lineWidth = lw;
    x.beginPath(); x.arc(cx, cy, r, 0, Math.PI*2); x.stroke();
  }
  // tiny light particles
  const pts = [[120,250,2.5],[170,330,1.8],[90,420,2],[960,300,2.2],[1010,380,1.6],[930,210,1.8],[250,180,1.6],[840,170,2]];
  for(const [px, py, pr] of pts){
    x.fillStyle = 'rgba(190,215,255,0.35)';
    x.beginPath(); x.arc(px, py, pr, 0, Math.PI*2); x.fill();
  }
  x.restore();
}

function drawPortraitRing(x, cx, cy, R, useBg){
  // outer luminous aura
  x.save();
  const aura = x.createRadialGradient(cx, cy, R - 10, cx, cy, R + 70);
  aura.addColorStop(0, 'rgba(255,140,43,0.42)');
  aura.addColorStop(0.45, 'rgba(255,120,30,0.16)');
  aura.addColorStop(1, 'rgba(255,120,30,0)');
  x.fillStyle = aura;
  x.beginPath(); x.arc(cx, cy, R + 70, 0, Math.PI*2); x.fill();
  const aura2 = x.createRadialGradient(cx, cy, R + 4, cx, cy, R + 46);
  aura2.addColorStop(0, 'rgba(60,140,255,0.28)');
  aura2.addColorStop(1, 'rgba(60,140,255,0)');
  x.fillStyle = aura2;
  x.beginPath(); x.arc(cx, cy, R + 46, 0, Math.PI*2); x.fill();
  x.restore();

  // inside the circle: studio background + person
  const D = R * 2;
  x.save();
  x.beginPath(); x.arc(cx, cy, R, 0, Math.PI*2); x.clip();
  x.translate(cx - R, cy - R);
  if(useBg || !PP.img) drawBackground(x, D, D, PP.bg);
  else { x.fillStyle = '#ffffff'; x.fillRect(0, 0, D, D); }
  if(PP.img) drawPersonCircle(x, D);
  // gentle inner shading at the circle edge for depth
  x.setTransform(1, 0, 0, 1, 0, 0);
  const inner = x.createRadialGradient(cx, cy, R*0.78, cx, cy, R);
  inner.addColorStop(0, 'rgba(5,17,41,0)');
  inner.addColorStop(1, 'rgba(5,17,41,0.16)');
  x.fillStyle = inner;
  x.beginPath(); x.arc(cx, cy, R, 0, Math.PI*2); x.fill();
  x.restore();

  // rings: outer thin translucent ring + orange-gold gradient ring
  x.save();
  x.strokeStyle = 'rgba(255,255,255,0.28)'; x.lineWidth = 2;
  x.beginPath(); x.arc(cx, cy, R + 22, 0, Math.PI*2); x.stroke();
  const rg = x.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  rg.addColorStop(0, '#ff6900');
  rg.addColorStop(0.35, '#ffb347');
  rg.addColorStop(0.65, '#ffd08a');
  rg.addColorStop(1, '#ff6900');
  x.strokeStyle = rg; x.lineWidth = 10;
  x.shadowColor = 'rgba(255,140,43,0.55)'; x.shadowBlur = 18;
  x.beginPath(); x.arc(cx, cy, R + 6, 0, Math.PI*2); x.stroke();
  x.restore();
  x.save();
  x.strokeStyle = 'rgba(255,255,255,0.55)'; x.lineWidth = 1.5;
  x.beginPath(); x.arc(cx, cy, R + 0.5, 0, Math.PI*2); x.stroke();
  x.restore();
}

// person inside the circular portrait: head centered horizontally, ~12% breathing room above the head,
// shoulders running to the bottom of the circle
function drawPersonCircle(x, D){
  const img = PP.img;
  const cut = (PP.replaceBg && PP.mask && PP.segState === 'ok');
  const src = (cut || PP.light) ? personCanvas() : img;
  const iw = img.width, ih = img.height;
  const box = PP.box;
  let k, dx, dy;
  if(cut && box){
    const headW = (box.headW || 0.3) * iw;                 // width of the head (hair)
    const hx = box.headCx * iw;
    // head & shoulders portrait: the head spans ~46% of the circle diameter
    let kA = 0.46 * D / Math.max(1, headW);
    // keep the shoulders from being cropped too aggressively on very wide shots
    const bw = (box.maxX - box.minX) * iw;
    kA = Math.max(kA, Math.min(kA, 1.35 * D / Math.max(1, bw)) );
    // but never shrink so far that the person floats small: at least fill the circle height from head to bottom
    const bh = (box.maxY - box.minY) * ih;
    kA = Math.max(kA, 0.86 * D / Math.max(1, bh));
    k = kA * PP.zoom;
    const topTarget = 0.12 * D;
    dy = topTarget - box.minY * ih * k + PP.oy * D;
    dx = D/2 - hx * k + PP.ox * D;
  }else{
    // original background (or no mask): cover the circle
    k = Math.max(D/iw, D/ih) * PP.zoom;
    dx = (D - iw*k)/2 + PP.ox * D;
    dy = (D - ih*k)/2 + PP.oy * D;
  }
  x.save();
  x.beginPath(); x.rect(0, 0, D, D); x.clip();
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
  if(!cut && PP.light && src === img) x.filter = 'brightness(1.07) contrast(1.05) saturate(1.05)';
  x.drawImage(src, dx, dy, iw*k, ih*k);
  x.restore();
}

function drawContactIcon(x, kind, cx, cy, s){
  x.save();
  x.strokeStyle = '#ff9b45'; x.fillStyle = '#ff9b45';
  x.lineWidth = 2.6; x.lineCap = 'round'; x.lineJoin = 'round';
  if(kind === 'phone'){
    // smartphone outline with a small speaker slit and home dot
    const w = s*0.60, h = s*1.02;
    roundRect(x, cx - w/2, cy - h/2, w, h, s*0.13);
    x.stroke();
    x.beginPath(); x.moveTo(cx - w*0.18, cy - h/2 + s*0.13); x.lineTo(cx + w*0.18, cy - h/2 + s*0.13); x.stroke();
    x.beginPath(); x.arc(cx, cy + h/2 - s*0.12, s*0.045, 0, Math.PI*2); x.fill();
  }else{
    const w = s*1.05, h = s*0.74;
    roundRect(x, cx - w/2, cy - h/2, w, h, 4);
    x.stroke();
    x.beginPath();
    x.moveTo(cx - w/2 + 2, cy - h/2 + 3);
    x.lineTo(cx, cy + h*0.08);
    x.lineTo(cx + w/2 - 2, cy - h/2 + 3);
    x.stroke();
  }
  x.restore();
}

function compose(canvas){
  const x = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  x.setTransform(1,0,0,1,0,0);
  x.clearRect(0,0,W,H);
  const useBg = PP.replaceBg && PP.mask && PP.segState === 'ok';
  if(PP.mode === 'profile'){
    if(useBg || !PP.img) drawBackground(x, W, H, PP.bg);
    else { x.fillStyle = '#ffffff'; x.fillRect(0,0,W,H); }
    if(PP.img) drawPerson(x, W, H);
    if(useBg && PP.bg === 'iec') drawLogoBadge(x, W - 150, H - 110, 190);
  }else{
    // ---- Luxury executive digital business card 1080x1350 (timeless, no event branding) ----
    drawLuxuryBackdrop(x, W, H);

    // top-left: official IEC logo (transparent version, white lettering) directly on the navy background, no box
    {
      let lg = PP.logoDark;
      if(!(lg && lg.complete && lg.naturalWidth)) lg = null;
      if(lg){
        const lw = 170, lh = lw * lg.naturalHeight / lg.naturalWidth;
        const pillCy = 52 + 54/2;   // vertically centred with the top-right division pill
        x.save();
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(lg, 48, pillCy - lh/2, lw, lh);
        x.restore();
      }
    }

    // top-right: timeless division pill
    {
      const label = 'חטיבת ייצור ואנרגיה';
      x.font = 'bold 26px Arial';
      const tw = x.measureText(label).width;
      const padX = 28, bh = 54;
      const bw = tw + padX*2;
      const bx = W - 44 - bw, by = 52;
      x.save();
      x.fillStyle = 'rgba(255,255,255,0.07)';
      roundRect(x, bx, by, bw, bh, bh/2); x.fill();
      x.strokeStyle = 'rgba(255,156,69,0.85)'; x.lineWidth = 2;
      roundRect(x, bx, by, bw, bh, bh/2); x.stroke();
      x.direction = 'rtl';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillStyle = '#ffffff';
      x.fillText(label, bx + bw/2, by + bh/2 + 1);
      x.restore();
      x.textBaseline = 'alphabetic';
      x.textAlign = 'start';
    }

    // hero circular studio portrait
    const ccx = 540, ccy = 338, R = 216;   // ~432px diameter portrait ring
    drawPortraitRing(x, ccx, ccy, R, useBg);

    // centered identity block (+ optional motto)
    const name = (el('ppName').value || '').trim();
    const role = (el('ppRole').value || '').trim();
    const unit = (el('ppUnit').value || '').trim();
    const phone = (el('ppPhone').value || '').trim();
    const email = (el('ppEmail').value || '').trim();
    const motto = el('ppMotto') ? (el('ppMotto').value || '').trim() : '';
    const glassTop = motto ? 950 : 922;
    {
      const lines = [];
      if(name) lines.push({txt:name, size:66, weight:'bold', color:'#ffffff', lh:78, shadow:true});
      if(role) lines.push({txt:role, size:36, weight:'bold', color:'#ff9b45', lh:50});
      if(unit) lines.push({txt:unit, size:30, weight:'normal', color:'#cbd8f0', lh:42});
      const ringBottom = ccy + R + 24;            // below the outer ring
      const zoneBottom = glassTop - 22;
      // motto lines (max 2)
      let mottoLines = [];
      if(motto){
        const q = '״' + motto + '״';
        let ms = 30;
        const wrap = (size)=>{
          x.font = 'italic ' + size + 'px Arial';
          if(x.measureText(q).width <= 860) return [q];
          const words = motto.split(/\s+/);
          let best = null;
          for(let i=1;i<words.length;i++){
            const l1 = '״' + words.slice(0,i).join(' ') , l2 = words.slice(i).join(' ') + '״';
            const wmax = Math.max(x.measureText(l1).width, x.measureText(l2).width);
            if(!best || wmax < best.w) best = {w:wmax, lines:[l1,l2]};
          }
          return best ? best.lines : [q];
        };
        mottoLines = wrap(ms);
        while(ms > 22 && mottoLines.some(l => { x.font = 'italic ' + ms + 'px Arial'; return x.measureText(l).width > 860; })){ ms -= 2; mottoLines = wrap(ms); }
        mottoLines.size = ms;
      }
      const mottoLH = motto ? (mottoLines.size + 12) : 0;
      const mottoH = motto ? mottoLines.length * mottoLH + 8 : 0;
      const total = lines.reduce((a,l)=>a + l.lh, 0);
      const dividerH = lines.length ? 26 : 0;
      const gapMotto = motto ? 14 : 0;
      const blockH = total + dividerH + gapMotto + mottoH;
      let cy = ringBottom + Math.max(0, (zoneBottom - ringBottom - blockH)/2);
      x.direction = 'rtl';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      for(const l of lines){
        const s2 = fitText(x, l.txt, 940, l.size, l.weight);
        x.font = l.weight + ' ' + s2 + 'px Arial';
        x.save();
        if(l.shadow){ x.shadowColor = 'rgba(0,0,0,0.45)'; x.shadowBlur = 12; x.shadowOffsetY = 3; }
        x.fillStyle = l.color;
        x.fillText(l.txt, W/2, cy + l.lh/2, 940);
        x.restore();
        cy += l.lh;
      }
      if(lines.length && !motto){
        const dw = 150, dy = cy + 12;
        const dg = x.createLinearGradient(W/2 - dw/2, 0, W/2 + dw/2, 0);
        dg.addColorStop(0, 'rgba(255,105,0,0)');
        dg.addColorStop(0.5, '#ffb347');
        dg.addColorStop(1, 'rgba(255,105,0,0)');
        x.save();
        x.shadowColor = 'rgba(255,140,40,0.7)'; x.shadowBlur = 12;
        x.fillStyle = dg;
        roundRect(x, W/2 - dw/2, dy, dw, 4, 2); x.fill();
        x.restore();
      }
      if(lines.length) cy += dividerH;
      if(motto){
        cy += gapMotto;
        // soft pill behind the motto
        x.font = 'italic ' + mottoLines.size + 'px Arial';
        const mw = Math.max(...mottoLines.map(l=>x.measureText(l).width));
        const pillW = Math.min(980, mw + 120), pillH = mottoH + 14;
        x.save();
        x.fillStyle = 'rgba(255,255,255,0.06)';
        roundRect(x, W/2 - pillW/2, cy - 7, pillW, pillH, pillH/2 > 34 ? 34 : pillH/2); x.fill();
        x.strokeStyle = 'rgba(255,196,120,0.35)'; x.lineWidth = 1.5;
        roundRect(x, W/2 - pillW/2, cy - 7, pillW, pillH, pillH/2 > 34 ? 34 : pillH/2); x.stroke();
        x.restore();
        x.fillStyle = '#ffe4b8';
        x.direction = 'rtl';
        x.textAlign = 'center';
        for(const l of mottoLines){
          x.font = 'italic ' + mottoLines.size + 'px Arial';
          x.fillText(l, W/2, cy + mottoLH/2, 860);
          cy += mottoLH;
        }
      }
      x.textAlign = 'start';
      x.textBaseline = 'alphabetic';
    }

    // glass contact + QR card
    {
      const gx = 60, gy = glassTop, gw = 960, gh = 1236 - glassTop, gr = 28;
      x.save();
      x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 30; x.shadowOffsetY = 10;
      const gg = x.createLinearGradient(gx, gy, gx, gy + gh);
      gg.addColorStop(0, 'rgba(255,255,255,0.12)');
      gg.addColorStop(1, 'rgba(255,255,255,0.05)');
      x.fillStyle = gg;
      roundRect(x, gx, gy, gw, gh, gr); x.fill();
      x.restore();
      x.save();
      x.strokeStyle = 'rgba(255,255,255,0.20)'; x.lineWidth = 1.5;
      roundRect(x, gx, gy, gw, gh, gr); x.stroke();
      // subtle inner top highlight
      x.strokeStyle = 'rgba(255,255,255,0.10)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(gx + gr, gy + 3); x.lineTo(gx + gw - gr, gy + 3); x.stroke();
      x.restore();

      const showQR = !!(name || phone || email);
      const captionH = 34;
      const tile = Math.min(230, gh - captionH - 30);
      let textLeft = gx + 44;
      if(showQR){
        const tx = gx + 36, ty = gy + (gh - tile - captionH)/2;
        x.save();
        x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = 18; x.shadowOffsetY = 5;
        x.fillStyle = '#ffffff';
        roundRect(x, tx, ty, tile, tile, 20); x.fill();
        x.restore();
        x.strokeStyle = 'rgba(255,140,43,0.75)'; x.lineWidth = 2;
        roundRect(x, tx, ty, tile, tile, 20); x.stroke();
        drawVCardQR(x, tx + 6, ty + 6, tile - 12, true);
        x.direction = 'rtl';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.font = 'bold 21px Arial';
        x.fillStyle = '#dbe7ff';
        x.fillText('סרקו לשמירה באנשי קשר', tx + tile/2, ty + tile + captionH/2 + 4);
        const sepX = tx + tile + 32;
        const sg = x.createLinearGradient(0, gy + 40, 0, gy + gh - 40);
        sg.addColorStop(0, 'rgba(255,255,255,0)');
        sg.addColorStop(0.5, 'rgba(255,255,255,0.28)');
        sg.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = sg;
        x.fillRect(sepX, gy + 40, 1.5, gh - 80);
        textLeft = sepX + 32;
      }

      const textRight = gx + gw - 44;
      const textMax = textRight - textLeft;
      const rows = [];
      if(phone) rows.push({txt:phone, size:31, icon:'phone'});
      if(email) rows.push({txt:email, size:30, icon:'mail'});
      x.textBaseline = 'middle';
      if(rows.length){
        const rowH = 70;
        const totalH = rows.length * rowH;
        let ry = gy + gh/2 - totalH/2;
        const iconBox = 52, iconGap = 18;
        for(const r of rows){
          const midY = ry + rowH/2;
          // icon circle at the right
          x.save();
          x.fillStyle = 'rgba(255,140,43,0.16)';
          x.beginPath(); x.arc(textRight - iconBox/2, midY, iconBox/2, 0, Math.PI*2); x.fill();
          x.strokeStyle = 'rgba(255,156,69,0.55)'; x.lineWidth = 1.5;
          x.beginPath(); x.arc(textRight - iconBox/2, midY, iconBox/2, 0, Math.PI*2); x.stroke();
          x.restore();
          drawContactIcon(x, r.icon, textRight - iconBox/2, midY, 26);
          const avail = textMax - iconBox - iconGap;
          const s2 = fitText(x, r.txt, avail, r.size, 'normal');
          x.font = s2 + 'px Arial';
          x.fillStyle = '#ffffff';
          x.direction = 'ltr';
          x.textAlign = 'right';
          x.fillText(r.txt, textRight - iconBox - iconGap, midY + 1, avail);
          ry += rowH;
        }
      }else{
        x.direction = 'rtl';
        x.textAlign = 'right';
        const tag = 'חטיבת ייצור ואנרגיה';
        const tag2 = 'חברת החשמל לישראל';
        x.font = 'bold 32px Arial';
        x.fillStyle = '#ffffff';
        x.fillText(tag, textRight, gy + gh/2 - 20, textMax);
        x.font = '27px Arial';
        x.fillStyle = '#ffb36b';
        x.fillText(tag2, textRight, gy + gh/2 + 24, textMax);
      }
      x.textAlign = 'start';
      x.textBaseline = 'alphabetic';
    }

    // refined bottom strip
    {
      const fy = 1290;
      x.save();
      const lg2 = x.createLinearGradient(140, 0, W - 140, 0);
      lg2.addColorStop(0, 'rgba(255,255,255,0)');
      lg2.addColorStop(0.5, 'rgba(255,255,255,0.18)');
      lg2.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = lg2;
      x.fillRect(140, 1252, W - 280, 1.5);
      x.restore();
      x.direction = 'rtl';
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.font = 'bold 25px Arial';
      const a1 = 'חברת החשמל לישראל', sep = '  •  ', a2 = 'חטיבת ייצור ואנרגיה';
      const w1 = x.measureText(a1).width, ws = x.measureText(sep).width, w2 = x.measureText(a2).width;
      x.fillStyle = '#dbe7ff';
      x.fillText(a1 + sep + a2, W/2, fy);
      // colour the division part orange-gold, the company part light
      const rightEdge = W/2 + (w1 + ws + w2)/2;
      x.textAlign = 'right';
      x.fillStyle = '#ffffff';
      x.fillText(a1, rightEdge, fy);
      x.fillStyle = '#ff9b45';
      x.fillText(a2, rightEdge - w1 - ws, fy);
      x.textAlign = 'start';
      x.textBaseline = 'alphabetic';
    }
  }
}

function vEsc(v){
  return String(v || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}
function buildVCard(){
  const name = (el('ppName').value || '').trim();
  const role = (el('ppRole').value || '').trim();
  const unit = (el('ppUnit').value || '').trim();
  const phone = (el('ppPhone').value || '').trim();
  const email = (el('ppEmail').value || '').trim();
  const L = ['BEGIN:VCARD', 'VERSION:3.0'];
  if(name){ L.push('N:;' + vEsc(name) + ';;;'); L.push('FN:' + vEsc(name)); }
  L.push('ORG:' + vEsc('חברת החשמל לישראל') + (unit ? ';' + vEsc(unit) : ''));
  if(role) L.push('TITLE:' + vEsc(role));
  if(phone) L.push('TEL;TYPE=CELL:' + vEsc(phone));
  if(email) L.push('EMAIL:' + vEsc(email));
  L.push('END:VCARD');
  return L.join('\r\n') + '\r\n';
}
function makeQR(text){
  if(typeof qrcode !== 'function') return null;
  qrcode.stringToBytes = qrcode.stringToBytesFuncs['UTF-8'];
  for(const level of ['M', 'L']){
    try{
      const q = qrcode(0, level);
      q.addData(text);
      q.make();
      return q;
    }catch(e){}
  }
  return null;
}
function drawVCardQR(x, X, Y, size, plain){
  const q = makeQR(buildVCard());
  x.save();
  if(!plain){
    x.fillStyle = '#ffffff';
    roundRect(x, X, Y, size, size, 10); x.fill();
    x.strokeStyle = 'rgba(11,37,89,0.18)'; x.lineWidth = 2;
    roundRect(x, X, Y, size, size, 10); x.stroke();
  }
  if(q){
    const n = q.getModuleCount();
    const quiet = 3;
    const cell = Math.floor((size - 8) / (n + quiet*2));
    const total = cell * (n + quiet*2);
    const ox = Math.round(X + (size - total)/2) + quiet*cell;
    const oy = Math.round(Y + (size - total)/2) + quiet*cell;
    x.fillStyle = '#071c43';
    for(let r=0;r<n;r++) for(let c=0;c<n;c++){
      if(q.isDark(r, c)) x.fillRect(ox + c*cell, oy + r*cell, cell, cell);
    }
  }
  x.restore();
}
function hasContact(){
  return !!((el('ppName').value || '').trim() || (el('ppPhone').value || '').trim() || (el('ppEmail').value || '').trim());
}
async function saveVcf(){
  const v = buildVCard();
  const n = (el('ppName').value || '').trim().replace(/[\\/:*?"<>|]/g,'');
  const fname = (n || 'איש_קשר') + '.vcf';
  const blob = new Blob([v], {type:'text/vcard;charset=utf-8'});
  const f = new File([blob], fname, {type:'text/vcard'});
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if(mobile && navigator.canShare && navigator.canShare({files:[f]})){
    try{ await navigator.share({files:[f], title:'איש קשר'}); return; }catch(e){ if(e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fname;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
}

function render(){
  const cv = el('ppCanvas');
  if(PP.mode === 'profile'){ cv.width = 1080; cv.height = 1080; }
  else { cv.width = 1080; cv.height = 1350; }
  compose(cv);
  cv.classList.toggle('circle', PP.mode === 'profile' && PP.circle);
  el('ppCircleWrap').hidden = PP.mode !== 'profile';
  el('ppFields').hidden = PP.mode !== 'card';
  el('ppModeProfile').classList.toggle('on', PP.mode === 'profile');
  el('ppModeCard').classList.toggle('on', PP.mode === 'card');
  el('ppActions').hidden = !PP.img;
  const vcfBtn = el('ppVcf'); if(vcfBtn) vcfBtn.hidden = !(PP.mode === 'card' && hasContact());
  const zv = el('ppZoomVal'); if(zv) zv.textContent = Math.round(PP.zoom*100) + '%';
  const zs = el('ppZoom'); if(zs && document.activeElement !== zs) zs.value = Math.round(PP.zoom*100);
}

function outBlob(){
  const cv = el('ppCanvas');
  return new Promise(r=>cv.toBlob(r, 'image/png'));
}
function fileName(){
  const n = (el('ppName').value || '').trim().replace(/[\\/:*?"<>|]/g,'');
  return (PP.mode === 'card' ? 'כרטיס_פרופיל' : 'תמונת_פרופיל') + (n ? '_' + n : '') + '.png';
}
async function download(){
  const b = await outBlob();
  const f = new File([b], fileName(), {type:'image/png'});
  const iOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if(iOS && navigator.canShare && navigator.canShare({files:[f]})){
    try{ await navigator.share({files:[f]}); return; }catch(e){ if(e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(b);
  const a = document.createElement('a');
  a.href = url; a.download = fileName();
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
  if(iOS) setStatus('לשמירה באייפון: לוחצים על «שיתוף» ובוחרים «שמירת תמונה».', 'ok');
}
async function share(){
  const b = await outBlob();
  const f = new File([b], fileName(), {type:'image/png'});
  if(navigator.canShare && navigator.canShare({files:[f]})){
    try{ await navigator.share({files:[f], title:'תמונת פרופיל מקצועית'}); }catch(e){ if(e.name !== 'AbortError') download(); }
  }else{
    download();
  }
}

// tabs
function showTab(which){
  const welcome = el('welcome'), app = el('app');
  welcome.hidden = true; app.hidden = false;
  const prof = which === 'profile';
  el('powerArea').hidden = prof;
  el('profileArea').hidden = !prof;
  el('tabPower').classList.toggle('on', !prof);
  el('tabProfile').classList.toggle('on', prof);
  el('tabPower').setAttribute('aria-selected', String(!prof));
  el('tabProfile').setAttribute('aria-selected', String(prof));
  if(prof){
    const n = el('ppName');
    if(!n.value && typeof personName === 'string' && personName.trim()) n.value = personName.trim();
    render();
    window.scrollTo(0,0);
  }
}
window.showTab = showTab;
window.openProfileFromCard = function(){ showTab('profile'); };

function init(){
  PP.logo = el('ppLogo');
  PP.logoDark = new Image();
  PP.logoDark.onload = ()=>{ if(PP.img) render(); };
  PP.logoDark.src = './assets/iec_logo_official_2026_darkbg.png';
  el('tabPower').onclick = ()=>showTab('power');
  el('tabProfile').onclick = ()=>showTab('profile');
  ['ppFile','ppCam'].forEach(id=>el(id).addEventListener('change', e=>{ const f = e.target.files && e.target.files[0]; e.target.value=''; if(f) onFile(f); }));
  document.querySelectorAll('.pp-swatch').forEach(s=>{
    s.onclick = ()=>{
      PP.bg = s.dataset.bg;
      document.querySelectorAll('.pp-swatch').forEach(o=>o.classList.toggle('on', o===s));
      render();
    };
  });
  el('ppBgToggle').onclick = ()=>{ PP.replaceBg = !PP.replaceBg; updateBgToggle(); render(); };
  el('ppLight').onclick = ()=>{ PP.light = !PP.light; el('ppLight').classList.toggle('on', PP.light); el('ppLight').setAttribute('aria-pressed', String(PP.light)); render(); };
  el('ppZoom').oninput = e=>{ PP.zoom = Number(e.target.value)/100; render(); };
  el('ppModeProfile').onclick = ()=>{ PP.mode = 'profile'; render(); };
  el('ppModeCard').onclick = ()=>{ PP.mode = 'card'; render(); };
  el('ppCircle').onchange = e=>{ PP.circle = e.target.checked; render(); };
  ['ppName','ppRole','ppUnit','ppPhone','ppEmail','ppMotto'].forEach(id=>el(id).addEventListener('input', render));
  if(el('ppVcf')) el('ppVcf').onclick = saveVcf;
  el('ppDownload').onclick = download;
  el('ppShare').onclick = share;
  el('ppReset').onclick = ()=>{ PP.zoom=1; PP.ox=0; PP.oy=0; el('ppZoom').value=100; render(); };

  // zoom helpers: slider, +/- buttons and pinch all go through setZoom
  const ZOOM_MIN = 0.8, ZOOM_MAX = 3;
  function setZoom(z){
    z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
    PP.zoom = z;
    const zs = el('ppZoom');
    if(zs) zs.value = Math.round(z*100);
    const zv = el('ppZoomVal');
    if(zv) zv.textContent = Math.round(z*100) + '%';
    render();
  }
  PP.setZoom = setZoom;
  el('ppZoom').oninput = e=>{ setZoom(Number(e.target.value)/100); };
  if(el('ppZoomIn')) el('ppZoomIn').onclick = ()=>setZoom(Math.round(PP.zoom*100 + 15)/100);
  if(el('ppZoomOut')) el('ppZoomOut').onclick = ()=>setZoom(Math.round(PP.zoom*100 - 15)/100);
  el('ppReset').onclick = ()=>{ PP.ox=0; PP.oy=0; setZoom(1); };

  // drag to reposition (one finger) + pinch to zoom (two fingers)
  const cv = el('ppCanvas');
  const pts = new Map();
  let drag = null, pinch = null;
  const dist = ()=>{ const [a,b] = [...pts.values()]; return Math.hypot(a.x-b.x, a.y-b.y); };
  const mid = ()=>{ const [a,b] = [...pts.values()]; return {x:(a.x+b.x)/2, y:(a.y+b.y)/2}; };
  cv.addEventListener('pointerdown', e=>{
    if(!PP.img) return;
    try{ cv.setPointerCapture(e.pointerId); }catch(err){}
    pts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    if(pts.size === 1){
      drag = {x:e.clientX, y:e.clientY, ox:PP.ox, oy:PP.oy};
      pinch = null;
    }else if(pts.size === 2){
      drag = null;
      const m = mid();
      pinch = {d:dist(), zoom:PP.zoom, mx:m.x, my:m.y, ox:PP.ox, oy:PP.oy};
    }
  });
  cv.addEventListener('pointermove', e=>{
    if(!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, {x:e.clientX, y:e.clientY});
    const r = cv.getBoundingClientRect();
    if(pinch && pts.size >= 2){
      e.preventDefault();
      const d = dist();
      if(pinch.d > 0){
        const m = mid();
        PP.ox = pinch.ox + (m.x - pinch.mx)/r.width;
        PP.oy = pinch.oy + (m.y - pinch.my)/r.height;
        PP.ox = Math.max(-1.5, Math.min(1.5, PP.ox));
        PP.oy = Math.max(-1.5, Math.min(1.5, PP.oy));
        setZoom(pinch.zoom * d / pinch.d);
      }
      return;
    }
    if(!drag || pts.size !== 1) return;
    e.preventDefault();
    PP.ox = drag.ox + (e.clientX - drag.x)/r.width;
    PP.oy = drag.oy + (e.clientY - drag.y)/r.height;
    PP.ox = Math.max(-1.5, Math.min(1.5, PP.ox));
    PP.oy = Math.max(-1.5, Math.min(1.5, PP.oy));
    render();
  });
  const endPtr = e=>{
    pts.delete(e.pointerId);
    if(pts.size < 2) pinch = null;
    if(pts.size === 1){
      const [p] = [...pts.values()];
      drag = {x:p.x, y:p.y, ox:PP.ox, oy:PP.oy};
    }else if(pts.size === 0){
      drag = null;
    }
  };
  cv.addEventListener('pointerup', endPtr);
  cv.addEventListener('pointercancel', endPtr);
  cv.addEventListener('lostpointercapture', e=>{ if(pts.has(e.pointerId)) endPtr(e); });
  // Safari gesture events would otherwise zoom the whole page
  ['gesturestart','gesturechange'].forEach(t=>cv.addEventListener(t, e=>e.preventDefault()));

  updateBgToggle();
  render();
  // warm up the model in the background so the first photo is fast
  const warm = ()=>getSegmenter().catch(()=>{});
  if('requestIdleCallback' in window) requestIdleCallback(warm, {timeout:4000}); else setTimeout(warm, 2500);
}
if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
