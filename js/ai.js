"use strict";
/* Проявка · js/ai.js — ИИ: генеративная заливка, Google AI Studio, OpenRouter (вписать, отрисовать, расширить, арт-директор), SD Inpaint, «Правка словами». Файлы грузятся по порядку (см. index.html); общие переменные — глобальные. */
/* ============ generative fill, like Firefly: selection → (optional words) → 3 variants that fit light and colour ============
   The picture around the selection (with generous context) and the selection as a mask go to an inpainting model on the
   PC (ComfyUI + FLUX.1 Fill). Only the selected area comes back: a new layer with the selection as its mask. */
const GEN_DEF={ provider:'or', orKey:'', orModel:'google/gemini-nano-banana-2.1', orFillModel:'krea/k3-edit', orEraseModel:'google/gemini-nano-banana-2.1', orRes:'1K', orBase:'https://openrouter.ai', orVision:'google/gemini-2.5-flash', critDeep:false, sdUrl:'', sdPrompt:'', sdNeg:'(worst quality:2), (low quality:2), lowres, watermark, signature, blurry', sdDenoise:0.05, sdSteps:60, sdCfg:7, sdSampler:'Euler a', sdModel:'', falKey:'', falBase:'https://queue.fal.run', falModel:'fal-ai/flux-pro/v1/fill', gemKey:'', gemModel:'gemini-2.5-flash', ggModel:'gemini-nano-banana-2.1', gemBase:'https://generativelanguage.googleapis.com', url:'', unet:'flux1-fill-dev.safetensors', dtype:'fp8_e4m3fn', clipL:'clip_l.safetensors', t5:'t5xxl_fp8_e4m3fn.safetensors', vae:'ae.safetensors', steps:24, guidance:30 };
let genCfg=Object.assign({}, GEN_DEF); try{ Object.assign(genCfg, JSON.parse(localStorage.getItem('proyavka.gen')||'{}')); }catch(e){}
if (genCfg.provider==='comfy') genCfg.provider='or';
if (!genCfg.sdV2){ genCfg.sdDenoise=0.05; genCfg.sdV2=1; }
if (!genCfg.sdV3){ genCfg.sdSteps=60; genCfg.sdV3=1; } // as on her PC: 60 steps (A1111 runs steps × strength of them) // her SD habit: barely-there denoise, native resolution, one variant // the PC now goes through the SD bridge, ComfyUI is no longer offered
const genSave=()=>{ try{ localStorage.setItem('proyavka.gen', JSON.stringify(genCfg)); }catch(e){} };
// Nano Banana 2.1 (Oct 2026): half the price of NB2, and Google switches gemini-3.1-flash-image off on 29 Oct — move the old Nano Banana choices over once
const NB21='google/gemini-nano-banana-2.1';
const NB3='google/gemini-nano-banana-3'; // №203 Nano Banana 3 (8 Dec 2026): same price as 2.1, edits one object and keeps the rest of the scene
if (!genCfg.nb21 && /^google\/gemini-(2\.5|3\.1)-flash-image/.test(genCfg.orModel||'')){ genCfg.nbOld=genCfg.orModel; genCfg.orModel=NB21; genCfg.nb21=1; genSave(); setTimeout(()=>toast('Генерация переключена на Nano Banana 2.1 — вдвое дешевле прежней. Вернуть можно в ⚙ ИИ',5000),2500); }
else if (!genCfg.nb21){ genCfg.nb21=1; genSave(); }
// OpenRouter answer size: 1K ≈ 1 MP, 2K ≈ 4 MP, 4K ≈ 16 MP — the picture we send grows with it, so the detail is really there
const orK=(A,up,res)=>Math.min(Math.sqrt(orMP(res)/A), Math.max(1, Math.min(up, Math.sqrt(1.05e6/A)))); // never blow a piece up past ~1 MP just because the answer is 2K/4K
const orMP=res=>1.05e6*(edProv() && genCfg.provider!=='fal' ? ({'2K':4,'4K':16}[res||genCfg.orRes]||1) : 1);
/* picture-edit service for the instruction tools (generation, fit into the scene, sketch, expand, art director):
   OpenRouter or Google AI Studio directly. Each person brings their own key; it stays on this device. */
const hasKey=k=>!!String(genCfg[k]||'').trim();
function edProv(){ const p=genCfg.provider; if (p==='google' && hasKey('gemKey')) return 'google'; if (p==='or' && hasKey('orKey')) return 'or'; return hasKey('orKey') ? 'or' : hasKey('gemKey') ? 'google' : null; }
const edReady=()=>!!edProv();
const GG_NB21='gemini-nano-banana-2.1', GG_NB3='gemini-nano-banana-3';
let gen=null; // {layer, r, W, H, img, mask, variants:[canvas], idx, prompt, str, busy, abort}
const genBase=()=>String(genCfg.url||'').trim().replace(/\/+$/,'');
const genReady=()=> genCfg.fillPS ? true : genCfg.provider==='fal' ? hasKey('falKey') : genCfg.provider==='or' ? hasKey('orKey') : genCfg.provider==='google' ? hasKey('gemKey') : !!genBase();
const genCloud=()=> genCfg.provider==='fal' || genCfg.provider==='or' || genCfg.provider==='google';
const PROV_NAME={fal:'fal.ai', or:'OpenRouter', google:'Google AI Studio', comfy:'ComfyUI'};
/* OpenRouter: one account, many image models (Nano Banana, FLUX.2, Seedream, GPT image). They edit by instruction and
   have no mask input, so the area is painted magenta, the model repaints the piece, and only the masked part is taken back */
const OR_ASPECTS=[[1,1],[4,3],[3,4],[3,2],[2,3],[16,9],[9,16]];
async function orFill(P, words, n, force, model){
  // №139 «вписать» like Photoshop: the model sees what is under the selection (the picture itself + a black/white mask as the 2nd image),
  // so it builds on what is there (soft streaks stay streaks) instead of inventing a new scene into a magenta hole. Empty — «убрать» — keeps magenta.
  const model0 = edProv()==='or' ? model || (words ? genCfg.orFillModel : genCfg.orEraseModel) || genCfg.orModel : undefined;
  if (words && genCfg.fillSee!==false && force!=='magenta'){
    const ask2='Two images. Image 1 is the picture to edit. Image 2 is a black-and-white mask of the same frame: the white part marks the area to edit. '
      +'In image 1, inside the white area only, add: '+words+'. Build on what is already there — keep its existing shapes, soft gradients, colours and brightness range as the base and blend the new element into them; '
      +'match the light direction, colour temperature, contrast, softness, grain and depth of field of the surroundings, with no visible outline of the area. Do not add anything else. '
      +'Outside the white area, change nothing. Return only the edited image 1, full frame, same framing — never the mask.';
    return orRequest(P.img, ask2, n, {mask:P.mask, refs:[P.mask], model:model0, res:P.res});
  }
  const ask = words
    ? 'Edit this image. Inside the solid magenta area only, paint: '+words+'. It must fit the scene: same lighting direction and colour temperature, perspective, scale, grain, sharpness and depth of field. Whatever touches the edge of the magenta area must continue into it — shapes, light, gradients and background flow across the border, so the area has no visible outline; new things are attached to the scene, not pasted on top. Do not change anything outside the magenta area. No magenta may remain.'
    : 'Edit this image. Remove the solid magenta area and fill it with a seamless, natural continuation of the surrounding background: same textures, lighting, perspective, grain and depth of field, nothing new added. Do not change anything outside the magenta area. No magenta may remain.';
  // №133 generative fill has its own two models: with words — «fit in» (K3 Edit by default), empty — «remove»
  return orRequest(P.img, ask, n, {mask:P.mask, magenta:true, model:model0, res:P.res});
}
async function cloudFill(P, words, fluxPrompt, n, force, model){ return genCfg.provider==='fal' ? falFill(P, fluxPrompt, n) : orFill(P, words, n, force, model); }
/* №181 «Сравнить модели»: one press sends the same selection to several OpenRouter models at once, each variant is signed
   with its model and price — to find, on her own frames, who keeps the surroundings best (вписать) and who removes cleanest (убрать) */
// №203 Nano Banana 3 takes Seedream 5.5's seat: head-to-head with K3 and Banana 2.1 on her own frames
const CMP_FILL=['krea/k3-edit','google/gemini-nano-banana-3','google/gemini-nano-banana-2.1','openai/gpt-image-2.6-flare'];
const CMP_ERASE=['google/gemini-nano-banana-3','google/gemini-nano-banana-2.1','openai/gpt-image-2.6-flare','qwen/qwen-image-3-pro'];
const CMP_NAMES={'google/gemini-nano-banana-3':'Banana 3','krea/k3-edit':'K3 Edit','google/gemini-nano-banana-2.1':'Banana 2.1','bytedance-seed/seedream-5-5':'Seedream 5.5','openai/gpt-image-2.6-flare':'GPT Image 2.6','qwen/qwen-image-3-pro':'Qwen Image 3 Pro'};
const cmpName=id=>CMP_NAMES[id]||String(id||'').split('/').pop();
const cmpModels=words=>(words ? genCfg.cmpFill||CMP_FILL : genCfg.cmpErase||CMP_ERASE).slice();
const cmpOn=()=>!!genCfg.fillCompare && edProv()==='or' && genCfg.provider!=='fal';
function genAbort(g){ if (!g) return; try{ g.abort&&g.abort.abort(); }catch(e){} if (g.aborts) g.aborts.forEach(c=>{ try{ c.abort(); }catch(e){} }); }
async function orPing(){
  const base=genCfg.orBase.replace(/\/+$/,''), H={'Authorization':'Bearer '+genCfg.orKey.trim()};
  let r=await cloudFetch(base+'/api/v1/key',{headers:H, mode:'cors'}).catch(()=>{ throw new Error('нет связи с OpenRouter (VPN?)'); });
  if (r.status===404) r=await cloudFetch(base+'/api/v1/auth/key',{headers:H, mode:'cors'});
  if (r.status===401||r.status===403) throw new Error('ключ не подошёл');
  const j=await r.json().catch(()=>({})), d=j.data||{};
  const left = d.limit!=null ? ' · лимит ключа $'+(+d.limit).toFixed(2)+', потрачено $'+(+(d.usage||0)).toFixed(2) : '';
  return 'OpenRouter на связи'+left; }
async function orModels(){ // image-output models available to this account
  const base=genCfg.orBase.replace(/\/+$/,''); const j=await (await cloudFetch(base+'/api/v1/models?output_modalities=image',{mode:'cors'})).json();
  return (j.data||[]).filter(m=>{ const a=m.architecture||{}; return (a.output_modalities||[]).includes('image') && (a.input_modalities||['image']).includes('image'); }).map(m=>({id:m.id, name:m.name||m.id}));
}
const dataURL=(c,type,q)=>c.toDataURL(type,q);
/* ---- Google AI Studio (Gemini API) directly: same prices as on OpenRouter, without its 5.5% on top-ups ---- */
const ggBase=()=>(genCfg.gemBase||'https://generativelanguage.googleapis.com').replace(/\/+$/,'');
const ggUrl=(m, what)=>ggBase()+'/v1beta/models/'+m+':'+what+'?key='+encodeURIComponent(String(genCfg.gemKey||'').trim());
function ggErr(e){ const m=String(e&&e.message||e);
  if (/API key not valid|API_KEY_INVALID|PERMISSION_DENIED|ключ не подошёл/i.test(m)) return new Error('ключ Google не подошёл');
  if (/location is not supported|FAILED_PRECONDITION/i.test(m)) return new Error('Google не обслуживает эту страну — нужен VPN');
  if (/HTTP 429|RESOURCE_EXHAUSTED/i.test(m)) return new Error('лимит Google исчерпан (429) — проверь оплату в AI Studio');
  if (/billing|FREE_TIER|free tier/i.test(m)) return new Error('для картинок нужен платный уровень (Billing в AI Studio)');
  return e; }
async function ggPing(){
  const r=await cloudFetch(ggBase()+'/v1beta/models?pageSize=1000&key='+encodeURIComponent(String(genCfg.gemKey||'').trim()),{mode:'cors'}).catch(()=>{ throw new Error('нет связи с Google (VPN?)'); });
  const t=await r.text(); if (!r.ok) throw ggErr(new Error('HTTP '+r.status+' '+t.slice(0,200)));
  const j=JSON.parse(t||'{}'); ggModelsCache=(j.models||[]).filter(m=>/image|banana/i.test(m.name) && (m.supportedGenerationMethods||[]).includes('generateContent')).map(m=>({id:m.name.replace(/^models\//,''), name:(m.displayName||m.name.replace(/^models\//,''))}));
  return 'Google AI Studio на связи, ключ принят'; }
let ggModelsCache=null;
// NB 2.1 list price, $ per 1M tokens: input 1.5, text/thinking 7.5, image out 30 — an estimate, Google does not return the cost
const ggCost=(u,m)=> (m===GG_NB21||m===GG_NB3) && u ? ((u.promptTokenCount||0)*1.5 + (u.thoughtsTokenCount||0)*7.5 + (u.candidatesTokenCount||0)*30)/1e6 : 0;
async function ggImage(b){ // b: the OpenRouter-shaped body built in orRequest → {data:[{b64_json, media_type}], usage:{cost}}
  const parts=[{text:b.prompt}];
  for (const r of b.input_references||[]){ const u=r.image_url.url, i=u.indexOf(','); parts.push({inline_data:{mime_type:u.slice(5,u.indexOf(';')), data:u.slice(i+1)}}); }
  const m=b.gg_model||genCfg.ggModel||GG_NB21, cfg={responseModalities:['IMAGE'], imageConfig:{aspectRatio:b.aspect_ratio}}; if (b.resolution) cfg.imageConfig.imageSize=b.resolution;
  let j; try{ j=await (await netFetch(ggUrl(m,'generateContent'),{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({contents:[{role:'user', parts}], generationConfig:cfg})},180000)).json(); }
  catch(e){ throw ggErr(e); }
  const c=(j.candidates||[])[0], ps=((c&&c.content&&c.content.parts)||[]).filter(p=>!p.thought && (p.inlineData||p.inline_data));
  if (!ps.length){ const why=(j.promptFeedback&&j.promptFeedback.blockReason) || (c&&c.finishReason) || ''; throw new Error(why && why!=='STOP' ? 'Google отказался рисовать ('+why+')' : 'модель не вернула картинку'); }
  const p=ps[ps.length-1], d=p.inlineData||p.inline_data;
  return {data:[{b64_json:d.data, media_type:d.mimeType||d.mime_type||'image/png'}], usage:{cost:ggCost(j.usageMetadata, m)}}; }
const CRIT_MODELS={ fast:{or:'google/gemini-2.5-flash', gg:'gemini-2.5-flash', name:'Flash'}, deep:{or:'google/gemini-4-argon', gg:'gemini-4-argon', name:'Argon'} }; // art director: quick look / deep review
async function ggVision(text, imgURL, opt={}){ // a looking model (Gemini Flash) → plain text answer
  const i=imgURL.indexOf(','), body={contents:[{role:'user', parts:[{text},{inline_data:{mime_type:imgURL.slice(5,imgURL.indexOf(';')), data:imgURL.slice(i+1)}}]}], generationConfig:{temperature:opt.temperature??0.3}};
  if (opt.json) body.generationConfig.responseMimeType='application/json';
  let j; try{ j=await (await netFetch(ggUrl(opt.model||genCfg.gemModel||'gemini-2.5-flash','generateContent'),{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)},opt.ms||120000)).json(); }
  catch(e){ throw ggErr(e); }
  const c=(j.candidates||[])[0]; return ((c&&c.content&&c.content.parts)||[]).filter(p=>!p.thought).map(p=>p.text||'').join('').trim(); }
/* «облако через компьютер»: on the iPad at home the calls to OpenRouter / Google / fal go through the bridge on the PC,
   which goes out through the PC's VPN — so the iPad needs no VPN of its own. Keys only pass through her own computer.
   auto = iPad + bridge says it has a way out (net:true); pc = always when the bridge answers; direct = never. */
const CLOUD={via:null, at:0, host:''};
async function cloudViaPC(){ const m=genCfg.cloudVia||'auto'; if (m==='direct' || !sdBase()) return false; if (m==='auto' && IS_DESK) return false;
  if (CLOUD.via!==null && Date.now()-CLOUD.at<60000) return CLOUD.via;
  let j=null; try{ const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),2500); j=await (await fetch(sdBase()+'/bridge/ping',{signal:ctl.signal, cache:'no-store'})).json(); clearTimeout(T); }catch(e){}
  CLOUD.via = !!(j && j.ok && (m==='pc' || j.net)); CLOUD.at=Date.now(); CLOUD.host=j&&j.host||''; return CLOUD.via; }
async function cloudFetch(url, opt={}){
  const own=[sdBase(), clean(genCfg.sdUrl), clean(genCfg.sdRemote)].filter(Boolean).some(b=>String(url).indexOf(b)===0); // the bridge itself — never through itself
  if (own || !/^https?:\/\//i.test(url) || (opt.body instanceof FormData) || !(await cloudViaPC())) return fetch(url, opt);
  const hd={}, h=opt.headers||{}; if (typeof h.forEach==='function') h.forEach((v,k)=>{ hd[k]=v; }); else Object.assign(hd, h);
  const ph={'X-Proxy-Url':encodeURIComponent(url), 'X-Proxy-Method':(opt.method||'GET').toUpperCase(), 'X-Proxy-Headers':encodeURIComponent(JSON.stringify(hd))};
  if (opt.body!=null) ph['Content-Type']='application/x-proyavka-raw';
  let r; try{ r=await fetch(sdBase()+'/net/proxy', {method:'POST', headers:ph, body:opt.body==null?undefined:opt.body, signal:opt.signal, cache:'no-store'}); }
  catch(e){ if (e && e.name==='AbortError') throw e; CLOUD.via=false; CLOUD.at=Date.now(); return fetch(url, opt); } // the PC went to sleep — straight to the service
  if (r.headers.get('X-Proxy-Error')){ let m='нет связи'; try{ m=(await r.json()).error||m; }catch(e){} throw new TypeError(m+' (через компьютер)'); }
  return r; }
let netSess=null; // the panel whose Stop button aborts the current request (gen-fill or object move)
async function netFetch(url, opt={}, ms=30000){ // fetch with a timeout and Russian error words
  const ext=opt.signal, ss=ext ? null : (netSess||gen), ctl=new AbortController(), T=setTimeout(()=>ctl.abort(), ms); if (ss){ ss.abort=ctl; (ss.aborts||(ss.aborts=new Set())).add(ctl); }
  // №126: the caller's own stop signal and the timeout both work (before, the caller's signal replaced the timeout)
  if (ext){ if (ext.aborted) ctl.abort(); else ext.addEventListener('abort', ()=>ctl.abort(), {once:true}); }
  try{ const r=await cloudFetch(url, Object.assign({mode:'cors'}, opt, {signal:ctl.signal})); if (!r.ok){ const t=(await r.text().catch(()=>'')).slice(0,240); throw new Error(r.status===401||r.status===403 ? 'ключ не подошёл ('+r.status+')' : r.status===402||/balance|credit|quota/i.test(t) ? 'закончился баланс' : 'HTTP '+r.status+' '+t); } return r; }
  catch(e){ if (e.name==='AbortError') throw new Error((ss&&ss.cancelled)||(ext&&ext.aborted)?'cancel':'сервис не ответил'); if (/Load failed|Failed to fetch|NetworkError/i.test(e.message)) throw new Error('нет связи с сервисом (VPN?)'); throw e; }
  finally{ clearTimeout(T); if (ss && ss.aborts) ss.aborts.delete(ctl); } }
/* cloud: FLUX.1 Fill [pro] on fal.ai — the key lives only on this iPad (for colleagues later: a small proxy keeps keys) */
async function falFill(P, prompt, n){
  const base=genCfg.falBase.replace(/\/+$/,''), H={'Authorization':'Key '+genCfg.falKey.trim(), 'Content-Type':'application/json'};
  const body={prompt, image_url:dataURL(P.img,'image/jpeg',0.95), mask_url:dataURL(P.mask,'image/png'), num_images:n, output_format:'png', safety_tolerance:'5', sync_mode:true, enhance_prompt:/[а-яё]/i.test(prompt)};
  const q=await (await netFetch(base+'/'+genCfg.falModel, {method:'POST', headers:H, body:JSON.stringify(body)}, 90000)).json();
  const st=q.status_url || (base+'/'+genCfg.falModel+'/requests/'+q.request_id+'/status'), ru=q.response_url || (base+'/'+genCfg.falModel+'/requests/'+q.request_id), t0=Date.now();
  const g0=netSess||gen; while (true){ if (!g0 || g0.cancelled) throw new Error('cancel'); await new Promise(r=>setTimeout(r,1200));
    const s2=await (await netFetch(st,{headers:H},20000)).json(); if (s2.status==='COMPLETED') break;
    if (s2.status==='FAILED' || s2.error) throw new Error(String(s2.error||'сервис вернул ошибку').slice(0,200));
    if (Date.now()-t0>300000) throw new Error('слишком долго'); }
  const res=await (await netFetch(ru,{headers:H},90000)).json();
  if (!res.images || !res.images.length) throw new Error(res.detail ? JSON.stringify(res.detail).slice(0,200) : 'пустой ответ');
  const out=[]; for (const im of res.images){ const b=await (await fetch(im.url)).blob(); out.push(await createImageBitmap(b)); } return {bitmaps:out, nsfw:res.has_nsfw_concepts};
}
/* smart prompt: a vision model looks at the piece and the mask and writes an English prompt that matches the scene */
async function gemPrompt(P, words){
  const key=String(genCfg.gemKey||'').trim(); if (!key) return null;
  const ov=mk(P.W,P.H), ox2=ctx2(ov); ox2.drawImage(P.img,0,0); ox2.globalAlpha=0.55; const tint=mk(P.W,P.H), tx=ctx2(tint); tx.fillStyle='#ff00ff'; tx.fillRect(0,0,P.W,P.H); tx.globalCompositeOperation='destination-in'; tx.drawImage(P.mask,0,0); ox2.drawImage(tint,0,0);
  const b64=dataURL(ov,'image/jpeg',0.85).split(',')[1];
  const ask = 'You write prompts for an image inpainting model (FLUX Fill). The magenta area in the photo is the masked region to be generated. '
    + (words ? 'The artist wants there (her words, possibly Russian): "'+words+'". ' : 'The artist gave no words: the area must become a natural continuation of what surrounds it, as if any object there was removed. ')
    + 'Write ONE English prompt, at most 60 words, describing only what should appear in the masked area: subject, its scale and angle in this perspective, light direction and colour temperature as in the photo, materials, softness/focus matching the depth of field. No preamble, no quotes.';
  const url=genCfg.gemBase.replace(/\/+$/,'')+'/v1beta/models/'+genCfg.gemModel+':generateContent?key='+encodeURIComponent(key);
  const r=await (await netFetch(url,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({contents:[{parts:[{text:ask},{inline_data:{mime_type:'image/jpeg', data:b64}}]}], generationConfig:{temperature:0.4, maxOutputTokens:200}})},40000)).json();
  const t=r && r.candidates && r.candidates[0] && r.candidates[0].content && (r.candidates[0].content.parts||[]).map(p=>p.text||'').join('').trim();
  return t || null;
}
async function genFetch(path, opt={}, ms=20000){
  const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(), ms); if (gen) gen.abort=ctl;
  try{ const r=await fetch(genBase()+path, Object.assign({mode:'cors', signal:ctl.signal}, opt)); if (!r.ok) throw new Error('HTTP '+r.status+' '+(await r.text().catch(()=>'')).slice(0,160)); return r; }
  catch(e){ if (e.name==='AbortError') throw new Error(gen&&gen.cancelled?'cancel':'сервер не ответил'); if (/Load failed|Failed to fetch|NetworkError/i.test(e.message)) throw new Error('нет связи с компьютером'); throw e; }
  finally{ clearTimeout(T); }
}
async function genPing(){ const r=await genFetch('/system_stats',{},6000); const j=await r.json(); const d=(j.devices||[])[0]; return d ? d.name.replace(/^cuda:\d+\s*/,'')+' · '+Math.round((d.vram_free||0)/1073741824)+' из '+Math.round((d.vram_total||0)/1073741824)+' ГБ свободно' : 'на связи'; }
function genWorkflow(img, mask, prompt, seed, denoise){
  const c=genCfg;
  return {
    '1':{class_type:'LoadImage', inputs:{image:img}},
    '2':{class_type:'LoadImage', inputs:{image:mask}},
    '3':{class_type:'ImageToMask', inputs:{image:['2',0], channel:'red'}},
    '4':{class_type:'UNETLoader', inputs:{unet_name:c.unet, weight_dtype:c.dtype}},
    '5':{class_type:'DualCLIPLoader', inputs:{clip_name1:c.clipL, clip_name2:c.t5, type:'flux'}},
    '6':{class_type:'VAELoader', inputs:{vae_name:c.vae}},
    '7': /[а-яё]/i.test(prompt) && c.translate!==false  // Russian words: translated on the PC (Argos Translate node, works offline)
      ? {class_type:'ArgosTranslateCLIPTextEncodeNode', inputs:{from_translate:'russian', to_translate:'english', text:prompt, clip:['5',0]}}
      : {class_type:'CLIPTextEncode', inputs:{text:prompt, clip:['5',0]}},
    '8':{class_type:'FluxGuidance', inputs:{conditioning:['7',0], guidance:c.guidance}},
    '9':{class_type:'ConditioningZeroOut', inputs:{conditioning:['7',0]}},
    '10':{class_type:'InpaintModelConditioning', inputs:{positive:['8',0], negative:['9',0], vae:['6',0], pixels:['1',0], mask:['3',0], noise_mask:true}},
    '11':{class_type:'DifferentialDiffusion', inputs:{model:['4',0]}},
    '12':{class_type:'KSampler', inputs:{model:['11',0], positive:['10',0], negative:['10',1], latent_image:['10',2], seed, steps:c.steps, cfg:1, sampler_name:'euler', scheduler:'normal', denoise}},
    '13':{class_type:'VAEDecode', inputs:{samples:['12',0], vae:['6',0]}},
    '14':{class_type:'SaveImage', inputs:{images:['13',0], filename_prefix:'proyavka_fill'}} };
}
async function genUpload(canvas, name){ const blob=await toBlob(canvas,'image/png'), fd=new FormData(); fd.append('image', blob, name); fd.append('overwrite','true'); fd.append('type','input');
  const j=await (await genFetch('/upload/image',{method:'POST', body:fd},60000)).json(); return j.subfolder ? j.subfolder+'/'+j.name : j.name; }
async function genRunOne(img, mask, prompt, seed, denoise){
  const cid='proyavka-'+Math.random().toString(36).slice(2);
  const q=await (await genFetch('/prompt',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({prompt:genWorkflow(img,mask,prompt,seed,denoise), client_id:cid})},30000)).json();
  if (q.error || q.node_errors && Object.keys(q.node_errors).length) throw new Error(genNodeError(q));
  const id=q.prompt_id, t0=Date.now();
  const g0=gen; while (true){ if (!g0 || g0.cancelled) throw new Error('cancel');
    await new Promise(r=>setTimeout(r,900));
    const h=await (await genFetch('/history/'+id,{},15000)).json(), e=h[id];
    if (e){ if (e.status && e.status.status_str==='error'){ const m=(e.status.messages||[]).find(x=>x[0]==='execution_error'); throw new Error(m ? (m[1].exception_message||'ошибка на сервере').slice(0,200) : 'ошибка на сервере'); }
      const out=Object.values(e.outputs||{}).find(o=>o.images&&o.images.length); if (out){ const im=out.images[0];
        const b=await (await genFetch('/view?'+new URLSearchParams({filename:im.filename, subfolder:im.subfolder||'', type:im.type||'output'}),{},60000)).blob(); return await createImageBitmap(b); } }
    if (Date.now()-t0>600000) throw new Error('слишком долго'); }
}
function genNodeError(q){ try{ const e=q.error||{}, ne=Object.values(q.node_errors||{})[0]; const m=ne && ne.errors && ne.errors[0];
  const t=(m ? (m.details||m.message) : (e.message||'')) || 'сервер отклонил задачу'; const J=JSON.stringify(q); if (/ArgosTranslate/.test(J) && /not found|does not exist|invalid prompt/i.test(J)) return 'на компьютере нет узла перевода — пиши по-английски или поставь AlekPet nodes'; return /not in|value_not_in_list/i.test(J) ? 'на компьютере нет нужной модели: '+t : t; }catch(_){ return 'сервер отклонил задачу'; } }

function genOpen(backend){
  if (!doc || !sel){ toast('Сначала выдели область'); return; } if (!settle()) return; if (!sel){ toast('Сначала выдели область'); return; } if (filt||harm||dep||mblur||edge){ toast('Сначала закрой открытую панель'); return; }
  gen={ prompt:'', str:1, variants:[], idx:-1, layer:null, backend: backend==='sd' ? 'sd' : 'cloud' };
  if (gen.backend==='sd') Object.assign(gen, { prompt:genCfg.sdPrompt, neg:genCfg.sdNeg, str:genCfg.sdDenoise, steps:genCfg.sdSteps, model:genCfg.sdModel });
  const gb=$('#genbar'); gb.classList.toggle('ctx', gen.backend!=='sd'); gb.classList.remove('at','gcard'); gb.style.left=gb.style.top='';
  if (gen.backend!=='sd'){ gen.box=selBBox(); gen.editing=true; }
  genBuild(); gb.hidden=false; updateSelBar(); placeCtxBars();
  if (gen.backend!=='sd' && IS_DESK) setTimeout(()=>{ const i=$('#genPrompt'); if (i) i.focus(); }, 30);
}
function genBuild(){
  const g=gen, box=$('#genbar'); if(!g) return; if (g.backend==='sd') return sdBuild(); return genBuildCtx();
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Генеративная заливка <span></span>';
  head.lastChild.textContent = !genReady() ? (genCloud() ? 'нужен ключ '+PROV_NAME[genCfg.provider]+' — кнопка ⚙' : 'нужен адрес компьютера — кнопка ⚙') : g.busy ? g.busy : g.variants.length ? 'выбери вариант или попроси ещё' : 'пусто — заполнит по смыслу; или пара слов: «розы на переднем плане»'; box.append(head);
  const pr=document.createElement('div'); pr.className='er'; pr.innerHTML='<label>Что там</label><input type="text" id="genPrompt" autocomplete="off" spellcheck="false" placeholder="можно оставить пустым"><span></span>';
  const inp=pr.querySelector('input'); inp.value=g.prompt; inp.style.cssText='grid-column:2 / span 2;height:36px;border-radius:12px;border:1px solid var(--line);background:var(--field);padding:0 12px;color:var(--fg)';
  inp.oninput=()=>{ g.prompt=inp.value; }; inp.onkeydown=e=>{ if(e.key==='Enter'){ inp.blur(); genGo(); } }; box.append(pr);
  if (!genCloud()){ const sr=document.createElement('div'); sr.className='er'; sr.innerHTML='<label>Сила изменения</label><div></div><span class="v"></span>'; const v=sr.lastChild, show=()=>v.textContent=Math.round(g.str*100)+'%'; show();
    hslider(sr.children[1],{min:0.2,max:1,get:()=>g.str,set:x=>{ g.str=x; show(); }}); box.append(sr); }
  const hint=document.createElement('div'); hint.className='gh';
  hint.textContent = genCfg.provider==='google' ? 'Google AI Studio · '+(genCfg.ggModel||GG_NB21)+': можно писать по-русски. Модель перерисовывает кусок, а обратно берётся только выделенное.' : genCfg.provider==='or' ? 'OpenRouter · '+genCfg.orModel.split('/').pop()+': можно писать по-русски. Модель перерисовывает кусок, а обратно берётся только выделенное.' : genCfg.provider==='fal' ? (g.used ? 'Подсказка для модели: '+g.used : 'FLUX Fill через интернет: ~$0.05 за вариант. '+(genCfg.gemKey ? 'Gemini посмотрит на кадр и напишет подсказку сам.' : 'Слова лучше по-английски; с ключом Gemini можно по-русски.'))
    : '100% — новое содержимое (убрать, дорисовать). 35–55% — перегенерировать, сохранив форму (кожа, ткань).';
  box.append(hint);
  if (g.variants.length){ const vr=document.createElement('div'); vr.className='gvars';
    g.variants.forEach((c,i)=>{ const b=document.createElement('button'); b.className='gvar'+(i===g.idx?' on':''); const t=mk(96,Math.max(1,Math.round(96*c.height/c.width))); ctx2(t).drawImage(c,0,0,t.width,t.height); b.append(t); b.onclick=()=>genPick(i); vr.append(b); });
    box.append(vr); }
  const foot=document.createElement('div'); foot.className='eb';
  const st=document.createElement('button'); st.textContent='⚙'; st.title='Настройки генерации'; st.onclick=genSettings;
  const sp=document.createElement('span'); sp.style.flex='1';
  const cancel=document.createElement('button'); cancel.textContent= g.busy ? 'Остановить' : 'Отмена'; cancel.onclick= g.busy ? ()=>{ g.cancelled=true; if(g.abort) g.abort.abort(); } : genCancel;
  foot.append(st, sp, cancel);
  if (!g.busy){ const go=document.createElement('button'); go.className= g.variants.length ? 'alt' : 'pri'; go.textContent= g.variants.length ? '↻ Ещё вариант' : 'Сгенерировать'; go.onclick=genGo; foot.append(go);
    if (g.variants.length){ const ok=document.createElement('button'); ok.className='pri'; ok.textContent='✓ Оставить слой'; ok.onclick=genDone; foot.append(ok); } }
  box.append(foot);
}
/* №189 the fill card under the selection (was one row №133): engine switch Фотошоп / Облако, the prompt always in view,
   variants as tiles (click — on the canvas), placeholders while it works, «✓ Оставить слой». ← → flip variants on the PC. */
function genThumb(g, i){ const c=g.variants[i]; if (!c) return null; g.th=g.th||[]; if (g.th[i] && g.th[i].src===c) return g.th[i];
  const s=Math.min(1, 240/Math.max(c.width,c.height)), t=mk(Math.max(1,Math.round(c.width*s)), Math.max(1,Math.round(c.height*s))), x=ctx2(t); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,t.width,t.height); t.src=c; g.th[i]=t; return t; }
/* №189 two looks of one bar (her choice 07.12 — «смесь»): a row under the selection (default) and the card with big tiles;
   ⤢ / ⤡ switches, the choice is remembered */
const genCardOn=()=>lsGet('proyavka.genCard')==='1';
function genCardToggle(){ lsSet('proyavka.genCard', genCardOn()?'0':'1'); genBuild(); }
function genEngineBtn(g, cls){ const ps=!!genCfg.fillPS, b=document.createElement('button'); b.id='genPS'; b.className=cls||'';
  b.textContent= ps ? 'Фотошоп' : 'Облако'; b.title=(ps ? 'Сейчас: родная генеративная заливка Фотошопа на ПК (3 варианта, кредиты Adobe)' : 'Сейчас: облачные модели')+' · нажми — переключить на '+(ps?'облако':'Фотошоп');
  b.disabled=!!g.busy; b.onclick=()=>{ if (g.busy) return; psFillToggle(); genBuild(); }; return b; }
function genMain(g, n, ps, words, lastW){ const go=()=>{ if (g.busy) return; g.editing=false; genGo(); }, b=document.createElement('button'); b.id='genGoBtn';
  const again=n && words===lastW; b.textContent= again ? (ps?'↻ Ещё 3':'↻ Ещё') : '✦ Создать'; b.className= again ? 'alt' : 'pri';
  b.title= again ? 'Ещё варианты с тем же промптом' : 'Пусто — убрать выделенное; слова — вписать новое'; b.onclick=go; return b; }
function genInput(g, n, lastW, main){ const ps=!!genCfg.fillPS, inp=document.createElement('input'); inp.type='text'; inp.id='genPrompt'; inp.autocomplete='off'; inp.spellcheck=false; inp.value=g.prompt;
  inp.placeholder='Пусто — убрать, или что вписать';
  inp.oninput=()=>{ g.prompt=inp.value; if (main && !g.busy && n){ const again=inp.value.trim()===lastW; main.textContent= again ? (ps?'↻ Ещё 3':'↻ Ещё') : '✦ Создать'; main.className= again ? 'alt' : 'pri'; } };
  inp.onkeydown=e=>{ e.stopPropagation(); if (e.key==='Enter'){ e.preventDefault(); inp.blur(); if (!g.busy){ g.editing=false; genGo(); } } else if (e.key==='Escape'){ e.preventDefault(); inp.blur(); if (!n && !g.busy) genCancel(); } };
  return inp; }
function genBuildCtx(){
  const g=gen, box=$('#genbar'); box.textContent=''; box.classList.toggle('gcard', genCardOn());
  if (!genCardOn()) return genBuildRow();
  const el=(tag,cls,txt)=>{ const e=document.createElement(tag); if (cls) e.className=cls; if (txt!=null) e.textContent=txt; return e; };
  const btn=(t,fn,cls,title)=>{ const b=el('button',cls,t); if (title) b.title=title; b.onclick=fn; return b; };
  const n=g.variants.length, ps=!!genCfg.fillPS, words=String(g.prompt||'').trim();
  const lastW = n ? String((g.vWords&&g.vWords[n-1]!=null) ? g.vWords[n-1] : '').trim() : null;
  const go=()=>{ if (g.busy) return; g.editing=false; genGo(); };
  const hd=el('div','gch'); hd.append(el('span','gct','✦ Генеративная заливка'));
  const seg=el('div','gseg'); const sb=(t,on,title)=>{ const b=btn(t,()=>{ if (on || g.busy) return; psFillToggle(); genBuild(); },on?'on':'',title); b.disabled=!!g.busy && !on; seg.append(b); };
  sb('Фотошоп', ps, 'Родная генеративная заливка Фотошопа на ПК, 3 варианта, кредиты Adobe. Фотошоп должен быть включён в пульте');
  sb('Облако', !ps, edProv()==='or' ? 'OpenRouter · вписать: '+cmpName(genCfg.orFillModel)+' · убрать: '+cmpName(genCfg.orEraseModel) : 'Облачные модели (⚙)');
  seg.firstChild.id='genPS';
  hd.append(seg, btn('⋯',e=>genMore(e.currentTarget),'ib gmore','Модели и настройки'), btn('⤡',genCardToggle,'ib gmore','Свернуть в строку')); box.append(hd);
  const pr=el('div','gcp'), main = g.busy ? btn('Остановить',()=>{ g.cancelled=true; genAbort(g); },'','Остановить генерацию') : genMain(g, n, ps, words, lastW);
  pr.append(genInput(g, n, lastW, g.busy?null:main), main); box.append(pr);
  // tiles: variants, placeholders while working, «＋ ещё»
  const pend = g.busy ? Math.max(0, (g.expect||1) - (n-(g.from||0))) : 0;
  if (n || pend){ const tl=el('div','gtiles');
    g.variants.forEach((c,i)=>{ const b=el('button','gtile'+(i===g.idx?' on':'')); b.append(genThumb(g,i)); b.append(el('span','gn',String(i+1)));
      const vm=g.vModel&&g.vModel[i], vc=g.vCost&&g.vCost[i]; if (vm && vm!=='Фотошоп') b.append(el('span','gm',cmpName(vm)+(vc?' · $'+vc.toFixed(3):'')));
      b.title='Вариант '+(i+1)+((g.vWords&&g.vWords[i]) ? ' · '+g.vWords[i] : ''); b.onclick=()=>genPick(i); tl.append(b); });
    for (let k=0;k<pend;k++) tl.append(el('div','gtile wait'));
    if (!g.busy) tl.append(btn(ps?'＋ ещё 3':'＋ ещё',go,'gtile add', words===lastW ? 'Ещё варианты с тем же промптом' : 'Создать с новым промптом'));
    box.append(tl); requestAnimationFrame(()=>{ const on=tl.querySelector('.gtile.on'); if (on && on.scrollIntoView && tl.scrollHeight>tl.clientHeight) on.scrollIntoView({block:'nearest'}); }); }
  // foot: status, Отмена, ✓
  const ft=el('div','gcf'), st=el('span','gst'+(g.busy?' busy':''));
  if (g.busy) st.textContent=g.busy;
  else if (!ps && !genReady()){ st.textContent='нужен ключ '+(PROV_NAME[genCfg.provider]||'OpenRouter'); ft.append(st, btn('⚙ Настройки',genSettings)); }
  else if (n){ const vm=g.vModel&&g.vModel[g.idx]; st.textContent='Вариант '+(g.idx+1)+' из '+n+(IS_DESK && n>1?' · ← → листать':''); st.title=vm==='Фотошоп'?'Сделано Фотошопом':vm?cmpName(vm):''; }
  else st.textContent= ps ? 'Фотошоп на ПК · пусто — убрать, слова — вписать' : 'Пусто — убрать и дорисовать фон, слова — вписать новое';
  if (!st.parentNode) ft.append(st);
  ft.append(btn('Отмена',genCancel,'','Убрать заливку'));
  if (n && !g.busy) ft.append(btn('✓ Оставить слой',genDone,'pri','Оставить выбранный вариант слоем с маской'));
  box.append(ft);
  placeCtxBars();
}
function genBuildRow(){
  const g=gen, box=$('#genbar');
  const B=(t,fn,cls,title)=>{ const b=document.createElement('button'); b.textContent=t; if (cls) b.className=cls; if (title) b.title=title; b.onclick=fn; box.append(b); return b; };
  const T=(t,cls)=>{ const s=document.createElement('span'); s.className=cls; s.textContent=t; box.append(s); return s; };
  const sep=()=>T('','fsep'), n=g.variants.length, ps=!!genCfg.fillPS, words=String(g.prompt||'').trim();
  const lastW = n ? String((g.vWords&&g.vWords[n-1]!=null) ? g.vWords[n-1] : '').trim() : null;
  B('⤢',genCardToggle,'ib','Раскрыть: крупные варианты плиткой');
  if (!ps && !genReady()){ box.append(genEngineBtn(g,'geng')); T('нужен ключ '+(PROV_NAME[genCfg.provider]||'OpenRouter'),'cnt'); B('⚙ Настройки',genSettings); B('✕',genCancel,'ib','Отмена'); placeCtxBars(); return; }
  box.append(genEngineBtn(g,'geng'));
  const main = g.busy ? null : genMain(g, n, ps, words, lastW);
  box.append(genInput(g, n, lastW, main));
  const minis=(k0)=>{ const pend = g.busy ? Math.max(0, (g.expect||1) - (n-(g.from||0))) : 0; if (n+pend>4 || (g.vModel||[]).some(m=>m && m!=='Фотошоп') || innerWidth<900 && n+pend>3) return; // compare: the model name goes by the counter instead
    g.variants.forEach((c,i)=>{ const b=document.createElement('button'); b.className='gmini'+(i===g.idx?' on':''); b.append(genThumb(g,i)); b.title='Вариант '+(i+1); b.onclick=()=>genPick(i); box.append(b); });
    for (let k=0;k<pend;k++){ const d=document.createElement('span'); d.className='gmini wait'; box.append(d); } };
  if (g.busy){ sep(); minis(); T(g.busy,'busy'); B('Остановить',()=>{ g.cancelled=true; genAbort(g); }); placeCtxBars(); return; }
  if (n){ sep(); B('‹',()=>genPick((g.idx-1+n)%n),'ib','Предыдущий вариант'); minis();
    const vm=g.vModel&&g.vModel[g.idx], vc=g.vCost&&g.vCost[g.idx];
    T((g.idx+1)+' / '+n+(vm && vm!=='Фотошоп' ? ' · '+cmpName(vm)+(vc ? ' · $'+vc.toFixed(3) : '') : ''),'cnt'); B('›',()=>genPick((g.idx+1)%n),'ib','Следующий вариант'); sep();
    box.append(main); B('✓',genDone,'ib pri','Оставить слой'); B('✕',genCancel,'ib','Отмена'); }
  else { box.append(main); B('✕',genCancel,'ib','Отмена'); }
  B('⋯',e=>genMore(e.currentTarget),'ib','Модели и настройки');
  placeCtxBars();
}
/* ← → flip the variants (PC), Enter keeps the layer — only while the prompt field is not in focus */
addEventListener('keydown', e=>{ const g=typeof gen!=='undefined' ? gen : null; if (!g || g.backend==='sd' || $('#genbar').hidden) return;
  const a=document.activeElement; if (a && (a.tagName==='INPUT' || a.tagName==='TEXTAREA' || a.isContentEditable)) return;
  const n=g.variants.length; if (!n) return;
  if ((e.key==='ArrowLeft' || e.key==='ArrowRight') && !e.ctrlKey && !e.metaKey && !e.altKey){ e.preventDefault(); e.stopImmediatePropagation(); genPick((g.idx+(e.key==='ArrowRight'?1:-1)+n)%n); }
}, true);
function genMore(btn){
  const m=$('#lyCtx'); m.textContent=''; const nm=id=>String(id||'').split('/').pop();
  const H=t=>{ const d=document.createElement('div'); d.className='aih'; d.textContent=t; m.append(d); };
  const or=edProv()==='or' && !genCfg.fillPS;
  if (genCfg.fillPS) H('Фотошоп на ПК · модель как в последней ручной заливке'); else
  H(or ? 'Вписать: '+nm(genCfg.orFillModel)+' · Убрать: '+nm(genCfg.orEraseModel) : PROV_NAME[genCfg.provider]+' · '+nm(genCfg.provider==='google'?genCfg.ggModel:genCfg.falModel));
  if (gen && gen.cost) H('Потрачено на эту заливку: $'+gen.cost.toFixed(3));
  if (or){ const t=document.createElement('button'), on=genCfg.fillSee!==false; // №139 «вписать»: the model sees what is under the selection, or a magenta hole (as before)
    t.id='genSee'; t.innerHTML='<span>'+(on?'✓ ':'')+'Вписать: модель видит, что под выделением</span><small>'+(on?'строит на том, что там есть':'выключено — дыра пурпуром, рисует с нуля')+'</small>';
    t.onclick=()=>{ genCfg.fillSee=!on; genSave(); m.hidden=true; toast(genCfg.fillSee!==false?'Вписать: модель видит, что под выделением':'Вписать: выделение закрашивается, модель рисует с нуля',2200); }; m.append(t);
    const c=document.createElement('button'), con=!!genCfg.fillCompare; // №181
    c.id='genCmp'; c.innerHTML='<span>'+(con?'✓ ':'')+'Сравнить модели</span><small></small>';
    c.lastChild.textContent='одно нажатие — сразу 4: вписать — '+cmpModels('x').map(cmpName).join(', ')+'; убрать — '+cmpModels('').map(cmpName).join(', ');
    c.onclick=()=>{ genCfg.fillCompare=!con; genSave(); m.hidden=true; toast(genCfg.fillCompare?'Сравнение включено: каждое нажатие — 4 модели, подпись у счётчика':'Сравнение выключено: одна модель на нажатие',2600); }; m.append(c); }
  { const t=document.createElement('button'), on=glWanted(); t.id='genLog'; // №236
    t.innerHTML='<span>'+(on?'✓ ':'')+'Журнал гензаливки</span><small>'+(on?(BR.genlog|0?'пишется на ПК: промпт, кусок, варианты, что выбрала':'включён, но мост на ПК его пока не знает'):'выключен — прогоны не записываются')+'</small>';
    t.onclick=()=>{ try{ localStorage.setItem('kadr.genlog', on?'0':'1'); }catch(_){} m.hidden=true; toast(on?'Журнал гензаливки выключен':'Журнал гензаливки включён — всё пишется только на ПК',2400); }; m.append(t); }
  const b=document.createElement('button'); b.innerHTML='<span>Настройки генерации…</span><small>модели, ключ</small>'; b.onclick=()=>{ m.hidden=true; genSettings(); }; m.append(b);
  closePops('lyCtx'); m.hidden=false; const r=btn.getBoundingClientRect(), mr=m.getBoundingClientRect();
  m.style.left=Math.max(8,Math.min(r.right-mr.width, innerWidth-mr.width-8))+'px'; m.style.top=(r.bottom+mr.height+8>innerHeight ? Math.max(8,r.top-mr.height-6) : r.bottom+6)+'px';
}
function genPrep(){ // crop with context, size for the model (~1 MP, multiples of 16), mask white = to fill
  const b=sel.box&&sel.box.w ? sel.box : selBBox(); if (!b || !b.w) throw new Error('пустое выделение');
  const pad=Math.max(48, Math.round(Math.max(b.w,b.h)*0.4)), r=clipRect(b.x-pad, b.y-pad, b.w+2*pad, b.h+2*pad);
  // №136 resolution «auto»: a piece bigger than ~1.25 MP goes at 2K, so it comes back in its own size, not stretched up from 1 MP (that was the «мыло»)
  const res = (genCfg.orRes||'1K')!=='1K' ? genCfg.orRes : (r.w*r.h>1.25e6 ? '2K' : '1K');
  const k=orK(r.w*r.h, 3, res);
  const W=Math.max(64,Math.round(r.w*k/16)*16), H=Math.max(64,Math.round(r.h*k/16)*16);
  const img=mk(W,H), ix=ctx2(img); ix.fillStyle='#fff'; ix.fillRect(0,0,W,H); ix.imageSmoothingQuality='high'; ix.drawImage(compositeRegion(r,W,H),0,0);
  const sm=mk(W,H), sx=ctx2(sm); sx.imageSmoothingQuality='high'; sx.drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,W,H);
  const mask=mk(W,H), mx=ctx2(mask); mx.fillStyle='#000'; mx.fillRect(0,0,W,H);
  const wm=mk(W,H), wx=ctx2(wm); wx.fillStyle='#fff'; wx.fillRect(0,0,W,H); wx.globalCompositeOperation='destination-in'; wx.drawImage(sm,0,0);
  const g=Math.max(2, Math.round(Math.max(W,H)*0.012)); // grow a little so the seam is generated too
  for (let a=0;a<8;a++){ mx.drawImage(wm, Math.round(Math.cos(a*Math.PI/4)*g), Math.round(Math.sin(a*Math.PI/4)*g)); } mx.drawImage(wm,0,0);
  // №135 for fitting the answer in: the untouched picture at full size, the selection cut to the piece, how far the model may repaint past it
  const orig=compositeRegion(r, r.w, r.h), selC=mk(r.w,r.h); ctx2(selC).drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,r.w,r.h);
  return {r, W, H, img, mask, orig, selC, grow:g*r.w/W, res};
}
/* №135 fit the model's answer into the frame, like Photoshop's generative fill does:
   1) line it up with the picture (models nudge and zoom a little) — by the untouched picture around the selection;
   2) carry the colour and brightness of the surroundings across the seam: the difference between the picture and the answer
      in a band just outside the repainted area is spread smoothly inward (push-pull) and added — the new thing keeps its own
      light inside, but meets the background with no step at the edge. */
function genFit(P, c){
  const w=P.r.w, h=P.r.h; if (w<16||h<16) return {c};
  const S=Math.min(1, 384/Math.max(w,h)), sw=Math.max(8,Math.round(w*S)), sh=Math.max(8,Math.round(h*S)), N=sw*sh;
  const px=cv=>{ const t=mk(sw,sh), x=ctx2(t,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(cv,0,0,sw,sh); return x.getImageData(0,0,sw,sh).data; };
  const zone=rad=>{ const t=mk(sw,sh), x=ctx2(t,{willReadFrequently:true}); x.imageSmoothingQuality='high';
    if (rad>0) for (const f of [0.35,0.7,1]) for (let a=0;a<16;a++) x.drawImage(P.selC, Math.cos(a*Math.PI/8)*rad*f, Math.sin(a*Math.PI/8)*rad*f, sw, sh);
    x.drawImage(P.selC,0,0,sw,sh); const d=x.getImageData(0,0,sw,sh).data, o=new Uint8Array(N); for (let i=0;i<N;i++) o[i]=d[4*i+3]>16?1:0; return o; };
  const gS=Math.max(1.5, P.grow*S*1.3), band=Math.max(4, Math.round(Math.max(sw,sh)*0.05));
  const M1=zone(gS), M2=zone(gS+band); let nRing=0, nOut=0; for (let i=0;i<N;i++){ if (M2[i]&&!M1[i]) nRing++; if (!M1[i]) nOut++; }
  if (nRing<30) return {c}; // the selection takes the whole piece — nothing to match against
  const O=px(P.orig), gray=d=>{ const a=new Float32Array(N); for (let i=0;i<N;i++) a[i]=d[4*i]*.3+d[4*i+1]*.59+d[4*i+2]*.11; return a; };
  // 1) line up: small shift and scale, judged only on the picture outside the repainted area
  let out=c, moved=null;
  if (nOut>200){ const A=gray(O), B=gray(px(c)), cx=sw/2, cy=sh/2, st=Math.max(1, Math.round(Math.sqrt(nOut/6000)));
    let mA=0,k0=0; for (let y=0;y<sh;y+=st) for (let x=0;x<sw;x+=st){ const i=y*sw+x; if (!M1[i]){ mA+=A[i]; k0++; } } mA/=Math.max(1,k0);
    const err=(s,dx,dy)=>{ let e=0, m=0, k=0; const va=[], vb=[];
      for (let y=0;y<sh;y+=st) for (let x=0;x<sw;x+=st){ const i=y*sw+x; if (M1[i]) continue; const bx=Math.round((x-cx-dx)/s+cx), by=Math.round((y-cy-dy)/s+cy); if (bx<0||by<0||bx>=sw||by>=sh) continue; va.push(A[i]); vb.push(B[by*sw+bx]); m+=B[by*sw+bx]; k++; }
      if (k<60) return 1e18; m/=k; for (let j=0;j<k;j++){ const q=(va[j]-mA)-(vb[j]-m); e+=q*q; } return e/k; };
    const e0=err(1,0,0), R=Math.max(2, Math.round(Math.max(sw,sh)*0.025)); let best={s:1,dx:0,dy:0,e:e0};
    for (const s of [0.97,0.985,1,1.015,1.03]) for (let dy=-R;dy<=R;dy+=2) for (let dx=-R;dx<=R;dx+=2){ const v=err(s,dx,dy); if (v<best.e) best={s,dx,dy,e:v}; }
    const b0=best; for (const s of [b0.s-0.007,b0.s,b0.s+0.007]) for (let dy=b0.dy-1;dy<=b0.dy+1;dy++) for (let dx=b0.dx-1;dx<=b0.dx+1;dx++){ const v=err(s,dx,dy); if (v<best.e) best={s,dx,dy,e:v}; }
    if ((best.dx||best.dy||best.s!==1) && best.e < e0*0.8 && e0>4){ // only when it is clearly better — on a flat background any shift «fits»
      out=mk(w,h); const x=ctx2(out), k=w/sw; x.imageSmoothingQuality='high'; x.drawImage(c,0,0); // №137 under the shifted answer — the unshifted one, so no empty strip at the frame edge
      x.setTransform(best.s,0,0,best.s, w/2*(1-best.s)+best.dx*k, h/2*(1-best.s)+best.dy*k); x.drawImage(c,0,0);
      moved={dx:Math.round(best.dx*k), dy:Math.round(best.dy*k), s:best.s}; } }
  // 1b) №140 the model regraded the whole piece (K3 Edit gives it a cold cyan cast): one colour transform (3×3 + offset),
  //     fitted on everything outside the repainted area, is applied to the whole answer — so the new part comes in the frame's colour,
  //     not only its edge. Taken only when it clearly helps and looks like a grade, not a different picture.
  let graded=false;
  if (nOut>400){ const V0=px(out), XX=new Float64Array(16), XY=new Float64Array(12); let n=0;
    for (let i=0;i<N;i++){ if (M1[i]) continue; const o=4*i, xv=[V0[o]/255,V0[o+1]/255,V0[o+2]/255,1];
      for (let a=0;a<4;a++){ for (let b=0;b<4;b++) XX[a*4+b]+=xv[a]*xv[b]; for (let q=0;q<3;q++) XY[a*3+q]+=xv[a]*O[o+q]/255; } n++; }
    for (let a=0;a<4;a++){ XX[a*5]+=n*1e-4; for (let q=0;q<3;q++) if (a===q) XY[a*3+q]+=n*1e-4; } // a whisper of «identity» keeps it stable
    const Mt=genSolve4(XX, XY);
    if (Mt){ let e0=0, e1=0; const ap=(v,o,q)=>255*(Mt[q]*v[o]/255+Mt[3+q]*v[o+1]/255+Mt[6+q]*v[o+2]/255+Mt[9+q]);
      for (let i=0;i<N;i++){ if (M1[i]) continue; const o=4*i; for (let q=0;q<3;q++){ e0+=Math.abs(O[o+q]-V0[o+q]); e1+=Math.abs(O[o+q]-ap(V0,o,q)); } }
      const sane=[0,4,8].every(j=>Mt[j]>0.55&&Mt[j]<1.6) && [1,2,3,5,6,7].every(j=>Math.abs(Mt[j])<0.45);
      if (sane && e0/(3*n)>3 && e1<e0*0.85){ const gx=ctx2(out,{willReadFrequently:true}), gd=gx.getImageData(0,0,w,h), dd=gd.data;
        for (let o=0;o<dd.length;o+=4){ const r0=dd[o]/255, g0=dd[o+1]/255, b0=dd[o+2]/255;
          for (let q=0;q<3;q++){ const v=255*(Mt[q]*r0+Mt[3+q]*g0+Mt[6+q]*b0+Mt[9+q]); dd[o+q]=v<0?0:v>255?255:v; } }
        gx.putImageData(gd,0,0); graded=Math.round((1-e1/e0)*100); } } }
  // 2) match the surroundings: difference picture − answer in the ring, filled inward smoothly
  const V=px(out); const lv=[]; let cw=sw, ch=sh, val=new Float32Array(N*3), wt=new Float32Array(N);
  for (let i=0;i<N;i++) if (M2[i]&&!M1[i]){ wt[i]=1; for (let q=0;q<3;q++) val[3*i+q]=O[4*i+q]-V[4*i+q]; }
  lv.push({w:cw,h:ch,val,wt});
  while (cw>1||ch>1){ const nw=Math.max(1,Math.ceil(cw/2)), nh=Math.max(1,Math.ceil(ch/2)), nv=new Float32Array(nw*nh*3), nt=new Float32Array(nw*nh), p=lv[lv.length-1];
    for (let y=0;y<ch;y++) for (let x=0;x<cw;x++){ const i=y*cw+x, t=p.wt[i]; if (!t) continue; const j=(y>>1)*nw+(x>>1); nt[j]+=t; for (let q=0;q<3;q++) nv[3*j+q]+=p.val[3*i+q]*t; }
    for (let j=0;j<nw*nh;j++) if (nt[j]>0){ for (let q=0;q<3;q++) nv[3*j+q]/=nt[j]; nt[j]=Math.min(1,nt[j]); }
    lv.push({w:nw,h:nh,val:nv,wt:nt}); cw=nw; ch=nh; }
  for (let l=lv.length-2;l>=0;l--){ const a=lv[l], b=lv[l+1];
    for (let y=0;y<a.h;y++) for (let x=0;x<a.w;x++){ const i=y*a.w+x, t=a.wt[i]; if (t>=1) continue;
      const fx=Math.min(b.w-1,Math.max(0,(x-0.5)/2)), fy=Math.min(b.h-1,Math.max(0,(y-0.5)/2)), x0=Math.floor(fx), y0=Math.floor(fy), x1=Math.min(b.w-1,x0+1), y1=Math.min(b.h-1,y0+1), ax=fx-x0, ay=fy-y0;
      for (let q=0;q<3;q++){ const u=(b.val[3*(y0*b.w+x0)+q]*(1-ax)+b.val[3*(y0*b.w+x1)+q]*ax)*(1-ay)+(b.val[3*(y1*b.w+x0)+q]*(1-ax)+b.val[3*(y1*b.w+x1)+q]*ax)*ay; a.val[3*i+q]=a.val[3*i+q]*t+u*(1-t); }
      a.wt[i]=1; } }
  let D=lv[0].val; const br=Math.max(1, Math.round(band/3)); // a light blur — the noise of the ring must not print into the new area
  for (let pass=0;pass<2;pass++){ const T=new Float32Array(N*3);
    for (let y=0;y<sh;y++){ let s0=0,s1=0,s2=0,n=0; for (let x=-br;x<sw+br;x++){ if (x+br<sw){ const j=3*(y*sw+x+br); s0+=D[j]; s1+=D[j+1]; s2+=D[j+2]; n++; } if (x-br-1>=0){ const j=3*(y*sw+x-br-1); s0-=D[j]; s1-=D[j+1]; s2-=D[j+2]; n--; } if (x>=0&&x<sw){ const j=3*(y*sw+x); T[j]=s0/n; T[j+1]=s1/n; T[j+2]=s2/n; } } }
    const U=new Float32Array(N*3);
    for (let x=0;x<sw;x++){ let s0=0,s1=0,s2=0,n=0; for (let y=-br;y<sh+br;y++){ if (y+br<sh){ const j=3*((y+br)*sw+x); s0+=T[j]; s1+=T[j+1]; s2+=T[j+2]; n++; } if (y-br-1>=0){ const j=3*((y-br-1)*sw+x); s0-=T[j]; s1-=T[j+1]; s2-=T[j+2]; n--; } if (y>=0&&y<sh){ const j=3*(y*sw+x); U[j]=s0/n; U[j+1]=s1/n; U[j+2]=s2/n; } } }
    D=U; }
  let step=0; for (let i=0;i<N;i++) if (M1[i]) step=Math.max(step, Math.abs(D[3*i])+Math.abs(D[3*i+1])+Math.abs(D[3*i+2]));
  const res=out===c ? mk(w,h) : out, rx=ctx2(res,{willReadFrequently:true}); if (out===c) rx.drawImage(c,0,0);
  const id=rx.getImageData(0,0,w,h), d=id.data, kx=(sw)/w, ky=(sh)/h;
  for (let y=0;y<h;y++){ const fy=Math.min(sh-1,Math.max(0,(y+0.5)*ky-0.5)), y0=Math.floor(fy), y1=Math.min(sh-1,y0+1), ay=fy-y0;
    for (let x=0;x<w;x++){ const fx=Math.min(sw-1,Math.max(0,(x+0.5)*kx-0.5)), x0=Math.floor(fx), x1=Math.min(sw-1,x0+1), ax=fx-x0, o=4*(y*w+x);
      const a=3*(y0*sw+x0), b=3*(y0*sw+x1), e=3*(y1*sw+x0), f=3*(y1*sw+x1);
      for (let q=0;q<3;q++){ const v=d[o+q]+(D[a+q]*(1-ax)+D[b+q]*ax)*(1-ay)+(D[e+q]*(1-ax)+D[f+q]*ax)*ay; d[o+q]=v<0?0:v>255?255:v; } } }
  // 2b) №139 no darks deeper than the surroundings have: a model's own deep shadows (navy holes in a soft studio backdrop) are lifted
  //     towards the darkest tone around; brighter new things (a light leak) are left alone
  { const O3=ctx2(P.orig,{willReadFrequently:true}).getImageData(0,0,w,h).data, hist=new Uint32Array(256); let nh=0;
    // №140 the darkest tone is taken from the ring around the selection only (was: the whole piece — the black costume and wires
    //      set the bar so low that nothing was ever lifted); lifted darks also take the ring's colour, not the model's saturated navy
    const rc=[0,0,0];
    for (let y=0;y<h;y+=2) for (let x=0;x<w;x+=2){ const zi=Math.min(sh-1,Math.floor(y*ky))*sw+Math.min(sw-1,Math.floor(x*kx)); if (!M2[zi]||M1[zi]) continue; const i=4*(y*w+x), L0=O3[i]*.3+O3[i+1]*.59+O3[i+2]*.11; hist[Math.round(L0)]++; for (let q=0;q<3;q++) rc[q]+=O3[i+q]-L0; nh++; }
    if (nh>400){ let acc=0, lo=0; for (; lo<255; lo++){ acc+=hist[lo]; if (acc>nh*0.005) break; } for (let q=0;q<3;q++) rc[q]/=nh;
      if (lo>12) for (let y=0;y<h;y++) for (let x=0;x<w;x++){ const zi=Math.min(sh-1,Math.floor(y*ky))*sw+Math.min(sw-1,Math.floor(x*kx)); if (!M1[zi]) continue; const i=4*(y*w+x), L=d[i]*.3+d[i+1]*.59+d[i+2]*.11;
        if (L<lo){ const t=lo-(lo-L)*0.3, k=L>1 ? t/L : 1; for (let q=0;q<3;q++){ const v=d[i+q]*k*0.6+(d[i+q]+(t-L))*0.4; d[i+q]=v>255?255:v; }
          const wg=Math.min(1,(lo-L)/(lo*0.35))*0.6, L2=d[i]*.3+d[i+1]*.59+d[i+2]*.11;
          for (let q=0;q<3;q++){ const v=L2+(d[i+q]-L2)*(1-wg)+rc[q]*wg; d[i+q]=v<0?0:v>255?255:v; } } } } }
  // 3) grain: models answer smoother than a photo — add back the difference in fine noise, measured in the ring of the picture
  let grain=0; { const O2=ctx2(P.orig,{willReadFrequently:true}).getImageData(0,0,w,h).data, gl=(a,i)=>a[i]*.3+a[i+1]*.59+a[i+2]*.11;
    let so=0,no=0,sr=0,nr=0; for (let y=1;y<h-1;y+=2) for (let x=1;x<w-1;x+=2){ const zi=Math.min(sh-1,Math.floor(y*ky))*sw+Math.min(sw-1,Math.floor(x*kx)), ring=M2[zi]&&!M1[zi], ins=M1[zi]; if (!ring&&!ins) continue;
      const A2=ins?d:O2, i=4*(y*w+x), l=gl(A2,i)-(gl(A2,i-4)+gl(A2,i+4)+gl(A2,i-4*w)+gl(A2,i+4*w))/4; if (Math.abs(l)>24) continue; // edges are not grain
      if (ins){ sr+=l*l; nr++; } else { so+=l*l; no++; } }
    if (no>200 && nr>200){ const sO=Math.sqrt(so/no), sR=Math.sqrt(sr/nr); if (sR<sO*0.85){ grain=Math.sqrt(sO*sO-sR*sR)/1.118;
      for (let i=0;i<d.length;i+=4){ const n=(Math.random()+Math.random()+Math.random()-1.5)*2*grain; for (let q=0;q<3;q++){ const v=d[i+q]+n+(Math.random()-0.5)*grain*0.5; d[i+q]=v<0?0:v>255?255:v; } } } } }
  rx.putImageData(id,0,0);
  return {c:res, moved, graded, step:Math.round(step/3), grain:Math.round(grain*10)/10};
}
// №139 how much the answer looks like the picture outside the selection (correlation of brightness, −1…1)
function genLike(P, bm){ const w=96, h=Math.max(8,Math.round(96*P.r.h/P.r.w)), gr=src=>{ const t=mk(w,h), x=ctx2(t,{willReadFrequently:true}); x.drawImage(src,0,0,w,h); const d=x.getImageData(0,0,w,h).data, a=new Float32Array(w*h); for (let i=0;i<w*h;i++) a[i]=d[4*i]*.3+d[4*i+1]*.59+d[4*i+2]*.11; return a; };
  const A=gr(P.orig), B=gr(bm), M=gr(P.selC); let sa=0,sb=0,n=0; for (let i=0;i<w*h;i++) if (M[i]<5){ sa+=A[i]; sb+=B[i]; n++; } if (n<50) return 1; sa/=n; sb/=n;
  let ab=0,aa=0,bb=0; for (let i=0;i<w*h;i++) if (M[i]<5){ const p=A[i]-sa, q=B[i]-sb; ab+=p*q; aa+=p*p; bb+=q*q; } if (aa<4*n || bb<4*n) return Math.abs(sa-sb)<24 && Math.abs(aa-bb)<16*n ? 1 : 0; return ab/Math.sqrt(aa*bb); } // flat picture: judge by brightness
// 4×4 normal equations, three right-hand sides (XX row-major 4×4, XY 4×3) → 4×3 solution or null
function genSolve4(XX, XY){ const A=Array.from({length:4},(_,a)=>[XX[a*4],XX[a*4+1],XX[a*4+2],XX[a*4+3],XY[a*3],XY[a*3+1],XY[a*3+2]]);
  for (let c=0;c<4;c++){ let p=c; for (let r=c+1;r<4;r++) if (Math.abs(A[r][c])>Math.abs(A[p][c])) p=r; if (Math.abs(A[p][c])<1e-9) return null; [A[c],A[p]]=[A[p],A[c]];
    for (let r=0;r<4;r++) if (r!==c){ const f=A[r][c]/A[c][c]; for (let k=c;k<7;k++) A[r][k]-=f*A[c][k]; } }
  const M=new Float64Array(12); for (let a=0;a<4;a++) for (let q=0;q<3;q++) M[a*3+q]=A[a][4+q]/A[a][a]; return M; }
/* №135 the layer mask: the selection, softened outward into the strip the model repainted anyway (was a hard edge on the lasso line).
   №140 with words («вписать») the transition is wider and sits on both sides of the lasso line: ~3 % of the selection inside + the repainted
   strip outside — on soft backgrounds (bokeh, light leaks) the 25-px edge read as a drawn line. «Убрать» keeps the edge outside only:
   inside, the removed thing must not show through. Built by distance from the edge, smooth ramp. */
function genSoftMask(P, words){
  const r=P.r, S=Math.min(1, 1024/Math.max(r.w,r.h)), w=Math.max(4,Math.round(r.w*S)), h=Math.max(4,Math.round(r.h*S)), N=w*h;
  const t=mk(w,h), tx=ctx2(t,{willReadFrequently:true}); tx.imageSmoothingQuality='high'; tx.drawImage(P.selC,0,0,w,h); const sd=tx.getImageData(0,0,w,h);
  const inside=new Uint8Array(N); let x0=w,y0=h,x1=-1,y1=-1;
  for (let i=0;i<N;i++) if (sd.data[4*i+3]>127){ inside[i]=1; const x=i%w, y=(i/w)|0; if (x<x0)x0=x; if (x>x1)x1=x; if (y<y0)y0=y; if (y>y1)y1=y; }
  if (x1<0) return null;
  const dist=on=>{ const D=new Float32Array(N); for (let i=0;i<N;i++) D[i]=inside[i]===on?0:1e9; const q=Math.SQRT2; // chamfer distance to the nearest pixel with inside===on
    for (let y=0;y<h;y++) for (let x=0;x<w;x++){ const i=y*w+x; let v=D[i]; if (!v) continue;
      if (x>0) v=Math.min(v,D[i-1]+1); if (y>0){ v=Math.min(v,D[i-w]+1); if (x>0) v=Math.min(v,D[i-w-1]+q); if (x<w-1) v=Math.min(v,D[i-w+1]+q); } D[i]=v; }
    for (let y=h-1;y>=0;y--) for (let x=w-1;x>=0;x--){ const i=y*w+x; let v=D[i]; if (!v) continue;
      if (x<w-1) v=Math.min(v,D[i+1]+1); if (y<h-1){ v=Math.min(v,D[i+w]+1); if (x<w-1) v=Math.min(v,D[i+w+1]+q); if (x>0) v=Math.min(v,D[i+w-1]+q); } D[i]=v; }
    return D; };
  const dOut=dist(1), dIn=dist(0); // outside: how far to the selection; inside: how far to its edge
  const gOut=Math.max(1.5, P.grow*S*0.9), gIn = words ? Math.max(gOut, Math.max(x1-x0+1, y1-y0+1)*0.03) : 1;
  for (let i=0;i<N;i++){ const v = inside[i] ? dIn[i]-0.5 : 0.5-dOut[i]; let a=(v+gOut)/(gIn+gOut); a=a<0?0:a>1?1:a; a=a*a*(3-2*a); // smooth ramp
    sd.data[4*i]=sd.data[4*i+1]=sd.data[4*i+2]=255; sd.data[4*i+3]=Math.round(a*255); }
  tx.clearRect(0,0,w,h); tx.putImageData(sd,0,0);
  const m=mk(doc.w,doc.h), mx=ctx2(m); mx.imageSmoothingQuality='high'; mx.drawImage(t, r.x, r.y, r.w, r.h); return m; }
async function genGo(){ // №236 the journal wraps every run: what was asked, what came back, how long it took
  const g=gen; if (!g || g.busy || g.backend==='sd') return genGoRun();
  const t0=Date.now(), from=g.variants.length; g.lastErr=null; g.lastCost=0;
  try{ await genGoRun(); } finally{ try{ glRun(g, from, t0); }catch(e){ console.warn('genlog', e); } } }
async function genGoRun(){
  const g=gen; if (!g || g.busy) return; if (g.backend==='sd') return sdGo(); g.editing=false;
  if (!genReady()){ genSettings(); return; }
  if (!g.prep && !sel){ toast('Выделение пропало — выдели заново'); return; }
  g.cancelled=false;
  g.from=g.variants.length; g.expect = genCfg.fillPS ? 3 : genCloud() ? (cmpOn() ? cmpModels(String(g.prompt||'').trim()).length : 1) : 3; // №189 placeholders on the card
  try{
    if (!g.prep){ g.prep=genPrep(); g.selMask=mk(doc.w,doc.h); ctx2(g.selMask).drawImage(sel.mask,0,0); try{ glStart(g, g.prep); }catch(e){ console.warn('genlog', e); } }
    const P=g.prep;
    if (genCfg.fillPS) return await psFill(g, P);
    if (genCloud()){
      let prompt=null; const words=genWords(g);
      if (genCfg.provider==='fal' && genCfg.gemKey){ g.busy='смотрю на кадр и пишу подсказку…'; genBuild();
        try{ prompt = g.lastWords===words && g.smart ? g.smart : await gemPrompt(P, words); g.smart=prompt; g.lastWords=words; }catch(e){ if (e.message==='cancel') throw e; console.warn('smart prompt',e); toast('Умная подсказка не вышла ('+e.message+') — иду без неё',2600); } }
      if (!prompt) prompt = words ? genPrompt(words) : 'Seamless natural continuation of the surrounding background, matching texture, lighting, perspective and grain; nothing new in this area.';
      g.used = genCfg.provider==='fal' ? prompt : null; const cmp=cmpOn();
      g.busy= cmp ? 'сравниваю '+cmpModels(words).length+' модели…' : words ? 'вписываю…' : 'убираю…'; genBuild();
      const runOne=async model=>{ let res=await cloudFill(P, words, prompt, 1, undefined, model), extra=0;
        if (words && genCfg.provider!=='fal' && genCfg.fillSee!==false && res.bitmaps[0] && genLike(P, res.bitmaps[0])<0.35){ // №139 the model gave back the mask or a different picture
          extra=res.cost||0; if (!cmp){ g.busy='модель не поняла маску — повторяю по-старому…'; genBuild(); } res=await cloudFill(P, words, prompt, 1, 'magenta', model); }
        res.cost=(res.cost||0)+extra; return res; };
      if (!g.softMask && P.orig) g.softMask=genSoftMask(P, words);
      let fit=null;
      const addRes=(res, model)=>res.bitmaps.forEach(bm=>{ let c=mk(P.r.w,P.r.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,P.r.w,P.r.h); bm.close&&bm.close();
        if (P.orig && genCfg.genFit!==false){ try{ fit=genFit(P, c); c=fit.c; }catch(e){ console.warn('genFit', e); } }
        const v=g.variants.length; (g.vWords||(g.vWords=[]))[v]=words; if (model){ (g.vModel||(g.vModel=[]))[v]=model; (g.vCost||(g.vCost=[]))[v]=res.cost||0; }
        g.variants.push(c); genPick(v, true); });
      if (cmp){ // №181 all models at once; each answer lands as soon as it comes
        const list=cmpModels(words), fails=[]; let done=0, spent=0;
        await Promise.all(list.map(m=>runOne(m).then(res=>{ if (g.cancelled || gen!==g) return; spent+=res.cost||0; g.cost=(g.cost||0)+(res.cost||0); addRes(res, m); done++;
            console.log('genfill compare', m, (res.cost||0).toFixed(4), JSON.stringify(res.native||null));
            if (done<list.length-fails.length){ g.busy='сравниваю: готово '+done+' из '+list.length+'…'; genBuild(); } },
          e=>{ if (e && e.message!=='cancel') fails.push(cmpName(m)+' — '+e.message); })));
        if (g.cancelled) throw new Error('cancel');
        if (!done) throw new Error(fails.join('; ')||'ни одна модель не ответила');
        g.busy=null; genBuild();
        toast('Сравнение: '+done+' из '+list.length+' · $'+spent.toFixed(3)+(fails.length?' · не ответили: '+fails.join('; '):'')+' — листай ‹ ›, модель подписана', fails.length?7000:2600); return; }
      const res=await runOne();
      if (res.cost) g.cost=(g.cost||0)+res.cost; g.lastCost=res.cost||0;
      addRes(res);
      const fitNote = (fit && fit.moved ? ' · подвинула на '+Math.hypot(fit.moved.dx,fit.moved.dy).toFixed(0)+' px' : '')+(fit && fit.graded ? ' · вернула цвет кадра' : '');
      // №137 how big the answer really was — if the model came back small and it was stretched, say so (the reason for «мыло»)
      const up = res.native ? Math.max(P.r.w,P.r.h)/Math.max(res.native[0],res.native[1]) : 1;
      g.lastNative={native:res.native, piece:[P.r.w,P.r.h], asked:res.asked, dropped:res.dropped, up};
      console.log('genfill answer', JSON.stringify(g.lastNative));
      if (up>1.25) setTimeout(()=>toast('Ответ модели '+res.native[0]+'×'+res.native[1]+' на кусок '+P.r.w+'×'+P.r.h+' — растянут ×'+up.toFixed(1)+(res.dropped?' (модель не приняла '+res.asked+')':'')+'. Выдели поменьше или другую модель в ⚙',6000),1900);
      g.busy=null; genBuild(); toast('Готово'+(g.lastCost?' · $'+g.lastCost.toFixed(3):'')+fitNote+(g.variants.length>1?' · вариантов: '+g.variants.length:''),1800); return; }
    g.busy='отправляю картинку на компьютер…'; genBuild();
    const stamp=Date.now().toString(36), imgN=await genUpload(P.img,'proyavka_img_'+stamp+'.png'), maskN=await genUpload(P.mask,'proyavka_mask_'+stamp+'.png');
    const prompt=genPrompt(g.prompt);
    for (let i=0;i<3;i++){ g.busy='рисую вариант '+(i+1)+' из 3…'; genBuild();
      const bm=await genRunOne(imgN, maskN, prompt, Math.floor(Math.random()*1e15), g.str);
      const c=mk(P.r.w,P.r.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,P.r.w,P.r.h); bm.close&&bm.close();
      g.variants.push(c); if (g.idx<0 || i===0) genPick(g.variants.length-1, true); }
    g.busy=null; genBuild(); toast('Готово — выбери вариант',1500);
  }catch(e){ console.error(e); g.lastErr=e.message||String(e); g.busy=null; genBuild(); if (e.message!=='cancel') toast('Генерация не удалась: '+e.message, 5000); else toast('Остановлено',1200); }
}
/* №187 «Через Фотошоп»: родная генеративная заливка Фотошопа на ПК. Кусок кадра в полном размере + выделение уходят в мост,
   плагин «Заливка для Проявки» в открытом Фотошопе делает Generative Fill (модель — как в её последней ручной заливке)
   и отдаёт картинку обратно; ложится так же, как облачная — слоем с маской выделения. Кредиты — её Adobe. */
// №224: the frame goes to the PC as a Photoshop-grade JPEG (4:4:4, q97) instead of PNG — 5–8× lighter through the tunnel from the iPad;
// only the selection is taken back from Photoshop's answer, so the frame's own pixels never come back from it
async function jpegDataURL(c){ try{ const b=await jpegBlob(c); return await new Promise((res,rej)=>{ const f=new FileReader(); f.onload=()=>res(f.result); f.onerror=rej; f.readAsDataURL(b); }); }
  catch(e){ console.warn('jpegDataURL → png', e); return dataURL(c,'image/png'); } }
const psErr=e=>{ const m=/"error":\s*"([^"]+)"/.exec(e && e.message || ''); return m ? m[1] : e && e.message || String(e); };
async function psFill(g, P){
  const words=genWords(g); let id=null;
  g.busy='отправляю в Фотошоп…'; genBuild();
  // №220 no soft mask here: Photoshop's answer is already fitted to the frame, its own layer is masked by the selection as is
  // 07.12: the whole frame goes, like Photoshop's own fill sees it (a crop gave a different picture); back comes only the piece P.r
  const k=Math.min(1, 6144/Math.max(doc.w,doc.h)), w=Math.max(16,Math.round(doc.w*k)), h=Math.max(16,Math.round(doc.h*k));
  const img=mk(w,h), ix=ctx2(img); ix.fillStyle='#fff'; ix.fillRect(0,0,w,h); ix.imageSmoothingQuality='high'; ix.drawImage(compositeRegion({x:0,y:0,w:doc.w,h:doc.h},w,h),0,0);
  const m=mk(w,h), mx=ctx2(m); mx.imageSmoothingQuality='high'; mx.drawImage(g.selMask||sel.mask,0,0,w,h); // the selection's own alpha — the bridge reads it as the mask
  const rect=[Math.floor(P.r.x*k), Math.floor(P.r.y*k), Math.max(1,Math.round(P.r.w*k)), Math.max(1,Math.round(P.r.h*k))];
  try{
    const j=await (await sdFetch('/psfill/job',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({img:await jpegDataURL(img), mask:dataURL(m,'image/png'), prompt:words, rect, who:IS_DESK?'ПК':'iPad'})},120000)).json();
    id=j.id; let since=0, last='';
    const t0=Date.now();
    for (;;){
      if (g.cancelled || gen!==g) throw new Error('cancel');
      await new Promise(r=>setTimeout(r,900));
      const s=await (await sdFetch('/psfill/job/'+id+'?since='+since,{},30000)).json();
      for (const u of s.new||[]){ since++;
        const bm=await createImageBitmap(await (await fetch(u)).blob()), c=mk(P.r.w,P.r.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,P.r.w,P.r.h); bm.close&&bm.close();
        const v=g.variants.length; (g.vWords||(g.vWords=[]))[v]=words; (g.vModel||(g.vModel=[]))[v]='Фотошоп'; (g.vCost||(g.vCost=[]))[v]=0;
        g.variants.push(c); genPick(v, true); }
      if (s.state==='done') break;
      if (s.state==='error') throw new Error(s.msg||'ошибка в Фотошопе');
      if (s.state==='cancel') throw new Error('cancel');
      if (!s.ps && s.state==='wait' && Date.now()-t0>15000) throw new Error('Фотошоп не забирает задание — он открыт? плагин «Заливка для Проявки» включён?');
      if (Date.now()-t0>240000) throw new Error('Фотошоп не ответил за 4 минуты');
      const b=(s.msg||'Фотошоп работает…').replace(/^Фотошоп: /,'Фотошоп: '); if (b!==last){ last=b; g.busy=b; genBuild(); } }
    g.busy=null; genBuild(); toast('Готово · Фотошоп'+(g.variants.length>1?' · вариантов: '+g.variants.length:''),1800);
  }catch(e){
    if (id && e.message==='cancel'){ try{ fetch(sdBase()+'/psfill/cancel/'+id,{method:'POST'}).catch(()=>{}); }catch(_){} }
    if (e.message==='cancel') throw e;
    throw new Error(psErr(e)); }
}
async function psFillToggle(){
  genCfg.fillPS=!genCfg.fillPS; genSave();
  if (!genCfg.fillPS){ toast('Заливка снова через облачные модели',2200); return; }
  toast('Заливка через Фотошоп на ПК — проверяю, открыт ли он…',2200);
  try{ const s=await (await sdFetch('/psfill/ping',{},8000)).json(); toast(s.ps ? 'Фотошоп на связи — заливка пойдёт через него' : 'Мост на связи, а Фотошопа нет: открой Фотошоп (плагин «Заливка для Проявки» запустится сам)', s.ps?2600:6000); }
  catch(e){ toast('Мост на ПК не отвечает: '+psErr(e),5000); }
}
/* ============ №236 Журнал гензаливки ============
   Каждый прогон гензаливки (Фотошоп на ПК или облако) пишется на ПК, в папку моста `genlog/` — ничего в облако:
   кадр целиком (маленький), кусок вокруг выделения, выделение, промпт, все варианты, время; потом — какие она листала,
   какой оставила, и что стало со слоем через 1, 10 и 40 минут и при «Сдать кат» (на месте / скрыт / маска или пиксели
   подправлены / пропал / слит) + как выглядит это место в итоге. Всё в фоне, по очереди, ошибки молча: заливку не тормозит.
   Выключается в «⋯» заливки. Сводку и обзор строит `genlog_report.py` на ПК. */
const GL={q:Promise.resolve(), watch:[], n:0};
function glWanted(){ try{ return localStorage.getItem('kadr.genlog')!=='0'; }catch(_){ return true; } }
function glOn(){ return glWanted() && typeof sdBase==='function' && !!sdBase() && (BR.genlog|0)>0; }
function glStamp(t){ const d=new Date(t||Date.now()), z=n=>String(n).padStart(2,'0'); return d.getFullYear()+z(d.getMonth()+1)+z(d.getDate())+'-'+z(d.getHours())+z(d.getMinutes())+z(d.getSeconds()); }
function glShrink(c, max){ const k=Math.min(1, max/Math.max(c.width,c.height)); if (k>=1) return c;
  const t=mk(Math.max(1,Math.round(c.width*k)), Math.max(1,Math.round(c.height*k))), x=ctx2(t); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,t.width,t.height); return t; }
function glFile(c, type, max){ return new Promise(res=>{ try{ const s=glShrink(c, max||1280);
  let src=s; if (type==='image/jpeg'){ src=mk(s.width,s.height); const x=ctx2(src); x.fillStyle='#fff'; x.fillRect(0,0,s.width,s.height); x.drawImage(s,0,0); }
  src.toBlob(b=>{ if (!b) return res(null); const f=new FileReader(); f.onload=()=>res(f.result); f.onerror=()=>res(null); f.readAsDataURL(b); }, type, 0.9); }catch(e){ res(null); } }); }
function glSend(kind, rec, files){ if (!glOn()) return; // one at a time, behind everything else; a lost record is not worth a toast
  GL.q=GL.q.then(async()=>{ const f={}; for (const [n,p] of Object.entries(files||{})){ const d=await p; if (d) f[n]=d; }
    await sdFetch('/genlog/'+kind,{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...rec, files:f})},60000); }).catch(e=>console.warn('genlog', e && e.message)); }
function glStart(g, P){ if (g.log || !glOn()) return;
  g.log={id:glStamp()+'-'+Math.random().toString(36).slice(2,6), t0:Date.now(), runs:0, picks:[]};
  const b=sel && sel.box && sel.box.w ? sel.box : P.r, fr=glShrink(compositeRegion({x:0,y:0,w:doc.w,h:doc.h}, Math.round(doc.w*Math.min(1,768/Math.max(doc.w,doc.h))), Math.round(doc.h*Math.min(1,768/Math.max(doc.w,doc.h)))), 768);
  let cover=0; try{ const s=glShrink(P.selC, 128), d=ctx2(s,{willReadFrequently:true}).getImageData(0,0,s.width,s.height).data; let k=0; for (let i=3;i<d.length;i+=4) k+=d[i]; cover=k/(255*s.width*s.height); }catch(_){}
  glSend('start', {id:g.log.id, doc:String(doc.name||''), docW:doc.w, docH:doc.h, rect:[P.r.x,P.r.y,P.r.w,P.r.h], sel:[b.x,b.y,b.w,b.h], selFill:+cover.toFixed(3),
      layers:doc.layers.length, active:(doc.layers[doc.active]||{}).name||'', who:IS_DESK?'ПК':'iPad'},
    {'frame.jpg':glFile(fr,'image/jpeg',768), 'src.jpg':glFile(P.orig||P.img,'image/jpeg'), 'mask.png':glFile(P.selC||P.mask,'image/png')}); }
function glRun(g, from, t0){ if (!g || !g.prep) return; glStart(g, g.prep); if (!g.log) return;
  const n=g.variants.length-from; if (!n && !g.lastErr && !g.cancelled) return;
  const r=++g.log.runs, files={}, models=[];
  for (let i=from;i<g.variants.length;i++){ files['r'+r+'-v'+(i+1)+'.jpg']=glFile(g.variants[i],'image/jpeg'); models.push((g.vModel&&g.vModel[i])||null); }
  glSend('run', {id:g.log.id, run:r, prompt:String(g.prompt||''), words:genWords(g), engine:genCfg.fillPS?'Фотошоп':(genCfg.provider||'cloud'), models, cost:+(g.lastCost||0).toFixed(4),
    first:from+1, count:n, sec:+((Date.now()-t0)/1000).toFixed(1), error:g.cancelled&&!n?'остановлено':(g.lastErr||null)}, files); }
const glSmall=(c, w)=>{ const h=Math.max(1,Math.round(c.height*w/c.width)), t=mk(w,h), x=ctx2(t,{willReadFrequently:true}); x.drawImage(c,0,0,w,h); return x.getImageData(0,0,w,h).data; };
function glEnd(g, how){ if (!g || !g.log) return; const L=g.layer, i=g.idx, P=g.prep;
  glSend('end', {id:g.log.id, how, pick:how==='keep' ? i+1 : null, of:g.variants.length, runs:g.log.runs, picks:g.log.picks.map(([v,t])=>[v+1, +(t/1000).toFixed(1)]),
    sec:+((Date.now()-g.log.t0)/1000).toFixed(1), layer:L&&L.name||null});
  if (how!=='keep' || !L || !P || !g.variants[i]) return;
  const W=Math.min(160, P.r.w), sm=g.selMask;
  const w={id:g.log.id, doc, L, r:P.r, W, v:glSmall(g.variants[i], W), sel:(()=>{ const t=mk(P.r.w,P.r.h); ctx2(t).drawImage(sm,P.r.x,P.r.y,P.r.w,P.r.h,0,0,P.r.w,P.r.h); return glSmall(t,W); })(),
    px:glLayerSmall(L, P.r, W), mk:L.mask ? glLayerSmall(L.mask, P.r, W) : null, t0:Date.now(), done:0};
  GL.watch.push(w); for (const m of [1,10,40]) setTimeout(()=>glCheck(w, m+' мин', m===40), m*60000); }
function glLayerSmall(L, r, W){ const t=mk(r.w,r.h); ctx2(t).drawImage(L.canvas, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); return glSmall(t, W); }
function glDiff(a, b, selA){ if (!a || !b || a.length!==b.length) return null; let d=0, k=0; for (let i=0;i<a.length;i+=4){ const s=selA ? selA[i+3]/255 : 1; if (s<0.5) continue; d+=(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])+Math.abs(a[i+3]-b[i+3]))/4; k++; } return k ? d/k/255 : 0; }
function glCheck(w, when, last){ if (w.done) return; if (last) w.done=1; if (last) GL.watch=GL.watch.filter(x=>x!==w);
  try{ const L=w.L, here=w.doc.layers.includes(L), same=w.doc===doc; // a merged or flattened layer is gone, but its picture may still be there — «match» tells
    const rec={id:w.id, when, min:+((Date.now()-w.t0)/60000).toFixed(1), layer:here};
    if (here){ rec.visible=L.visible!==false; rec.opacity=+(L.opacity!=null?L.opacity:1).toFixed(2); rec.blend=L.blend||'normal'; rec.name=L.name;
      rec.pixEdit=+(glDiff(w.px, glLayerSmall(L, w.r, w.W))||0).toFixed(3); rec.maskEdit=L.mask&&w.mk ? +(glDiff(w.mk, glLayerSmall(L.mask, w.r, w.W))||0).toFixed(3) : (L.mask?null:'маску удалила'); }
    const files={};
    if (same){ const f=compositeRegion(w.r, w.r.w, w.r.h); rec.match=+(1-(glDiff(w.v, glSmall(f, w.W), w.sel)||0)).toFixed(3);
      if (last || when==='сдан') files['final.jpg']=glFile(f,'image/jpeg'); }
    else rec.otherDoc=true;
    glSend('check', rec, files); }catch(e){ console.warn('genlog check', e); } }
function glDelivered(){ for (const w of GL.watch.slice()) if (w.doc===doc) glCheck(w, 'сдан', false); } // «Сдать кат»: how the place looks in the delivered frame

/* №220 «delete», «remove», «убрать»… typed in the line is a wish to remove, not a thing to paint: the models (Photoshop's too) took it as
   a prompt and drew a faded copy of the object back, and the words made the mask fade 3 % inside the selection — the old object showed
   through at the edge. Such words go as an empty prompt, exactly like Photoshop's own removal. */
const GEN_ERASE=/^(please\s+|пожалуйста\s+)?(delete|remove|erase|clean(\s*up)?|clear|nothing|empty|убрать|убери|уберите|удалить|удали|удалите|стереть|сотри|очистить|ничего|пусто)(\s+(it|this|that|the\s+object|object|objects|all|everything|это|объект|объекты|всё|все|лишнее))?[\s.!]*$/i;
const GEN_ERASE_VERB=/^(please\s+|пожалуйста\s+)?(delete|remove|erase|get\s+rid\s+of|убрать|убери|уберите|удалить|удали|удалите|стереть|сотри|сотрите)(\s|$)/i; // «remove the vase» — also removal
function genWords(g){ const t=String(g.prompt||'').trim(); return GEN_ERASE.test(t)||GEN_ERASE_VERB.test(t) ? '' : t; }
function genPrompt(t){ t=String(t||'').trim(); if (!t) return '';
  if (/[а-яё]/i.test(t)) return t+'. Фотореалистично, бесшовно вписано в окружающую сцену: то же направление света, цветовая температура, перспектива, зерно и глубина резкости.';
  return t+'. Photorealistic, seamlessly blended into the surrounding scene, same lighting direction, colour temperature, perspective, grain and depth of field as the rest of the image.'; }
function genPick(i, quiet){
  const g=gen; if (!g || !g.variants[i]) return; g.idx=i; const P=g.prep, c=g.variants[i];
  // №136 the layer of the cloud fill is named by its prompt only (easy to copy), per variant; empty — «Генеративная заливка»
  const gname=()=>{ const t=String((g.vWords&&g.vWords[i]!=null) ? g.vWords[i] : g.prompt||'').trim(); return g.backend==='sd' ? 'SD'+(t?' · '+t.slice(0,28):'') : (t.slice(0,255)||'Генеративная заливка'); };
  // №220 a Photoshop variant is masked by the selection exactly, like Photoshop's own generative layer; a cloud one — by the soft mask
  const want=(g.vModel&&g.vModel[i]==='Фотошоп') ? g.selMask : (g.softMask||g.selMask);
  if (!g.layer || !doc.layers.includes(g.layer)){ const L=newLayer(gname());
    const m=newMask(L); m.ctx.clearRect(0,0,doc.w,doc.h); m.ctx.drawImage(want,0,0); L.mask=m; g.maskSrc=want;
    insertLayer(L, doc.active+1); g.layer=L; g.entry=undoStack[undoStack.length-1]; }
  const L=g.layer;
  if (want && g.maskSrc!==want && L.mask){ L.mask.ctx.clearRect(0,0,doc.w,doc.h); L.mask.ctx.drawImage(want,0,0); g.maskSrc=want; } if (L.name!==gname()){ L.name=gname(); layersChanged(); } L.ctx.clearRect(0,0,doc.w,doc.h); L.ctx.drawImage(c,P.r.x,P.r.y); L.dirty=true; thumbSoon(L); markDirty(); requestRender();
  if (!quiet){ genBuild(); if (g.log) g.log.picks.push([i, Date.now()-g.log.t0]); }
}
function genDone(quiet){ const g=gen; gen=null; $('#genbar').hidden=true; updateSelBar(); try{ glEnd(g, g && g.layer && doc.layers.includes(g.layer) ? 'keep' : 'cancel'); }catch(e){ console.warn('genlog', e); } if (g && g.layer){ layersChanged(); if (!quiet) toast('Генерация легла слоем с маской — край можно докрасить',2200); } }
function genCancel(){ const g=gen; gen=null; $('#genbar').hidden=true; if (g){ g.cancelled=true; genAbort(g); try{ glEnd(g, 'cancel'); }catch(e){ console.warn('genlog', e); } }
  if (g && g.layer && doc.layers.includes(g.layer)){ // №159: painted meanwhile — the last step is hers, so only the fill layer goes (like aiCancel)
    if (undoStack[undoStack.length-1]===g.entry) undo();
    else { const k=undoStack.indexOf(g.entry); if (k>=0){ undoStack.splice(k,1); histBytes-=g.entry.bytes||0; }
      doc.layers.splice(doc.layers.indexOf(g.layer),1); doc.active=clamp(doc.active,0,doc.layers.length-1); layersChanged(); } }
  updateSelBar(); requestRender(); }
/* ============ OpenRouter: shared request + four tools on top of it
   (fit into the scene, sketch to render, expand the frame, art director) ============ */
function orBaseUrl(){ return genCfg.orBase.replace(/\/+$/,''); }
function orNeed(){ if (edReady()) return true; toast('Нужен ключ OpenRouter или Google AI Studio — открываю настройки',2600); if (genCfg.provider!=='google') genCfg.provider='or'; genSave(); genSettings(); return false; }
/* one picture edit: img (W×H) + instruction → n canvases of W×H; mask (white = the changed part) gives the colour-match ring */
async function orRequest(img, ask, n, opt={}){
  const W=img.width, H=img.height, ar=W/H;
  let best=OR_ASPECTS[0]; for (const a of OR_ASPECTS) if (Math.abs(Math.log(a[0]/a[1]/ar)) < Math.abs(Math.log(best[0]/best[1]/ar))) best=a;
  const k=Math.sqrt(orMP(opt.res)/(best[0]*best[1])), SW=Math.round(best[0]*k/16)*16, SH=Math.round(best[1]*k/16)*16;
  const q=mk(SW,SH), qx=ctx2(q,{willReadFrequently:true}); qx.imageSmoothingQuality='high'; qx.drawImage(img,0,0,SW,SH);
  if (opt.magenta && opt.mask){ const hm=mk(SW,SH), hx=ctx2(hm,{willReadFrequently:true}); hx.imageSmoothingEnabled=false; hx.drawImage(opt.mask,0,0,SW,SH); const hd=hx.getImageData(0,0,SW,SH), qd=qx.getImageData(0,0,SW,SH);
    for (let i=0;i<hd.data.length;i+=4) if (hd.data[i]>127){ qd.data[i]=255; qd.data[i+1]=0; qd.data[i+2]=255; } qx.putImageData(qd,0,0); }
  const refs=[{type:'image_url', image_url:{url: opt.magenta ? q.toDataURL('image/png') : q.toDataURL('image/jpeg',0.93)}}]; // magenta must stay pure: no JPEG colour bleed
  for (const r of (opt.refsKeep||[])){ const L=Math.max(SW,SH), k=Math.min(1, L/Math.max(r.width,r.height)), w=Math.max(16,Math.round(r.width*k)), h=Math.max(16,Math.round(r.height*k));
    const c=mk(w,h), x=ctx2(c); x.fillStyle=opt.refBg||'#fff'; x.fillRect(0,0,w,h); x.imageSmoothingQuality='high'; x.drawImage(r,0,0,w,h); refs.push({type:'image_url', image_url:{url:c.toDataURL('image/jpeg',0.93)}}); } // references keep their own shape
  if (opt.targetLast && refs.length>1) refs.push(refs.shift()); // some models edit the last picture more willingly
  for (const r of (opt.refs||[])){ const c=mk(SW,SH), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(r,0,0,SW,SH); refs.push({type:'image_url', image_url:{url:c.toDataURL('image/png')}}); }
  // one request per variant: Google (Nano Banana) refuses n>1, and a provider that does not know resolution / output_format gets the request again without them
  const base={model:opt.model||genCfg.orModel, ...(opt.ggModel && edProv()==='google'?{gg_model:opt.ggModel}:{}), prompt:ask, aspect_ratio:best[0]+':'+best[1], resolution:opt.res||genCfg.orRes||'1K', output_format:'png', input_references:refs};
  let dropped=false;
  // №138 a model that silently hangs at 2K (K3 Edit did, №137) — after 100 s one more try at 1K instead of waiting 3 minutes for nothing
  const one=async b=>{ if (edProv()==='google') return ggImage(b); const big=b.resolution && b.resolution!=='1K';
    try{ return await (await netFetch(orBaseUrl()+'/api/v1/images',{method:'POST', headers:{'Authorization':'Bearer '+genCfg.orKey.trim(),'Content-Type':'application/json'}, body:JSON.stringify(b)}, big?100000:180000)).json(); }
    catch(e){ if (big && e.message==='сервис не ответил'){ dropped=true; toast('Модель не ответила в '+b.resolution+' — пробую 1K',3000); return one(Object.assign({},b,{resolution:'1K'})); } if (/requested parameter|not support/i.test(e.message)){ const c=Object.assign({},b); if (c.resolution||c.output_format){ if (c.resolution) dropped=true; delete c.resolution; delete c.output_format; return one(c); } if (c.aspect_ratio){ delete c.aspect_ratio; return one(c); } } throw e; } };
  const rs=await Promise.allSettled(Array.from({length:Math.max(1,n||1)}, ()=>one(base))), ok=rs.filter(x=>x.status==='fulfilled').map(x=>x.value);
  if (!ok.length) throw rs[0].reason;
  const r={ data:ok.flatMap(x=>x.data||[]), usage:{cost:ok.reduce((a,x)=>a+((x.usage&&x.usage.cost)||0),0)}, error:(ok.find(x=>x.error)||{}).error };
  if (!r.data || !r.data.length) throw new Error(r.error ? String(r.error.message||r.error).slice(0,200) : 'модель не вернула картинку');
  let rd=null, od=null;
  if (opt.mask){ const ring=mk(W,H), rx=ctx2(ring,{willReadFrequently:true}), g=Math.max(4,Math.round(Math.max(W,H)*0.03));
    for (let a=0;a<12;a++) rx.drawImage(opt.mask, Math.round(Math.cos(a*Math.PI/6)*g), Math.round(Math.sin(a*Math.PI/6)*g), W, H); rx.globalCompositeOperation='destination-out'; rx.drawImage(opt.mask,0,0,W,H);
    rd=rx.getImageData(0,0,W,H).data; od=ctx2(img,{willReadFrequently:true}).getImageData(0,0,W,H).data; }
  const out=[]; let native=null;
  for (const it of r.data){ const src = it.b64_json ? 'data:'+(it.media_type||'image/png')+';base64,'+it.b64_json : it.url; if (!src) continue;
    const bm=await createImageBitmap(await (await fetch(src)).blob()); native=[bm.width,bm.height]; const c=mk(W,H), cx=ctx2(c,{willReadFrequently:true}); cx.imageSmoothingQuality='high'; cx.drawImage(bm,0,0,W,H); bm.close&&bm.close();
    if (rd){ const id=cx.getImageData(0,0,W,H), d=id.data; let n0=0; const so=[0,0,0], sr=[0,0,0];
      for (let i=0;i<d.length;i+=16){ if (rd[i+3]>127){ n0++; for (let ch=0;ch<3;ch++){ so[ch]+=od[i+ch]; sr[ch]+=d[i+ch]; } } }
      if (n0>50){ const gain=[0,1,2].map(ch=> sr[ch]>1 ? Math.min(1.6,Math.max(0.6, so[ch]/sr[ch])) : 1); for (let i=0;i<d.length;i+=4){ d[i]*=gain[0]; d[i+1]*=gain[1]; d[i+2]*=gain[2]; } cx.putImageData(id,0,0); } }
    out.push(c); }
  if (!out.length) throw new Error('модель не вернула картинку');
  return {bitmaps:out, cost:r.usage && r.usage.cost, native, dropped, asked:base.resolution};
}
function regionFor(b, pad){ const p=Math.max(32, Math.round(Math.max(b.w,b.h)*pad)); return clipRect(b.x-p, b.y-p, b.w+2*p, b.h+2*p); }
function modelSize(r){ const k=orK(r.w*r.h, 2); return [Math.max(64,Math.round(r.w*k/16)*16), Math.max(64,Math.round(r.h*k/16)*16)]; }
function regionImage(r, W, H, hide){ const was=(hide||[]).map(L=>L.visible); (hide||[]).forEach(L=>L.visible=false);
  try{ const c=mk(W,H), x=ctx2(c); x.fillStyle='#fff'; x.fillRect(0,0,W,H); x.imageSmoothingQuality='high'; x.drawImage(compositeRegion(r,W,H),0,0); return c; }
  finally{ (hide||[]).forEach((L,i)=>L.visible=was[i]); } }
function maskOf(src, r, W, H, grow){ // white where src has alpha, in model space
  const a=mk(W,H), ax=ctx2(a); ax.imageSmoothingQuality='high'; ax.drawImage(src, r.x,r.y,r.w,r.h, 0,0,W,H); ax.globalCompositeOperation='source-in'; ax.fillStyle='#fff'; ax.fillRect(0,0,W,H);
  const m=mk(W,H), mx=ctx2(m); mx.fillStyle='#000'; mx.fillRect(0,0,W,H); const g=grow||0;
  if (g) for (let i=0;i<8;i++) mx.drawImage(a, Math.round(Math.cos(i*Math.PI/4)*g), Math.round(Math.sin(i*Math.PI/4)*g)); mx.drawImage(a,0,0); return m; }

/* ---- the shared panel: words (optional), variants, cost ---- */
let aip=null;
function aiOpen(cfg){
  if (!doc) return; if (!settle()) return; if (filt||harm||dep||gen||(lift&&lift.open)){ toast('Сначала закрой открытую панель'); return; }
  aip=Object.assign({ words:'', variants:[], idx:-1, layer:null, busy:null, cost:0 }, cfg);
  aiBuild(); $('#aibar').hidden=false; aiDockPlace(); updateSelBar();
  if (cfg.auto && edReady()) aiGo();
}
function aiBuild(){
  const a=aip, box=$('#aibar'); if (!a) return; box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ '+a.title+' <span></span>';
  head.lastChild.textContent = a.busy || (a.variants.length ? 'вариант '+(a.idx+1)+' из '+a.variants.length : (edReady() ? a.sub||'' : 'нужен ключ OpenRouter или Google — кнопка ⚙')); box.append(head);
  if (a.askWords && a.multiline){ const pr=document.createElement('div'); pr.className='aiml'; pr.innerHTML='<label>'+a.askWords+'</label><textarea rows="3" autocomplete="off" spellcheck="false"></textarea>';
    const inp=pr.querySelector('textarea'); inp.placeholder=a.placeholder||'можно оставить пустым'; inp.value=a.words; const fit=()=>{ inp.style.height='auto'; inp.style.height=Math.min(220,Math.max(62,inp.scrollHeight+2))+'px'; };
    inp.oninput=()=>{ a.words=inp.value; if (a.detail && detailLast) detailLast.words=a.words; fit(); }; inp.onkeydown=e=>{ e.stopPropagation(); if(e.key==='Enter' && (e.ctrlKey||e.metaKey)){ e.preventDefault(); inp.blur(); aiGo(); } }; box.append(pr); requestAnimationFrame(fit); }
  else if (a.askWords){ const pr=document.createElement('div'); pr.className='er'; pr.innerHTML='<label>'+a.askWords+'</label><input type="text" autocomplete="off" spellcheck="false"><span></span>';
    const inp=pr.querySelector('input'); inp.placeholder=a.placeholder||'можно оставить пустым'; inp.value=a.words; inp.style.cssText='grid-column:2 / span 2;height:36px;border-radius:12px;border:1px solid var(--line);background:var(--field);padding:0 12px;color:var(--fg)';
    inp.oninput=()=>{ a.words=inp.value; }; inp.onkeydown=e=>{ if(e.key==='Enter'){ inp.blur(); aiGo(); } }; box.append(pr); }
  if (a.rows && !a.busy) a.rows(box);
  if (a.hint){ const h=document.createElement('div'); h.className='gh'; h.textContent=a.hint; box.append(h); }
  if (a.cost){ const h=document.createElement('div'); h.className='gh keep'; h.textContent='потрачено $'+a.cost.toFixed(2); box.append(h); }
  if (a.variants.length>1){ const vr=document.createElement('div'); vr.className='gvars';
    a.variants.forEach((c,i)=>{ const b=document.createElement('button'); b.className='gvar'+(i===a.idx?' on':''); const t=mk(96,Math.max(1,Math.round(96*c.height/c.width))); ctx2(t).drawImage(c,0,0,t.width,t.height); b.append(t); b.onclick=()=>aiPick(i); vr.append(b); }); box.append(vr); }
  const foot=document.createElement('div'); foot.className='eb'; const B=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  const st=B('⚙',genSettings); st.title='Настройки генерации'; const sp=document.createElement('span'); sp.style.flex='1';
  if (a.busy){ foot.append(st, sp, B('Остановить',()=>{ a.cancelled=true; try{ a.abort&&a.abort.abort(); }catch(e){} })); box.append(foot); return; }
  foot.append(st, sp, B('Отмена',aiCancel), B(a.variants.length?'↻ Ещё вариант':(a.goLabel||'Сделать'), aiGo, a.variants.length?'alt':'pri'));
  if (a.variants.length && a.extra){ const x=a.extra(); if (x){ const b=B(x[0],x[1]); if (x[2]) b.title=x[2]; foot.insertBefore(b, sp.nextSibling); } }
  if (a.variants.length){ const k=B(a.perVariant && a.variants.length>1 ? '✓ Оставить слои' : '✓ Оставить слой',aiDone,'pri'); k.title='Enter. Можно и не нажимать: переключишь документ, закроешь его или возьмёшься за другое — варианты останутся слоями'; foot.append(k); } box.append(foot);
}
async function aiGo(){
  const a=aip; if (!a || a.busy) return; if (!a.local && !orNeed()) return;
  a.cancelled=false; netSess=a;
  try{
    a.busy=a.busyText||'нейросеть думает…'; aiBuild();
    const res=await a.run(a.words.trim()); if (aip!==a) return;
    if (res.cost) a.cost+=res.cost; const first=a.variants.length; a.variants.push(...res.bitmaps);
    a.busy=null; if (!a.local) toast('Готово'+(res.cost?' · $'+res.cost.toFixed(3):''),1500); aiPick(first); if (res.warn) toast(res.warn,5000); // warnings from applying / checking the answer stay on screen
  }catch(e){ a.busy=null; if (e.message!=='cancel'){ console.error(e); toast(a.title+': '+e.message,4500); } }
  finally{ netSess=null; if (aip===a) aiBuild(); }
}
function aiPick(i){ const a=aip; if (!a || !a.variants[i]) return; a.idx=i;
  if (a.perVariant){ // every variant is its own layer: the picked one is shown, the others wait hidden
    a.vl=a.vl||new Map(); let L=a.vl.get(i);
    if (!L || !doc.layers.includes(L)){ L=newLayer(a.layerName+' '+(i+1)); insertLayer(L, a.insertAt ? a.insertAt() : doc.active+1); a.vl.set(i,L); (a.entries=a.entries||[]).push(undoStack[undoStack.length-1]); }
    a.layer=L; for (const [k,X] of a.vl) if (doc.layers.includes(X)) X.visible = k===i; doc.active=doc.layers.indexOf(L);
    L.ctx.clearRect(0,0,doc.w,doc.h); a.apply(L.ctx, a.variants[i]); L.dirty=true; thumbSoon(L); layersChanged(); markDirty(); requestRender(); aiBuild(); return; }
  if (!a.layer || !doc.layers.includes(a.layer)){ a.layer=newLayer(a.layerName); insertLayer(a.layer, a.insertAt ? a.insertAt() : doc.active+1); a.entry=undoStack[undoStack.length-1]; }
  const L=a.layer; L.ctx.clearRect(0,0,doc.w,doc.h); a.apply(L.ctx, a.variants[i]); L.dirty=true; thumbSoon(L); layersChanged(); markDirty(); requestRender(); aiBuild(); }
function aiKeepWords(a){ if (a && a.detail && detailLast) detailLast.words=a.words||''; const f=document.activeElement; if (f && f.closest && f.closest('#aibar')) f.blur(); } // and the keys come back
function aiDone(){ const a=aip; aiKeepWords(a); aip=null; $('#aibar').hidden=true; updateSelBar();
  if (a && a.vl){ const n=[...a.vl.values()].filter(L=>doc.layers.includes(L)).length; layersChanged(); if (n>1){ toast('Оставлено слоёв: '+n+' — выбранный виден, остальные скрыты',2600); requestRender(); return; } }
  if (a && a.layer){ layersChanged(); if (a.doneMsg) toast(a.doneMsg,2600); } requestRender(); }
function aiCancel(){ const a=aip; aiKeepWords(a); aip=null; $('#aibar').hidden=true; if (a){ a.cancelled=true; try{ a.abort&&a.abort.abort(); }catch(e){}
    if (a.vl){ for (const e of (a.entries||[])){ const k=undoStack.indexOf(e); if (k>=0){ undoStack.splice(k,1); histBytes-=e.bytes||0; } } // all variant layers go, with their history steps
      const gone=new Set(a.vl.values()); if ([...gone].some(L=>doc.layers.includes(L))){ doc.layers=doc.layers.filter(L=>!gone.has(L)); doc.active=clamp(doc.active,0,doc.layers.length-1); layersChanged(); } a.layer=null; }
    if (a.layer && doc.layers.includes(a.layer)){ if (undoStack[undoStack.length-1]===a.entry) undo(); else { const k=undoStack.indexOf(a.entry); if (k>=0){ undoStack.splice(k,1); histBytes-=a.entry.bytes||0; } doc.layers.splice(doc.layers.indexOf(a.layer),1); doc.active=clamp(doc.active,0,doc.layers.length-1); layersChanged(); } } }
  updateSelBar(); requestRender(); }
// paste a model-space canvas back into region r, clipped by a doc-space alpha source (canvas or layer)
function pasteClipped(ctx, c, r, clip){ const t=mk(r.w,r.h), tx=ctx2(t); tx.imageSmoothingQuality='high'; tx.drawImage(c,0,0,r.w,r.h);
  if (clip){ tx.globalCompositeOperation='destination-in'; tx.drawImage(clip, r.x,r.y,r.w,r.h, 0,0,r.w,r.h); } ctx.drawImage(t, r.x, r.y); }

/* ---- 1. fit a pasted piece into the scene: the model relights it, only the piece comes back ---- */
function fitIntoScene(){
  if (!doc) return; const L=AL(); if (!L || isGroup(L) || L.kind==='adj' || !L.canvas){ toast('Выбери слой со вставкой'); return; }
  const clip=mk(doc.w,doc.h), cx=ctx2(clip); cx.drawImage(L.canvas,0,0);
  if (L.mask && L.mask.enabled){ cx.globalCompositeOperation='destination-in'; cx.drawImage(L.mask.canvas,0,0); }
  if (sel){ cx.globalCompositeOperation='destination-in'; cx.drawImage(sel.mask,0,0); }
  const b=sel ? selBBox() : contentBBox(clip); if (!b || !b.w){ toast('На слое пусто'); return; }
  if (b.w*b.h > doc.w*doc.h*0.85){ toast('Слой занимает весь кадр — выдели вставку или выбери её слой',3200); return; }
  const r=regionFor(b,0.35), kk=Math.min(1, 3072/Math.max(r.w,r.h)), W=Math.max(64,Math.round(r.w*kk)), H=Math.max(64,Math.round(r.h*kk)); // native size: the answer is not blown up from ~1 MP any more
  const fitRes=()=>{ const Lm=Math.max(W,H); let q = Lm<=1100 ? '2K' : '4K'; if (/seedream/i.test(edProv()==='google'?'':genCfg.orModel||'')) q='2K'; return q; };
  aiOpen({ title:'Вписать в сцену', sub:'«'+L.name+'» · '+W+'×'+H+' → модель '+fitRes(), askWords:'Подсказка', placeholder:'например: закатный свет слева, дым',
    hint:'Модель перерисует вставку под свет сцены, форма и детали остаются. Ложится новым слоем поверх — силу меняй прозрачностью.', goLabel:'Вписать', busyText:'вписываю в сцену…',
    layerName:'Вписано · '+L.name, insertAt:()=>doc.layers.indexOf(L)+1, doneMsg:'Готово. Слишком сильно — убавь прозрачность слоя «Вписано»',
    run:async words=>{ const img=regionImage(r,W,H), mask=maskOf(clip,r,W,H,2);
      const ask='This is a photobash composite. The subject in the middle was pasted in from another photo. Re-render ONLY that pasted subject so it truly belongs in this scene: match the light direction and softness, light colour and temperature, shadow density, bounce light and colour reflections from the surroundings, rim light, contrast, saturation, black levels, film grain, sharpness and depth of field.'
        +(words?' Artist note: '+words+'.':'')+' Keep its silhouette, pose, proportions, face and identity, clothing design and small details exactly the same, do not move or resize it. Do not change the background or anything outside the subject.';
      const out=await orRequest(img, ask, 1, {mask, res:fitRes()});
      return {bitmaps: out.bitmaps.map(b=>expandAlign(img, b, {x:0,y:0,w:W,h:H}).c), cost:out.cost}; }, // models like to nudge the picture by a few pixels — line it back up
    apply:(ctx,c)=>pasteClipped(ctx,c,r,clip) });
}
/* ---- №183 «✦ Переосветить»: the lamps of «Свет» → a light map (black — no new light; colour and brightness — where each lamp's light
   lands, cast shadows included). Picture + map go to the model (OpenRouter / Google), which re-renders the lighting of the frame.
   Variant 1 — light from the model, fine detail from the original (ratio of the blurred pictures: hair, lashes, grain stay);
   variant 2 — the model as it drew it. With a selection — only inside it. ---- */
const RELIGHT={orig:0.35, model:(()=>{ try{ return localStorage.getItem('kadr.relightModel')||''; }catch(_){ return ''; } })()||'google/gemini-nano-banana-3'};
const RELIGHT_MODELS=[['google/gemini-nano-banana-3','Banana 3','gemini-nano-banana-3'],['google/gemini-nano-banana-2.1','2.1','gemini-nano-banana-2.1'],['openai/gpt-image-2.6-flare','GPT 2.6'],['bytedance-seed/seedream-5-5','Seedream']];
function depthMenuOpen(){ // №215 «Фильтр → Глубина…»: was a tool on the left rail; opens the same panel in its own modes (not the lamps)
  if (!doc) return; RELIGHT.open=false;
  if (dep){ if (dep.t.mode==='light'){ lightDrop(); dep.t.mode='sel'; depthBuild(); depthPreview(); } return; }
  if (S.tool==='depth') depthOpen(); else setTool('depth'); }
function lightOpen(){ // №184 «Фильтр → Свет…»: the same panel, straight onto the lamps
  if (!doc) return; if (dep){ if (dep.t.mode!=='light'){ dep.t.mode='light'; depthBuild(); depthPreview(); } return; }
  RELIGHT.open=true; { const c=hexRGB(S.color); if (c[0]*.3+c[1]*.59+c[2]*.11<70 && !(lampMem && lampMem.doc===doc)) setColor('#ffc27a',false); } // a dark brush colour is no light: start warm
  if (S.tool==='depth') depthOpen(); else setTool('depth'); }
function colWord(hex){ const [r,g,b]=hexRGB(hex).map(v=>v/255), mx=Math.max(r,g,b), mn=Math.min(r,g,b), sat=mx?(mx-mn)/mx:0;
  if (sat<0.12) return 'neutral white'; let h=0; const d=mx-mn;
  if (mx===r) h=((g-b)/d+6)%6; else if (mx===g) h=(b-r)/d+2; else h=(r-g)/d+4; h*=60;
  const tone = sat<0.35 ? 'slightly ' : '';
  return tone+(h<15||h>=345?'red':h<40?'warm orange':h<65?'warm golden-yellow':h<160?'green':h<200?'cyan':h<255?'cool blue':h<290?'violet':'magenta-pink'); }
function relightLampText(o, i, t){ const fx=o.lx/doc.w, fy=o.ly/doc.h;
  const hz = fx<0.15?'from the far left':fx<0.4?'from the left':fx>0.85?'from the far right':fx>0.6?'from the right':'from the centre';
  const vt = fy<0.3||o.lh>0.7 ? 'high, shining down' : fy>0.72 ? 'low, shining up from below' : 'at about face height';
  const pw = o.lstr>0.75?'strong':o.lstr>0.4?'medium':'gentle';
  const where = o.lrim ? 'placed BEHIND the subject as a rim / back light '+hz.replace('from the','on the')+' side, outlining the silhouette' : 'in front of the subject, '+hz+', '+vt;
  return 'Light '+(i+1)+': a '+pw+' '+colWord(o.col)+' light (colour '+o.col+'), '+where+(o.lplan==='front'?', lighting ONLY the foreground (the nearest things), the rest stays as it is':o.lplan==='mid'?', lighting ONLY the middle ground':o.lplan==='back'?', lighting ONLY the background (the far distance)':'')+(t.lsoft>0.08?', large and soft':', small and fairly hard, with crisp shadows')+'.'; }
function relightMap(ls){ const W=ls[0].c.width, H=ls[0].c.height, c=mk(W,H), x=ctx2(c), tmp=mk(W,H), tx=ctx2(tmp); x.fillStyle='#000'; x.fillRect(0,0,W,H);
  for (const {o,c:src} of ls){ tx.globalCompositeOperation='copy'; tx.fillStyle=o.col; tx.fillRect(0,0,W,H); tx.globalCompositeOperation='destination-in'; tx.drawImage(src,0,0,W,H); x.globalCompositeOperation='lighter'; x.drawImage(tmp,0,0); }
  x.globalCompositeOperation='source-over'; return c; }
function relightKeepDetail(o, g){ // out = original × blur(model) / blur(original): the model's light, the original's texture
  const W=o.width, H=o.height, N=W*H, od=ctx2(o,{willReadFrequently:true}).getImageData(0,0,W,H).data, gd=ctx2(g,{willReadFrequently:true}).getImageData(0,0,W,H).data;
  const s=Math.max(2, Math.max(W,H)/320), A=new Float32Array(N), B=new Float32Array(N), c=mk(W,H), cx=ctx2(c), id=cx.createImageData(W,H), d=id.data, E=6;
  for (let ch=0;ch<3;ch++){ for (let i=0;i<N;i++){ A[i]=od[i*4+ch]; B[i]=gd[i*4+ch]; } gauss(A,W,H,s); gauss(B,W,H,s);
    for (let i=0;i<N;i++){ const k=Math.min(8,(B[i]+E)/(A[i]+E)); d[i*4+ch]=clamp(Math.round((od[i*4+ch]+E)*k-E),0,255); } }
  for (let i=0;i<N;i++) d[i*4+3]=255; cx.putImageData(id,0,0); return c; }
function relightAI(){
  if (!dep || !depthMap) return; const t=dep.t; lightUpdate();
  const ls=(dep.lampI||[]).slice(); if (!ls.length){ toast(IS_DESK?'Сначала кликни, откуда идёт свет':'Сначала тапни, откуда идёт свет'); return; }
  const lamps=ls.map(x=>x.o), map=relightMap(ls), soft=t.lsoft, clip = sel ? (()=>{ const c=mk(doc.w,doc.h); ctx2(c).drawImage(sel.mask,0,0); return c; })() : null;
  depthClose(); setTool('tap'); // «Фильтр → Свет…» brings these lamps back
  const full={x:0,y:0,w:doc.w,h:doc.h}, k=Math.min(1, 4096/Math.max(doc.w,doc.h)), W=Math.max(64,Math.round(doc.w*k)), H=Math.max(64,Math.round(doc.h*k));
  aiOpen({ title:'Переосветить', sub:lamps.length+(lamps.length>1?' лампы':' лампа')+(clip?' · внутри выделения':' · весь кадр'), askWords:'Подсказка', placeholder:'например: ночь, свет от костра',
    hint:'Вариант 1 — свет от нейросети, детали твои (волосы, кожа, зерно). Вариант 2 — как нарисовала нейросеть. Ложится слоем сверху — силу меняй прозрачностью.',
    goLabel:'Переосветить', busyText:'перерисовываю свет…', layerName:'Свет ✦', insertAt:()=>doc.layers.length, doneMsg:'Готово. Слишком сильно — убавь прозрачность слоя «Свет ✦» или стирай маской',
    rows:box=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Родной свет</label><div></div><span class="v"></span>'; const v=r.lastChild, show=()=>v.textContent=Math.round(RELIGHT.orig*100)+'%'; show();
      hslider(r.children[1], {min:0, max:1, get:()=>RELIGHT.orig, set:x=>{ RELIGHT.orig=x; show(); }}); r.title='Сколько оставить света, который уже есть на картинке'; box.append(r);
      const m=document.createElement('div'); m.className='er'; m.innerHTML='<label>Модель</label><div class="seg" id="relightModel"></div><span></span>';
      m.children[1].style.flexWrap='wrap'; for (const [id,n] of RELIGHT_MODELS){ const b=document.createElement('button'); b.textContent=n; b.title=id; b.dataset.m=id; b.className=RELIGHT.model===id?'on':''; b.onclick=()=>{ RELIGHT.model=id; try{ localStorage.setItem('kadr.relightModel',id); }catch(_){} m.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b)); }; m.children[1].append(b); }
      box.append(m); },
    run:async words=>{ const img=regionImage(full,W,H), o=RELIGHT.orig;
      const keep = o<0.1 ? 'Remove the original lighting completely: the scene is lit only by these new lights and a faint dark ambient.' : o<0.45 ? 'Strongly dim the original lighting (keep about '+Math.round(o*100)+'% of it): the new lights dominate.' : o<0.8 ? 'Keep about '+Math.round(o*100)+'% of the original lighting and add the new lights on top.' : 'Keep the original lighting and add the new lights on top of it.';
      const ask='Relight this picture. Image 1 is the picture to edit. Image 2 is a lighting guide in exactly the same framing: black means no new light; the coloured glow shows where each new light falls, its colour, and how bright it is there; dark gaps inside the glow are cast shadows. '
        +lamps.map((x,i)=>relightLampText(x,i,{lsoft:soft})).join(' ')+' '+keep
        +' Render believable lighting: shading that follows the forms, cast shadows, highlights, bounce light and colour spill onto nearby surfaces.'
        +(words?' Artist note: '+words+'.':'')
        +' Keep everything else exactly the same: composition and framing, pose, faces and identity, expressions, hair, clothing, materials, textures, art style and level of detail. Do not add, remove or move anything. Do not show the lighting guide or any lamps.';
      const RM=RELIGHT_MODELS.find(x=>x[0]===RELIGHT.model)||RELIGHT_MODELS[0], out=await orRequest(img, ask, 1, {refs:[map], res:'2K', model:RM[0], ...(RM[2]?{ggModel:RM[2]}:{})});
      const bm=[]; for (const b of out.bitmaps){ const al=expandAlign(img, b, {x:0,y:0,w:W,h:H}).c; bm.push(relightKeepDetail(img, al), al); }
      return {bitmaps:bm, cost:out.cost}; },
    apply:(ctx,c)=>{ if (clip) pasteClipped(ctx,c,full,clip); else { ctx.imageSmoothingQuality='high'; ctx.drawImage(c,0,0,doc.w,doc.h); } } });
}
/* ---- 2. sketch to render: a rough painted area inside the selection becomes a finished piece ---- */
function sketchRender(){
  if (!sel){ toast('Выдели набросок'); return; } const b=selBBox(); if (!b.w){ toast('Пустое выделение'); return; }
  const selM=mk(doc.w,doc.h); ctx2(selM).drawImage(sel.mask,0,0);
  const r=regionFor(b,0.4), [W,H]=modelSize(r);
  aiOpen({ title:'Набросок в рендер', sub:'отрисовать выделенное', askWords:'Что это', placeholder:'например: бархатная штора, старинный фонарь',
    hint:'Модель отрисует набросок в выделении в стиле и свете кадра, композицию и цвета сохранит. Ложится новым слоем по выделению.', goLabel:'Отрисовать', busyText:'отрисовываю…',
    layerName:'Отрисовка', doneMsg:'Отрисовка легла слоем — край можно подтереть ластиком',
    run:async words=>{ const img=regionImage(r,W,H), mask=maskOf(selM,r,W,H,0);
      const ask='The first image contains a rough, sketchy painted area; the second image is a mask where white marks that area. Turn ONLY the white-marked area into a finished, detailed render that matches the rest of the picture: same style and level of realism, lighting, colour palette, perspective, grain and depth of field.'
        +(words?' It depicts: '+words+'.':'')+' Keep the composition, shapes, placement and main colours of the sketch. Do not change anything outside the marked area.';
      return orRequest(img, ask, 1, {mask, refs:[mask]}); },
    apply:(ctx,c)=>pasteClipped(ctx,c,r,selM) });
}
/* ---- 3. expand the frame: bigger canvas, the new border is generated ---- */
function canvasExpand(t,rr,bt,l){ // in place, undoable: every pixel canvas grows, content shifts by (l,t)
  t=Math.max(0,Math.round(t)); rr=Math.max(0,Math.round(rr)); bt=Math.max(0,Math.round(bt)); l=Math.max(0,Math.round(l));
  if (!(t+rr+bt+l)) return false; const W0=doc.w, H0=doc.h, W1=W0+l+rr, H1=H0+t+bt;
  if (W1*H1>48e6){ toast('Слишком большой холст для iPad'); return false; }
  const grow=(c,fillWhite)=>{ const keep=mk(c.width,c.height); ctx2(keep).drawImage(c,0,0); c.width=W1; c.height=H1; const x=ctx2(c); if (fillWhite){ x.fillStyle='#fff'; x.fillRect(0,0,W1,H1); x.clearRect(l,t,W0,H0); } x.drawImage(keep,l,t); };
  const shrink=c=>{ const keep=mk(W0,H0); ctx2(keep).drawImage(c,l,t,W0,H0,0,0,W0,H0); c.width=W0; c.height=H0; ctx2(c).drawImage(keep,0,0); };
  const each=fn=>{ for (const L of doc.layers){ if (L.canvas) fn(L.canvas,false); if (L.mask && L.mask.canvas) fn(L.mask.canvas,true); } };
  const fix=(w,h)=>{ doc.w=w; doc.h=h; sel=null; if (typeof depthMap!=='undefined') depthMap=null; retouchCache=null; wandCache=null; liveCacheFree(); for (const L of doc.layers){ L.dirty=true; L.saved=false; if (L.ctx) L.ctx=ctx2(L.canvas); if (L.mask) L.mask.ctx=ctx2(L.mask.canvas); }
    if (typeof thumbs!=='undefined') thumbs.clear(); structVer++; contentVer++; fitView(); layersChanged(); updateSelBar(); markDirty(); requestRender(); };
  if (lift) objDone(true);
  const smarts=doc.layers.filter(L=>L.smart).map(L=>[L, L.smart, {src:L.smart.src, M:smartMat([1,0,0,1,l,t], L.smart.M)}]), sRe=()=>{ for (const [L,,n] of smarts){ L.smart=n; smartRender(L); } }, sBack=()=>{ for (const [L,o] of smarts) L.smart=o; };
  each(grow); sRe(); fix(W1,H1);
  pushHist({ undo(){ each(c=>shrink(c)); sBack(); fix(W0,H0); }, redo(){ each(grow); sRe(); fix(W1,H1); }, bytes:(W1*H1-W0*H0)*4*doc.layers.length });
  return {t,r:rr,b:bt,l,W0,H0};
}
function expandDialog(){
  if (!doc || panelBusy()) return;
  const d=dialog(`<h3>Расширить кадр</h3><p>Холст станет больше, а новые края дорисует нейросеть отдельным слоем. Сейчас ${doc.w}×${doc.h}.</p>
    <div class="seg" id="exPre" style="margin:4px 0 10px;flex-wrap:wrap"><button data-p="w">Шире +25%</button><button data-p="h">Выше +25%</button><button data-p="169">Под 16:9</button><button data-p="916">Под 9:16</button><button data-p="43">Под 4:3</button></div>
    <div class="row" style="margin:6px 0"><label>Сверху</label><input type="number" id="exT" value="0" min="0"></div>
    <div class="row" style="margin:6px 0"><label>Снизу</label><input type="number" id="exB" value="0" min="0"></div>
    <div class="row" style="margin:6px 0"><label>Слева</label><input type="number" id="exL" value="0" min="0"></div>
    <div class="row" style="margin:6px 0"><label>Справа</label><input type="number" id="exR" value="0" min="0"></div>
    <p class="kbd" id="exInfo" style="margin:8px 0 0"></p>`,
    [['Расширить', d=>{ const v=id=>+d.querySelector(id).value||0; const e=canvasExpand(v('#exT'),v('#exR'),v('#exB'),v('#exL')); if (!e){ toast('Укажи, на сколько расширять'); return false; } setTimeout(()=>expandFill(e),50); }, true]]);
  const set=(t,b,l,r)=>{ d.querySelector('#exT').value=Math.round(t); d.querySelector('#exB').value=Math.round(b); d.querySelector('#exL').value=Math.round(l); d.querySelector('#exR').value=Math.round(r); info(); };
  const info=()=>{ const v=id=>+d.querySelector(id).value||0; d.querySelector('#exInfo').textContent='Будет '+(doc.w+v('#exL')+v('#exR'))+'×'+(doc.h+v('#exT')+v('#exB')); };
  d.querySelectorAll('input').forEach(i=>{ i.oninput=info; i.style.cssText='flex:1;min-width:0;height:36px;border-radius:12px;border:1px solid var(--line);background:var(--field);padding:0 12px;color:var(--fg);font:inherit'; }); info();
  d.querySelectorAll('#exPre button').forEach(b=>b.onclick=()=>{ const W=doc.w, H=doc.h, p=b.dataset.p;
    if (p==='w') set(0,0,W*0.125,W*0.125); else if (p==='h') set(H*0.125,H*0.125,0,0);
    else { const [a1,a2]= p==='169'?[16,9]:p==='916'?[9,16]:[4,3], t=a1/a2;
      if (W/H < t){ const add=H*t-W; set(0,0,add/2,add/2); } else { const add=W/t-H; set(add/2,add/2,0,0); } } });
}
function expandFill(e){
  const W1=doc.w, H1=doc.h, r={x:0,y:0,w:W1,h:H1}, [W,H]=modelSize(r);
  const border=mk(W1,H1), bx=ctx2(border); bx.fillStyle='#fff'; bx.fillRect(0,0,W1,H1); bx.clearRect(e.l,e.t,e.W0,e.H0);
  const ov=Math.max(6,Math.round(Math.max(e.W0,e.H0)*0.015)); // the seam: a little overlap into the old picture, feathered
  const soft=mk(W1,H1), sx=ctx2(soft); sx.fillStyle='#fff'; sx.fillRect(0,0,W1,H1); const inner=mk(W1,H1), ix=ctx2(inner); ix.fillStyle='#fff'; ix.fillRect(e.l+ov,e.t+ov,e.W0-2*ov,e.H0-2*ov);
  sx.globalCompositeOperation='destination-out'; sx.drawImage(softBlur(inner,ov*0.6),0,0);
  const run=async words=>{ const img=regionImage(r,W,H), mask=mk(W,H), mx=ctx2(mask); mx.fillStyle='#000'; mx.fillRect(0,0,W,H); mx.drawImage(border,0,0,W,H);
    const fluxPrompt='Seamless natural extension of the scene beyond the original frame: continue the environment, architecture, lighting, perspective and grain.'+(words?' '+words+'.':'');
    if (genCfg.provider==='fal' && String(genCfg.falKey||'').trim()) return falFill({r,W,H,img,mask}, fluxPrompt, 2);
    // Nano Banana keeps flat magenta as "part of the picture" — so the new area gets a blurred stretch of the picture instead:
    // the model sees a believable but soft border and is asked to repaint it sharp; the result is then lined up with the original
    const ib={x:e.l*W/W1, y:e.t*H/H1, w:e.W0*W/W1, h:e.H0*H/H1};
    const st=mk(W,H), stx=ctx2(st); stx.imageSmoothingQuality='high'; stx.drawImage(img, ib.x,ib.y,ib.w,ib.h, 0,0,W,H); stx.drawImage(img, ib.x,ib.y,ib.w,ib.h, ib.x,ib.y,ib.w,ib.h);
    const pad=mk(W,H), px=ctx2(pad); px.imageSmoothingQuality='high'; px.drawImage(softBlur(st, Math.max(W,H)*0.03),0,0); px.fillStyle='rgba(0,0,0,.08)'; px.fillRect(0,0,W,H);
    px.drawImage(img, ib.x,ib.y,ib.w,ib.h, ib.x,ib.y,ib.w,ib.h);
    const pct=v=>Math.round(v*100)+'%';
    const ask='This picture was padded to a larger canvas. The sharp rectangle (left '+pct(ib.x/W)+', top '+pct(ib.y/H)+', width '+pct(ib.w/W)+', height '+pct(ib.h/H)+' of the frame) is the original image. Everything outside it is only a blurry placeholder. Repaint the blurry placeholder areas as a sharp, detailed, seamless continuation of the scene — environment, architecture, objects cut by the original frame, people, lighting, perspective, colour and film grain, matching the original sharpness exactly.'+(words?' Artist note: '+words+'.':'')+' Keep the original rectangle unchanged, in exactly the same place and size: same framing, no zoom, no crop, no shift. Output the whole canvas.';
    const res=await orRequest(pad, ask, 1, {mask});
    res.bitmaps=res.bitmaps.map(c=>{ const a=expandAlign(img, c, ib); if (a.soft) setTimeout(()=>toast('Модель оставила новые края размытыми — попробуй «↻ Ещё»',4000),1500); return a.c; });
    return res; };
  aiOpen({ title:'Расширить кадр', sub:'дорисовываю края', askWords:'Что по краям', placeholder:'можно оставить пустым', goLabel:'Дорисовать', busyText:'дорисовываю края…', auto:true,
    hint:'Сначала края дорисовываются по всей картинке целиком (~1 Мп), поэтому на большом холсте они мягче оригинала — «✦ Детализировать края» пройдёт их по частям в полном разрешении.',
    extra:()=>{ const n=expandTiles(W1,H1,e).length; return (W1*H1>1.3e6 && n) ? ['✦ Детализировать края ('+n+')', ()=>expandRefine(aip,e,soft), 'Пройти новые края по частям в полном разрешении: '+n+' запросов к модели, параллельно по 4'] : null; },
    layerName:'Расширение кадра', insertAt:()=>doc.layers.length, doneMsg:'Края легли верхним слоем — его можно подтереть или подвинуть',
    run, apply:(ctx,c)=>{ const t=mk(W1,H1), tx=ctx2(t); tx.imageSmoothingQuality='high'; tx.drawImage(c,0,0,W1,H1); tx.globalCompositeOperation='destination-in'; tx.drawImage(soft,0,0); ctx.drawImage(t,0,0); } });
}
/* expand v2: the first pass is drawn over the whole picture at ~1 MP, so on a big canvas the new edges are soft.
   «Детализировать края» walks the new area in overlapping ~1 MP tiles at full resolution: each tile = sharp original +
   the first pass, the model repaints only detail (composition, colours and light stay), the tile is lined up, colour-matched
   and feathered into its neighbours. The result is one more variant, so «Готово» / «Отмена» / switching variants still work. */
function expandTiles(W1, H1, e){
  const inNew=(x,y,w,h)=>!(x>=e.l+8 && y>=e.t+8 && x+w<=e.l+e.W0-8 && y+h<=e.t+e.H0-8); // tile touches the new area
  let T=Math.round(Math.sqrt(orMP())), tiles=[];
  for (let pass=0; pass<6; pass++){
    const tw=Math.min(T,W1), th=Math.min(T,H1), ov=Math.round(Math.min(tw,th)*0.14);
    const xs=[], ys=[]; for (let x=0;;x+=tw-ov){ if (x+tw>=W1){ xs.push(W1-tw); break; } xs.push(x); } for (let y=0;;y+=th-ov){ if (y+th>=H1){ ys.push(H1-th); break; } ys.push(y); }
    tiles=[]; for (const y of ys) for (const x of xs) if (inNew(x,y,tw,th)) tiles.push({x,y,w:tw,h:th,ov});
    if (tiles.length<=16) break; T=Math.round(T*1.25);
  }
  return tiles;
}
async function expandRefine(a, e, soft){
  const W1=doc.w, H1=doc.h, cur=a.variants[a.idx]; if (!cur || !a.layer) return;
  if (!edReady()){ toast('Детализации нужен ключ OpenRouter или Google AI Studio в ⚙',3000); return; }
  const tiles=expandTiles(W1,H1,e); if (!tiles.length){ toast('Новых краёв нет',1500); return; }
  const base=regionImage({x:0,y:0,w:W1,h:H1}, W1, H1); // what she sees now: sharp original + first pass, full resolution
  const out=mk(W1,H1), ox=ctx2(out); ox.imageSmoothingQuality='high'; ox.drawImage(cur,0,0,W1,H1);
  const ask='This is a crop of a larger high-resolution illustration. Parts of it are soft and blurry because they were upscaled from a low-resolution draft. Redraw the whole crop with crisp, high-resolution detail and texture that matches the sharpest areas of the crop. Keep EXACTLY the same composition, shapes, object positions, perspective, colours, lighting and framing — no new objects, nothing removed, no zoom, no shift. Return the same crop, only sharper and more detailed.';
  a.cancelled=false; netSess=a; let done=0, cost=0, fails=0;
  const upd=()=>{ a.busy='детализирую края: '+done+' из '+tiles.length+'…'; aiBuild(); }; upd();
  const one=async t=>{
    const src=mk(t.w,t.h); ctx2(src).drawImage(base, t.x,t.y,t.w,t.h, 0,0,t.w,t.h);
    let res; try{ res=await orRequest(src, ask, 1); }catch(err){ if (a.cancelled || err.message==='cancel') throw err; fails++; console.warn('tile', err); done++; upd(); return; }
    if (a.cancelled) throw new Error('cancel');
    cost+=res.cost||0; let c=expandAlign(src, res.bitmaps[0], {x:t.w*0.05,y:t.h*0.05,w:t.w*0.9,h:t.h*0.9}).c;
    // colour: keep the tile's average colour exactly (the model drifts a little per tile and the seams would show)
    const S=64, m=cv=>{ const q=mk(S,S), x=ctx2(q,{willReadFrequently:true}); x.drawImage(cv,0,0,S,S); const d=x.getImageData(0,0,S,S).data, s=[0,0,0]; for (let i=0;i<d.length;i+=4){ s[0]+=d[i]; s[1]+=d[i+1]; s[2]+=d[i+2]; } return s.map(v=>v/(S*S)); };
    const ms=m(src), mo=m(c), g=[0,1,2].map(i=> mo[i]>1 ? clamp(ms[i]/mo[i],0.8,1.25) : 1);
    if (g.some(v=>Math.abs(v-1)>0.004)){ const x=ctx2(c,{willReadFrequently:true}), id=x.getImageData(0,0,t.w,t.h), d=id.data; for (let i=0;i<d.length;i+=4){ d[i]*=g[0]; d[i+1]*=g[1]; d[i+2]*=g[2]; } x.putImageData(id,0,0); }
    // feather inner edges into the neighbours
    const f=mk(t.w,t.h), fx=ctx2(f), ov=t.ov; fx.fillStyle='#fff'; fx.fillRect(0,0,t.w,t.h); fx.globalCompositeOperation='destination-in';
    const ramp=(x0,y0,x1,y1)=>{ const gr=fx.createLinearGradient(x0,y0,x1,y1); gr.addColorStop(0,'rgba(255,255,255,0)'); gr.addColorStop(1,'#fff'); fx.fillStyle=gr; fx.fillRect(0,0,t.w,t.h); };
    if (t.x>0) ramp(0,0,ov,0); if (t.y>0) ramp(0,0,0,ov); if (t.x+t.w<W1) ramp(t.w,0,t.w-ov,0); if (t.y+t.h<H1) ramp(0,t.h,0,t.h-ov);
    const cx=ctx2(c); cx.globalCompositeOperation='destination-in'; cx.drawImage(f,0,0); cx.globalCompositeOperation='source-over';
    t.c=c; done++; upd();
  };
  try{
    const q=tiles.slice(), N=Math.min(4,q.length); await Promise.all(Array.from({length:N}, async()=>{ while (q.length){ await one(q.shift()); } }));
  }catch(err){ netSess=null; a.busy=null; if (aip===a) aiBuild(); if (err.message!=='cancel') toast('Детализация: '+err.message,4000); return; }
  netSess=null; a.busy=null; if (aip!==a) return;
  for (const t of tiles) if (t.c) ox.drawImage(t.c, t.x, t.y); // in reading order: later tiles feather over earlier ones
  ox.globalCompositeOperation='destination-in'; ox.drawImage(soft,0,0); ox.globalCompositeOperation='source-over';
  a.cost+=cost; a.variants.push(out); aiPick(a.variants.length-1);
  toast('Края детализированы: '+(tiles.length-fails)+' из '+tiles.length+' частей'+(cost?' · $'+cost.toFixed(2):'')+(fails?' · часть не ответила — повтори':''),3500);
}

/* line the model's frame up with the original (models like to zoom or nudge a little) and check the new edges are really drawn */
function expandAlign(ref, out, ib){
  const S=220/Math.max(ref.width,ref.height), w=Math.max(8,Math.round(ref.width*S)), h=Math.max(8,Math.round(ref.height*S));
  const gray=c=>{ const t=mk(w,h), x=ctx2(t,{willReadFrequently:true}); x.imageSmoothingQuality='high'; x.drawImage(c,0,0,w,h); const d=x.getImageData(0,0,w,h).data, a=new Float32Array(w*h); for (let i=0;i<w*h;i++) a[i]=d[4*i]*.3+d[4*i+1]*.59+d[4*i+2]*.11; return a; };
  const A=gray(ref), B=gray(out), x0=Math.ceil(ib.x*S)+3, y0=Math.ceil(ib.y*S)+3, x1=Math.floor((ib.x+ib.w)*S)-3, y1=Math.floor((ib.y+ib.h)*S)-3, cx=w/2, cy=h/2;
  let mA=0,n=0; for (let y=y0;y<y1;y+=2) for (let x=x0;x<x1;x+=2){ mA+=A[y*w+x]; n++; } mA/=Math.max(1,n);
  const err=(s,dx,dy)=>{ let e=0, m=0, k=0; const vals=[]; for (let y=y0;y<y1;y+=2) for (let x=x0;x<x1;x+=2){ const bx=Math.round((x-cx-dx)/s+cx), by=Math.round((y-cy-dy)/s+cy); if (bx<0||by<0||bx>=w||by>=h) continue; const v=B[by*w+bx]; vals.push(A[y*w+x], v); m+=v; k++; }
    if (k<20) return 1e18; m/=k; for (let i=0;i<vals.length;i+=2){ const q=(vals[i]-mA)-(vals[i+1]-m); e+=q*q; } return e/k; };
  let best={s:1,dx:0,dy:0,e:err(1,0,0)};
  for (const s of [0.9,0.93,0.96,0.98,1,1.02,1.04,1.07,1.1]) for (let dy=-9;dy<=9;dy+=3) for (let dx=-9;dx<=9;dx+=3){ const v=err(s,dx,dy); if (v<best.e) best={s,dx,dy,e:v}; }
  for (const s of [best.s-0.01,best.s,best.s+0.01]) for (let dy=best.dy-2;dy<=best.dy+2;dy++) for (let dx=best.dx-2;dx<=best.dx+2;dx++){ const v=err(s,dx,dy); if (v<best.e) best={s,dx,dy,e:v}; }
  let c=out; if (best.s!==1 || best.dx || best.dy){ c=mk(out.width,out.height); const x=ctx2(c), k=out.width/w; x.imageSmoothingQuality='high';
    x.setTransform(best.s,0,0,best.s, out.width/2*(1-best.s)+best.dx*k, out.height/2*(1-best.s)+best.dy*k); x.drawImage(out,0,0); }
  // are the new edges drawn, or still the soft placeholder? compare fine detail outside vs inside the original
  const C=gray(c); let din=0,nin=0,dout=0,nout=0;
  for (let y=1;y<h-1;y++) for (let x=1;x<w-1;x++){ const i=y*w+x, l=Math.abs(4*C[i]-C[i-1]-C[i+1]-C[i-w]-C[i+w]); if (x>=x0&&x<x1&&y>=y0&&y<y1){ din+=l; nin++; } else if (x<x0-4||x>=x1+4||y<y0-4||y>=y1+4){ dout+=l; nout++; } }
  return {c, s:best.s, dx:best.dx, dy:best.dy, soft: nout>50 && nin>0 && (dout/nout) < 0.3*(din/nin)};
}
/* ---- 4. art director: a vision model looks at the frame and leaves numbered notes on the canvas ---- */
let crit=null;
const plur=(n,a,b,c)=>{ const m10=n%10, m100=n%100; return m10===1&&m100!==11 ? a : m10>=2&&m10<=4&&(m100<10||m100>=20) ? b : c; };
function artDirector(){ // the panel opens first: mode, then «Разобрать»
  if (!doc) return; if (crit){ $('#critbar').hidden=false; critBuild(); dockPlace($('#critbar')); return; }
  crit={idle:true, notes:[], summary:'', sel:-1}; critBuild(); $('#critbar').hidden=false; dockPlace($('#critbar')); }
async function critRun(){
  if (!doc || !orNeed()) return; if (crit && crit.busy) return;
  const mode=genCfg.critDeep ? 'deep' : 'fast', CM=CRIT_MODELS[mode];
  const k=Math.min(1,(mode==='deep'?2048:1568)/Math.max(doc.w,doc.h)), W=Math.round(doc.w*k), H=Math.round(doc.h*k); // the deep one gets more pixels to look at
  const img=regionImage({x:0,y:0,w:doc.w,h:doc.h},W,H);
  crit={busy:true, notes:[], summary:'', sel:-1, mode, t0:Date.now()}; critBuild(); $('#critbar').hidden=false; dockPlace($('#critbar'));
  const ask='Ты — арт-директор визуальных новелл. Перед тобой кат-сцена (иллюстрация) в работе: фотобаш плюс нейросети. Разбери кадр по-деловому и по-русски: свет и тени (согласованность источников, контактные тени), перспектива и масштаб, анатомия и позы, композиция и читаемость главного, цвет и тон, стыки фотобаша и следы нейросети (лишние пальцы, кривой текст, мыло, повторяющиеся текстуры). Только реальные проблемы, от важных к мелким, не больше 8. Ответь ТОЛЬКО JSON: {"summary":"одна-две фразы общего впечатления","notes":[{"x":0..1,"y":0..1,"r":0..0.5,"kind":"свет|перспектива|анатомия|композиция|цвет|стык|деталь","title":"коротко","text":"что не так и как поправить, 1–2 предложения"}]} где x,y — центр проблемного места в долях ширины и высоты, r — радиус области в долях ширины.';
  const body={model: mode==='deep' ? CM.or : (genCfg.orVision||CM.or), messages:[{role:'user', content:[{type:'text', text:ask},{type:'image_url', image_url:{url:img.toDataURL('image/jpeg',0.9)}}]}], response_format:{type:'json_object'}, temperature:0.3};
  const c0=crit; netSess=c0;
  try{
    let r={}, txt='';
    const ms = mode==='deep' ? 360000 : 120000; // Argon thinks before it answers
    if (edProv()==='google') txt=await ggVision(ask, body.messages[0].content[1].image_url.url, {json:true, model:CM.gg, ms});
    else { r=await (await netFetch(orBaseUrl()+'/api/v1/chat/completions',{method:'POST', headers:{'Authorization':'Bearer '+genCfg.orKey.trim(),'Content-Type':'application/json'}, body:JSON.stringify(body)},ms)).json();
      txt=(r.choices&&r.choices[0]&&r.choices[0].message&&r.choices[0].message.content)||''; } const m=String(txt).match(/\{[\s\S]*\}/); if (!m) throw new Error('модель ответила не по форме');
    const j=JSON.parse(m[0]); if (crit!==c0) return;
    c0.summary=String(j.summary||''); c0.notes=(j.notes||[]).slice(0,8).map(n=>({x:clamp(+n.x||0.5,0,1)*doc.w, y:clamp(+n.y||0.5,0,1)*doc.h, r:clamp(+n.r||0.06,0.02,0.5)*doc.w, kind:String(n.kind||''), title:String(n.title||''), text:String(n.text||'')}));
    c0.cost=r.usage&&r.usage.cost; c0.secs=Math.round((Date.now()-c0.t0)/1000);
  }catch(e){ if (e.message!=='cancel'){ console.error(e); toast('Арт-директор: '+e.message,4500); } if (crit===c0){ crit=null; $('#critbar').hidden=true; } return; }
  finally{ netSess=null; }
  c0.busy=false; critBuild(); requestRender();
}
function critBuild(){ const c=crit, box=$('#critbar'); if (!c) return; box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Арт-директор <span></span>'; head.lastChild.textContent= c.idle ? 'разбор всего кадра' : c.busy ? (c.mode==='deep' ? 'Argon разбирает кадр — это может занять пару минут…' : 'смотрю кадр…') : c.notes.length ? c.notes.length+' '+plur(c.notes.length,'замечание','замечания','замечаний')+(c.cost?' · $'+c.cost.toFixed(3):'') : 'серьёзных замечаний нет'; box.append(head);
  { const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Разбор</label><div class="seg"><button data-m="fast">Быстрый · Flash</button><button data-m="deep">Глубокий · Argon</button></div>';
    r.querySelectorAll('button').forEach(b=>{ b.classList.toggle('on', (b.dataset.m==='deep')===!!genCfg.critDeep); b.disabled=c.busy;
      b.onclick=()=>{ const deep=b.dataset.m==='deep'; if (deep===!!genCfg.critDeep) return; genCfg.critDeep=deep; genSave(); if (c.idle){ critBuild(); return; } crit=null; critRun(); }; });
    box.append(r);
    if (!c.busy && c.mode){ const g=document.createElement('div'); g.className='gh'; g.textContent=(c.mode==='deep'?'Глубокий разбор · Gemini 4 Argon':'Быстрый разбор · Gemini Flash')+(c.secs?' · '+c.secs+' с':'')+(c.mode==='fast'?' · для разбора глубже переключи на Argon (дольше и дороже)':''); box.append(g); } }
  if (c.summary){ const s=document.createElement('div'); s.className='gh'; s.style.fontSize='13px'; s.textContent=c.summary; box.append(s); }
  const list=document.createElement('div'); list.className='crl';
  c.notes.forEach((n,i)=>{ const b=document.createElement('button'); b.className='crn'+(i===c.sel?' on':''); b.innerHTML='<b></b><span><i></i><em></em></span>'; b.firstChild.textContent=i+1; b.querySelector('i').textContent=n.title+(n.kind?' · '+n.kind:''); b.querySelector('em').textContent=n.text;
    b.onclick=()=>{ c.sel = c.sel===i ? -1 : i; critBuild(); requestRender(); }; list.append(b); }); box.append(list);
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  const again=document.createElement('button'); again.textContent='↻ Ещё раз'; again.onclick=()=>{ crit=null; critRun(); }; again.disabled=c.busy;
  const close=document.createElement('button'); close.textContent= c.busy ? 'Остановить' : 'Закрыть'; close.onclick=()=>{ if (crit){ crit.cancelled=true; try{ crit.abort&&crit.abort.abort(); }catch(e){} } crit=null; $('#critbar').hidden=true; requestRender(); };
  if (c.idle){ const go=document.createElement('button'); go.className='pri'; go.textContent='Разобрать'; go.onclick=()=>{ crit=null; critRun(); };
    if (doc && doc.notes && doc.notes.items.length){ const un=document.createElement('button'); un.textContent='Убрать заметки с полей'; un.onclick=()=>{ notesSet(null); critBuild(); }; foot.append(un); }
    foot.append(sp, close, go); box.append(foot); return; }
  if (!c.busy && c.notes.length){ const pin=document.createElement('button'); pin.className='alt'; pin.textContent='📌 На поля'; pin.title='Оставить замечания рядом с картинкой, на серой области — свериться во время работы';
    pin.onclick=()=>{ if (doc.notes && doc.notes.items.some(x=>x.done) && !confirm('Заменить старые заметки (с отметками «сделано») новыми?')) return; notesSet({summary:c.summary, mode:c.mode, t:Date.now(), items:c.notes.map(n=>({x:n.x,y:n.y,r:n.r,title:n.title,kind:n.kind,text:n.text}))}); crit=null; $('#critbar').hidden=true; requestRender(); toast('Замечания на полях — переключить: кнопка «Заметки» у счётчиков',2600); };
    foot.append(pin); }
  foot.append(sp, again, close); box.append(foot); }
/* ---- art director's notes kept beside the picture (on the grey), saved with the document ---- */
var notesDocRef;
function notesSet(n){ if (!doc) return; doc.notes=n; doc.notesHide=false; markDirty(); notesRender(); requestRender(); }
function notesPos(){ try{ return JSON.parse(localStorage.getItem('proyavka.notesPos')||'null'); }catch(e){ return null; } }
function notesPosSet(p){ try{ if (p) localStorage.setItem('proyavka.notesPos', JSON.stringify(p)); else localStorage.removeItem('proyavka.notesPos'); }catch(e){} }
function notesRedraw(){ const box=$('#notesCard'); if (box) box.dataset.t=''; markDirty(); notesRender(); requestRender(); }
function notesRender(){ let box=$('#notesCard'), chip=$('#notesChip');
  if (!box){ box=document.createElement('div'); box.id='notesCard'; $('#stage').append(box); chip=document.createElement('span'); chip.id='notesChip'; chip.title='Заметки арт-директора — показать / спрятать'; $('#status').append(chip);
    chip.onclick=()=>{ if (!doc||!doc.notes) return; doc.notesHide=!doc.notesHide; notesRender(); requestRender(); };
    // №84/85: drag the card by its head; №85 — smooth (transform per frame, no blur while moving), card lifts, dashed outline marks where it came from
    let d=null;
    box.addEventListener('pointerdown', e=>{ if (!e.target.closest('.nh') || e.target.closest('button') || e.button>0) return; const r=box.getBoundingClientRect(), st=$('#stage').getBoundingClientRect();
      d={id:e.pointerId, x0:r.left-st.left, y0:r.top-st.top, px:e.clientX, py:e.clientY, st, w:r.width, h:r.height, moved:false}; try{ box.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
    box.addEventListener('pointermove', e=>{ if (!d || e.pointerId!==d.id) return; d.cx=e.clientX; d.cy=e.clientY;
      if (!d.moved){ if (Math.hypot(d.cx-d.px,d.cy-d.py)<3) return; d.moved=true; box.classList.add('drag'); notesGhost({x:d.x0,y:d.y0,w:d.w,h:d.h}); }
      if (d.raf) return; d.raf=requestAnimationFrame(()=>{ if (!d) return; d.raf=0;
        const x=Math.max(0,Math.min(d.st.width-60, d.x0+d.cx-d.px)), y=Math.max(0,Math.min(d.st.height-40, d.y0+d.cy-d.py));
        box.style.transform='translate3d('+(x-d.x0)+'px,'+(y-d.y0)+'px,0)'; d.p={x:Math.round(x), y:Math.round(y), w:Math.round(d.w)}; }); });
    const up=e=>{ if (!d || e.pointerId!==d.id) return; const p=d.p; if (d.raf) cancelAnimationFrame(d.raf); d=null; box.classList.remove('drag'); box.style.transform=''; notesGhost(null);
      if (p){ box.style.left=p.x+'px'; box.style.top=p.y+'px'; notesPosSet(p); box.dataset.t=''; notesRender(); } };
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up); }
  const n=doc && doc.notes; chip.hidden=!n; box.hidden=!n || doc.notesHide; notesDot(); if (!n) return;
  const done=n.items.filter(it=>it.done).length, left=n.items.length-done;
  chip.textContent='📌 Заметки '+(done ? left+' из '+n.items.length : n.items.length)+(doc.notesHide?' · скрыты':'');
  if (box.dataset.t!==String(n.t)){ box.dataset.t=String(n.t); box.textContent='';
    const pinned=!!notesPos();
    const h=document.createElement('div'); h.className='nh'; h.title='Тяни за заголовок, чтобы переставить';
    h.innerHTML='<b>Арт-директор</b><span></span><button class="np">📌</button><button title="Свернуть в кружок (нажми его, чтобы развернуть)">—</button><button title="Убрать заметки">×</button>';
    h.querySelector('span').textContent=(n.mode==='deep'?'Argon':'Flash')+(done?' · ✓ '+done+'/'+n.items.length:'');
    const [pb,hb,xb]=h.querySelectorAll('button'); pb.classList.toggle('on',pinned);
    pb.title= pinned ? 'Закреплено здесь — нажми, чтобы снова ставить рядом с картинкой' : 'Сейчас стоит рядом с картинкой. Перетащи за заголовок — и окно останется там';
    pb.onclick=()=>{ if (notesPos()){ notesPosSet(null); } else { const r=box.getBoundingClientRect(), st=$('#stage').getBoundingClientRect(); notesPosSet({x:Math.round(r.left-st.left), y:Math.round(r.top-st.top), w:Math.round(r.width)}); } box.dataset.t=''; notesRender(); };
    hb.onclick=()=>{ doc.notesHide=true; markDirty(); notesRender(); requestRender(); }; xb.onclick=()=>{ notesSet(null); };
    box.append(h);
    if (n.summary){ const sh=document.createElement('button'); sh.className='nsh'; sh.textContent=(n.sumHide?'▸':'▾')+' Резюме по кадру'; sh.onclick=()=>{ n.sumHide=!n.sumHide; notesRedraw(); }; box.append(sh);
      if (!n.sumHide){ const sm=document.createElement('p'); sm.className='ns'; sm.textContent=n.summary; box.append(sm); } }
    n.items.forEach((it,i)=>{ if (it.done && n.hideDone) return;
      const d=document.createElement('div'); d.className='ni'+(it.done?' done':''); d.innerHTML='<b></b><div><i></i><em></em></div><button class="nk"></button>'; d.firstChild.textContent=i+1;
      d.querySelector('i').textContent=it.title+(it.kind?' · '+it.kind:''); d.querySelector('em').textContent=it.text;
      const k=d.querySelector('.nk'); k.textContent='✓'; k.title= it.done ? 'Сделано — нажми, чтобы вернуть в работу' : 'Отметить как сделанное'; k.classList.toggle('on',!!it.done);
      k.onclick=e=>{ e.stopPropagation(); it.done=!it.done; if (it.done && doc.notesSel===i) doc.notesSel=-1; notesRedraw(); };
      d.onclick=()=>{ doc.notesSel = doc.notesSel===i ? -1 : i; box.querySelectorAll('.ni').forEach(e=>e.classList.toggle('on',+e.dataset.i===doc.notesSel)); requestRender(); };
      d.dataset.i=i; d.classList.toggle('on', i===doc.notesSel); box.append(d); });
    if (done){ const t=document.createElement('button'); t.className='nsh'; t.textContent= n.hideDone ? '▸ Показать сделанные ('+done+')' : '▾ Скрыть сделанные ('+done+')'; t.onclick=()=>{ n.hideDone=!n.hideDone; notesRedraw(); }; box.append(t); }
    if (n.items.length && !left){ const ok=document.createElement('p'); ok.className='ns'; ok.textContent='Все замечания отмечены как сделанные.'; box.append(ok); } }
  notesLayout(); }
function notesLayout(){ const box=$('#notesCard'); if (!box || !doc || !doc.notes) return; if (box.classList.contains('drag')) return;
  const r=notesRect(); if (!r) return; notesDotPlace(r); if (box.hidden) return;
  Object.assign(box.style,{left:r.x+'px', top:r.y+'px', width:r.w+'px', maxHeight:r.mh+'px'}); }
// where the card stands (stage coords) — also used to put the round button when it is folded (№85)
function notesRect(){ if (!doc) return null; const st=$('#stage').getBoundingClientRect(), m=viewM();
  const p=notesPos(); if (p){ const w=Math.max(220,Math.min(420,p.w||300)), x=Math.max(0,Math.min(st.width-60,p.x)), y=Math.max(0,Math.min(st.height-40,p.y));
    return {x, y, w, mh:Math.max(120,st.height-y-12)}; }
  const xs=[[0,0],[doc.w,0],[0,doc.h],[doc.w,doc.h]].map(([x,y])=>m[0]*x+m[2]*y+m[4]), right=Math.max(...xs), left=Math.min(...xs);
  const rr=$('#airail'), ly=$('#layers'), edgeR=(rr && rr.offsetParent ? rr.getBoundingClientRect().left : !ly.hidden ? ly.getBoundingClientRect().left : st.right)-st.left-10;
  const edgeL=$('#rail').getBoundingClientRect().right-st.left+10, top=Math.max(8, $('#status').getBoundingClientRect().bottom-st.top+10);
  const roomR=edgeR-(right+14), roomL=(left-14)-edgeL; let w, x;
  if (roomR>=220){ w=Math.min(320,roomR); x=right+14; } else if (roomL>=220){ w=Math.min(320,roomL); x=left-14-w; } else { w=300; x=edgeR-w; } // no grey left: float at the side
  return {x, y:top, w, mh:st.height-top-12}; }
function notesGhost(r){ let g=$('#notesGhost'); if (!r){ if (g) g.remove(); return; }
  if (!g){ g=document.createElement('div'); g.id='notesGhost'; $('#stage').append(g); } Object.assign(g.style,{left:r.x+'px', top:r.y+'px', width:r.w+'px', height:r.h+'px'}); }
// №85: folded card leaves a round button at its top-right corner; click — unfold, drag — move (the card opens there)
function notesDot(){ let b=$('#notesDot'); const n=doc && doc.notes, show=!!n && !!doc.notesHide;
  if (!show){ if (b) b.hidden=true; return; }
  if (!b){ b=document.createElement('button'); b.id='notesDot'; b.title='Арт-директор — развернуть заметки (можно перетащить)'; b.setAttribute('aria-label','Развернуть заметки арт-директора');
    b.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5h16v10H10l-4.5 3.5v-3.5H4z"/><path d="M8 9.5h8M8 12h5"/></svg><i></i>';
    $('#stage').append(b); let d=null;
    b.addEventListener('pointerdown', e=>{ if (e.button>0) return; const r=b.getBoundingClientRect(), st=$('#stage').getBoundingClientRect(); d={id:e.pointerId, x0:r.left-st.left, y0:r.top-st.top, px:e.clientX, py:e.clientY, st, moved:false}; try{ b.setPointerCapture(e.pointerId); }catch(_){} e.preventDefault(); });
    b.addEventListener('pointermove', e=>{ if (!d || e.pointerId!==d.id) return; if (!d.moved && Math.hypot(e.clientX-d.px,e.clientY-d.py)<4) return; d.moved=true; b.classList.add('drag');
      const x=Math.max(0,Math.min(d.st.width-38, d.x0+e.clientX-d.px)), y=Math.max(0,Math.min(d.st.height-38, d.y0+e.clientY-d.py)); b.style.transform='translate3d('+(x-d.x0)+'px,'+(y-d.y0)+'px,0)'; d.x=x; d.y=y; });
    const up=e=>{ if (!d || e.pointerId!==d.id) return; const dd=d; d=null; b.classList.remove('drag'); b.style.transform='';
      if (dd.moved){ const r=notesRect(), w=r?r.w:300; notesPosSet({x:Math.round(dd.x+38-w), y:Math.round(dd.y), w:Math.round(w)}); notesLayout(); return; }
      if (e.type==='pointerup' && doc && doc.notes){ doc.notesHide=false; markDirty(); notesRender(); requestRender(); } };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); }
  const left=n.items.filter(it=>!it.done).length, i=b.querySelector('i'); i.textContent= left ? left : '✓'; i.classList.toggle('ok',!left);
  b.hidden=false; const r=notesRect(); if (r) notesDotPlace(r); }
function notesDotPlace(r){ const b=$('#notesDot'); if (!b || b.hidden || b.classList.contains('drag')) return; b.style.left=Math.max(0,r.x+r.w-38)+'px'; b.style.top=r.y+'px'; }
function notesOverlay(ox){ if (!doc || !doc.notes || doc.notesHide) return; const m=viewM(), sc=Math.hypot(m[0],m[1]);
  doc.notes.items.forEach((n,i)=>{ if (n.done && doc.notes.hideDone) return; const [x,y]=toScr(n.x,n.y), on=i===doc.notesSel, R=Math.max(12,n.r*sc);
    ox.save(); if (n.done && !on) ox.globalAlpha=0.35; ox.shadowColor='rgba(0,0,0,.6)'; ox.shadowBlur=4;
    if (on){ ox.lineWidth=2; ox.setLineDash([6,5]); ox.strokeStyle='rgba(255,179,92,.9)'; ox.beginPath(); ox.arc(x,y,R,0,Math.PI*2); ox.stroke(); ox.setLineDash([]); }
    const bx=on?x+R*0.71:x, by=on?y-R*0.71:y; ox.fillStyle=on?'#ffb35c':'rgba(255,179,92,.78)'; ox.beginPath(); ox.arc(bx,by,9,0,Math.PI*2); ox.fill(); ox.shadowBlur=0; ox.fillStyle='#1b1208'; ox.font='600 11px system-ui'; ox.textAlign='center'; ox.textBaseline='middle'; ox.fillText(String(i+1),bx,by+0.5); ox.restore(); }); }
function critOverlay(ox){ if (!crit || !crit.notes.length) return; const m=viewM(), sc=Math.hypot(m[0],m[1]);
  crit.notes.forEach((n,i)=>{ const [x,y]=toScr(n.x,n.y), R=Math.max(14,n.r*sc), on=i===crit.sel;
    ox.save(); ox.lineWidth=on?3:2; ox.setLineDash(on?[]:[6,5]); ox.strokeStyle=on?'#ffb35c':'rgba(255,179,92,.85)'; ox.shadowColor='rgba(0,0,0,.6)'; ox.shadowBlur=4;
    ox.beginPath(); ox.arc(x,y,R,0,Math.PI*2); ox.stroke(); ox.setLineDash([]);
    ox.fillStyle='#ffb35c'; ox.beginPath(); ox.arc(x+R*0.71,y-R*0.71,11,0,Math.PI*2); ox.fill(); ox.shadowBlur=0; ox.fillStyle='#1b1208'; ox.font='600 12px system-ui'; ox.textAlign='center'; ox.textBaseline='middle'; ox.fillText(String(i+1),x+R*0.71,y-R*0.71+0.5); ox.restore(); }); }
/* ============ SD Inpaint: Automatic1111 on the home PC, reached through the HTTPS bridge (proyavka-bridge on the PC) ============ */
/* the bridge has two addresses: at home — the PC's LAN address (genCfg.sdUrl), anywhere else — its Tailscale address, which the
   bridge reports in its ping (genCfg.sdRemote, learned automatically at home). The one that answers is used. */
const BR={base:'', at:0, busy:null, local:''}; // №115 local: the bridge on this very PC (the PC app trusts only this address)
const clean=u=>String(u||'').trim().replace(/\/+$/,'');
const sdBase=()=>BR.base || clean(genCfg.sdUrl);
async function bridgePick(force){
  if (BR.busy) return BR.busy; if (!force && Date.now()-BR.at<20000) return BR.base;
  BR.busy=(async()=>{ const cand=[BR.local, clean(genCfg.sdUrl), clean(genCfg.sdRemote)].filter((u,i,a)=>u && a.indexOf(u)===i); let got='';
    for (const u of cand){ try{ const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),2500); const j=await (await fetch(u+'/bridge/ping',{signal:ctl.signal, cache:'no-store'})).json(); clearTimeout(T);
        if (j && j.ok){ got=u; BR.cats=j.cats|0; BR.pult=j.pult|0; BR.pres=j.presence|0; BR.prefs=j.prefs|0; BR.genlog=j.genlog|0; BR.krea=j.krea|0; if (j.remote && clean(j.remote)!==clean(genCfg.sdRemote)){ genCfg.sdRemote=clean(j.remote); genSave(); toast('Запомнила адрес компьютера для связи из любой сети (Tailscale)',3000); } break; } }catch(e){} }
    if (got!==BR.base){ const prev=BR.base; BR.base=got; if (got && prev!==undefined && BR.at) toast(got===clean(genCfg.sdRemote) && got!==clean(genCfg.sdUrl) ? 'Компьютер на связи через Tailscale' : 'Компьютер на связи по домашней сети',1800); if (typeof CLOUD!=='undefined') CLOUD.via=null; if (typeof PC!=='undefined'){ PC.alive=null; PC.failAt=0; } }
    BR.at=Date.now(); BR.busy=null; try{ catsStatusPaint(); }catch(_){} return got; })();
  return BR.busy; }
setTimeout(()=>bridgePick(true), 1500); setInterval(()=>{ if (document.visibilityState==='visible') bridgePick(); }, 45000);
document.addEventListener('visibilitychange', ()=>{ if (document.visibilityState==='visible') bridgePick(true); }); window.addEventListener('online', ()=>bridgePick(true));
// №126: «this computer has its own bridge» — the PC app, ?pc=1, or a local bridge already seen (not just any desktop browser)
const onPC = () => (typeof IS_ELECTRON!=='undefined' && IS_ELECTRON) || /[?&]pc=1/.test(location.search) || !!BR.local;
async function sdFetch(path, opt={}, ms=30000){ if (!sdBase() && IS_DESK) await pcAutoConnect(); if (!sdBase()) throw new Error('нужен адрес моста — кнопка ⚙');
  try{ return await netFetch(sdBase()+path, opt, ms); }
  catch(e){ if (!/нет связи/.test(e.message)) throw e;
    if (onPC()){ const was=sdBase(), up0=await pcAutoConnect();
      if (up0 && BR.local!==was){ BR.base=BR.local; BR.at=Date.now(); return await netFetch(BR.local+path, opt, ms); } // №115: the PC app — back to the local bridge
      if (!up0){ // №117: the bridge on this PC is down — the PC app restarts it within ~30 s; wait for it once (✕ stops the wait)
        const t0=Date.now(); let up=false; toast('Мост на этом компьютере не отвечает — жду, пока поднимется…',3500);
        while (!up && Date.now()-t0<40000 && !(opt.signal && opt.signal.aborted)){ await new Promise(r=>setTimeout(r,3000)); up=await pcAutoConnect(); }
        if (up) return await netFetch(BR.local+path, opt, ms);
        if (opt.signal && opt.signal.aborted) throw e;
        throw new Error('мост на этом компьютере не запущен — закрой и открой Проявку заново или запусти «Перезапустить мост Проявки» на рабочем столе'); } }
    const was=sdBase(), nb=await bridgePick(true); if (nb && nb!==was) return await netFetch(nb+path, opt, ms); // left home / came back: the other address
    throw new Error('компьютер не отвечает: мост запущен? iPad в той же Wi-Fi (или включён Tailscale)? сертификат установлен?'); } }
let sdModelsCache=null;
async function sdModels(){ const r=await (await sdFetch('/sdapi/v1/sd-models',{},15000)).json(); sdModelsCache=(r||[]).map(m=>m.title); return sdModelsCache; }
async function sdPing(){ const j=await (await sdFetch('/bridge/ping',{},8000)).json(); let n=0; try{ n=(await sdModels()).length; }catch(e){ return 'мост на связи ('+(j.host||'ПК')+'), но Automatic1111 не отвечает — запусти webui'; }
  return 'мост на связи ('+(j.host||'ПК')+') · Automatic1111 · моделей: '+n; }
function sdBuild(){
  const g=gen, box=$('#genbar'); box.textContent='';
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ SD Inpaint <span></span>';
  head.lastChild.textContent = !sdBase() ? 'нужен адрес моста — кнопка ⚙' : g.busy ? g.busy : g.variants.length ? 'выбери вариант или попроси ещё' : 'свой ПК · Automatic1111'; box.append(head);
  const field=(label,key,ph)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>'+label+'</label><input type="text" autocomplete="off" spellcheck="false"><span></span>';
    const i=r.querySelector('input'); i.placeholder=ph; i.value=g[key]||''; i.style.cssText='grid-column:2 / span 2;height:36px;border-radius:12px;border:1px solid var(--line);background:var(--field);padding:0 12px;color:var(--fg)';
    i.oninput=()=>{ g[key]=i.value; }; i.onkeydown=e=>{ if(e.key==='Enter'){ i.blur(); genGo(); } }; box.append(r); };
  field('Промпт','prompt','что должно получиться'); field('Негатив','neg','чего не надо');
  const mr=document.createElement('div'); mr.className='er'; mr.innerHTML='<label>Модель</label><select></select><span></span>'; const ms=mr.querySelector('select');
  ms.style.cssText='grid-column:2 / span 2;height:36px;border-radius:12px;min-width:0;border:1px solid var(--line);background:var(--field);color:var(--fg);padding:0 10px';
  const fill=list=>{ ms.textContent=''; const o0=document.createElement('option'); o0.value=''; o0.textContent='как сейчас в Automatic1111'; ms.append(o0);
    for (const t of list){ const o=document.createElement('option'); o.value=t; o.textContent=t.replace(/\s*\[[0-9a-f]+\]$/,''); ms.append(o); } ms.value=g.model||''; if (ms.value!==(g.model||'')) ms.value=''; };
  fill(sdModelsCache||(g.model?[g.model]:[])); ms.onchange=()=>{ g.model=ms.value; };
  if (!sdModelsCache && sdBase() && !g.modelsAsked){ g.modelsAsked=true; sdModels().then(l=>{ if (gen===g && !g.busy) fill(l); }).catch(()=>{}); }
  box.append(mr);
  const slider=(label,key,min,max,fmt)=>{ const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>'+label+'</label><div></div><span class="v"></span>';
    const v=r.lastChild, show=()=>v.textContent=fmt(g[key]); show(); hslider(r.children[1],{min,max,get:()=>g[key],set:x=>{ g[key]=key==='steps'?Math.round(x):x; show(); }}); box.append(r); };
  slider('Сила','str',0.05,1,x=>Math.round(x*100)+'%'); slider('Шаги','steps',10,80,x=>String(Math.round(x)));
  const hint=document.createElement('div'); hint.className='gh'; hint.textContent='Участок идёт в родном разрешении, по одному варианту. Сила 5% — обновить фактуру, 30–50% — переписать кожу или ткань с сохранением формы, 75%+ — новое. Генерирует твоя 4090.'; box.append(hint);
  if (g.variants.length){ const vr=document.createElement('div'); vr.className='gvars';
    g.variants.forEach((c,i)=>{ const b=document.createElement('button'); b.className='gvar'+(i===g.idx?' on':''); const t=mk(96,Math.max(1,Math.round(96*c.height/c.width))); ctx2(t).drawImage(c,0,0,t.width,t.height); b.append(t); b.onclick=()=>genPick(i); vr.append(b); }); box.append(vr); }
  const foot=document.createElement('div'); foot.className='eb'; const B=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  const st=B('⚙',()=>genSettings('sd')); st.title='Настройки моста'; const sp=document.createElement('span'); sp.style.flex='1';
  if (g.busy){ foot.append(st, sp, B('Остановить',()=>{ g.cancelled=true; fetch(sdBase()+'/sdapi/v1/interrupt',{method:'POST'}).catch(()=>{}); if(g.abort) g.abort.abort(); })); box.append(foot); return; }
  foot.append(st, sp, B('Отмена',genCancel), B(g.variants.length?'↻ Ещё вариант':'Сгенерировать', genGo, g.variants.length?'alt':'pri'));
  if (g.variants.length) foot.append(B('✓ Оставить слой',genDone,'pri')); box.append(foot);
}
function sdPrep(o){ // №143 o.x2: the crop goes to SD twice as big (cap 2048) and comes back shrunk into the frame — the VAE blur lands on 2× detail (hair, lashes)
  // exactly as the PC plugin com.alisa.sdinpaint («точный режим»): selection + 48 px, not squared, native resolution; only >1536 or <256 px is rescaled
  const hint=selBBox(), b=aeMaskBounds(aeM(sel.mask, clipRect(hint.x-2,hint.y-2,hint.w+4,hint.h+4))); if (!b || !b.w) throw new Error('пустое выделение');
  const X2=!!(o&&o.x2), PAD=48, MAX=X2?2048:1536, MIN=256, ASPECT=3;
  let cw=Math.min(doc.w, b.w+PAD*2), ch=Math.min(doc.h, b.h+PAD*2);
  if (cw/ch>ASPECT) ch=Math.min(doc.h, Math.ceil(cw/ASPECT)); if (ch/cw>ASPECT) cw=Math.min(doc.w, Math.ceil(ch/ASPECT));
  cw=Math.min(doc.w, Math.max(64,cw)); ch=Math.min(doc.h, Math.max(64,ch));
  const left=clamp(Math.round(b.x+b.w/2-cw/2), 0, doc.w-cw), top=clamp(Math.round(b.y+b.h/2-ch/2), 0, doc.h-ch), r={x:left, y:top, w:cw, h:ch};
  const big=Math.max(cw,ch), small=Math.min(cw,ch); let k=1; if (X2) k=Math.min(2, MAX/big); else if (big>MAX) k=MAX/big; else if (small<MIN) k=Math.min(MIN/small, MAX/big);
  const r8=v=>Math.max(8, Math.round(v/8)*8), W=r8(cw*k), H=r8(ch*k);
  const img=mk(W,H), ix=ctx2(img); ix.fillStyle='#fff'; ix.fillRect(0,0,W,H); ix.imageSmoothingQuality='high'; ix.drawImage(compositeRegion(r,W,H),0,0);
  const mask=mk(W,H), mx=ctx2(mask); mx.fillStyle='#000'; mx.fillRect(0,0,W,H);
  const wm=mk(W,H), wx=ctx2(wm); wx.fillStyle='#fff'; wx.fillRect(0,0,W,H); wx.globalCompositeOperation='destination-in'; wx.drawImage(sel.mask, r.x,r.y,r.w,r.h, 0,0,W,H); mx.drawImage(wm,0,0);
  return {r, W, H, img, mask, scaled:k<1, x2:X2};
}
async function sdGo(){
  const g=gen; if (!g || g.busy) return; if (!sdBase()){ genSettings('sd'); return; }
  if (!g.prep && !sel){ toast('Выделение пропало — выдели заново'); return; }
  Object.assign(genCfg, { sdPrompt:g.prompt||'', sdNeg:g.neg||'', sdDenoise:g.str, sdSteps:g.steps, sdModel:g.model||'' }); genSave();
  g.cancelled=false;
  try{
    if (!g.prep){ g.prep=sdPrep(); g.selMask=mk(doc.w,doc.h); ctx2(g.selMask).drawImage(sel.mask,0,0); if (g.prep.scaled) toast('Участок больше 1536 px — для SD он уменьшен, как в плагине Фотошопа; деталь будет мягче',3200); }
    const P=g.prep, n=1;
    g.busy='рисую на компьютере '+P.W+'×'+P.H+'…'; genBuild();
    const body={ init_images:[P.img.toDataURL('image/png')], mask:P.mask.toDataURL('image/png'), mask_blur:4, inpainting_fill:1, inpaint_full_res:false, inpainting_mask_invert:0,
      denoising_strength:g.str, prompt:g.prompt||'', negative_prompt:g.neg||'', steps:g.steps, cfg_scale:genCfg.sdCfg, sampler_name:genCfg.sdSampler,
      width:P.W, height:P.H, batch_size:n, n_iter:1, seed:-1, send_images:true, save_images:false };
    if (g.model) Object.assign(body, { override_settings:{ sd_model_checkpoint:g.model }, override_settings_restore_afterwards:false });
    // live progress from Automatic1111 while it draws (and a way to see a stuck queue)
    let polling=true; const t0=Date.now();
    (async()=>{ let last=-1, lastChange=Date.now();
      while (polling && gen===g){ await new Promise(r=>setTimeout(r,1200)); if (!polling || gen!==g) break;
        try{ const pr=await (await fetch(sdBase()+'/sdapi/v1/progress?skip_current_image=true',{cache:'no-store'})).json(); const st=pr.state||{};
          const pc=Math.round((pr.progress||0)*100); if (pc!==last){ last=pc; lastChange=Date.now(); }
          const sec=Math.round((Date.now()-t0)/1000);
          g.busy = st.job_count>0 && st.sampling_steps ? 'компьютер рисует: шаг '+(st.sampling_step||0)+' из '+st.sampling_steps+' · '+pc+'%'+(pr.eta_relative>1?' · ещё ~'+Math.round(pr.eta_relative)+' с':'')
            : (sec<8 ? 'отправляю на компьютер…' : 'жду компьютер… '+sec+' с'+(Date.now()-lastChange>45000?' — проверь окно Automatic1111 (модель грузится или он занят)':''));
          genBuild(); }catch(e){} } })();
    let r;
    try{ r=await (await sdFetch('/sdapi/v1/img2img',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}, 600000)).json(); }
    finally{ polling=false; }
    if (gen!==g) return;
    const imgs=(r.images||[]).slice(-n); // the last one, like the plugin: if WebUI adds a preview grid, it comes first if (!imgs.length) throw new Error(r.error||r.detail||'Automatic1111 не вернул картинку');
    for (const b64 of imgs){ const bm=await createImageBitmap(await (await fetch('data:image/png;base64,'+String(b64).split(',').pop())).blob());
      const c=mk(P.r.w,P.r.h), x=ctx2(c); x.imageSmoothingQuality='high'; x.drawImage(bm,0,0,P.r.w,P.r.h); bm.close&&bm.close(); g.variants.push(c); }
    genPick(g.variants.length-imgs.length, true);
    g.busy=null; genBuild(); toast('Готово — выбери вариант',1500);
  }catch(e){ g.busy=null; if (gen===g) genBuild(); if (sdDown(e)) toastAct(SD_OFF,'Подождать',()=>sdStart(()=>toast('Stable готов — жми «Сгенерировать»',2200)),8000); else if (e.message!=='cancel'){ console.error(e); toast('SD Inpaint: '+e.message,5000); } else toast('Остановлено',1200); }
}
/* №112 F2 «SD-ретушь выделения» — like the F2 command of the Photoshop plugin SD Inpaint: no panel, the plugin's fixed skin settings
   (0.05 / 60 steps / CFG 7 / Euler a / mask blur 4 / original), its prompt and negative read from the plugin through the bridge,
   the model as it is in Automatic1111; the result lies as a layer «SD …» with the selection as its mask, one undo. Work goes on meanwhile. */
let sdq=null;
function sdqChip(t){ let c=$('#sdq'); if (!t){ if (c) c.hidden=true; if (typeof islandSync==='function') islandSync(); return; }
  if (!c){ c=document.createElement('div'); c.id='sdq'; c.innerHTML='<span></span><button aria-label="Остановить">✕</button>'; $('#stage').append(c);
    c.lastChild.onclick=()=>{ // №141: ✕ always closes — stops the Stable start wait AND the running SD request (before: a hung start wait swallowed the click)
      if (sdStart.wait){ sdStart.wait.stop=true; try{ sdStart.wait.ctl&&sdStart.wait.ctl.abort(); }catch(e){} }
      if (sdq){ sdq.cancelled=true; fetch(sdBase()+'/sdapi/v1/interrupt',{method:'POST'}).catch(()=>{}); try{ sdq.abort.abort(); }catch(e){} }
      sdqChip(null); }; }
  c.firstChild.textContent=t; c.hidden=false; // №126: just under the top bar and the rulers — the stage runs under the glass bars
  try{ c.style.top=Math.round($('#top').getBoundingClientRect().bottom-$('#stage').getBoundingClientRect().top+34)+'px'; }catch(_){ }
  if (typeof islandSync==='function') islandSync(); }
async function sdPreset(){ // the Photoshop plugin's own prompt; an older bridge or no plugin — Проявка's saved SD prompt
  try{ const ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),8000); if (sdq) sdq.abort.signal.addEventListener('abort',()=>ctl.abort(),{once:true}); const r=await fetch(sdBase()+'/proyavka/sdpreset',{cache:'no-store', signal:ctl.signal}); clearTimeout(T); if (r.ok){ const j=await r.json(); if (j && typeof j.prompt==='string') return {prompt:j.prompt, neg:j.neg||'', from:'ps'}; } }catch(e){}
  return {prompt:genCfg.sdPrompt||'', neg:genCfg.sdNeg||'', from:'own'}; }
const SD_OFF='Stable выключен — включи его пультом на рабочем столе'; // №142: Stable is switched on only by the remote on the PC desktop
async function sdStart(then){ // №115/№142: the bridge only says whether Automatic1111 is on (it no longer starts it); off — wait until it is switched on by the remote, then go on
  if (sdStart.wait){ toast('Уже жду Stable — включи его пультом на рабочем столе',2000); return; } // №126: one start at a time
  try{ const j=await (await sdFetch('/proyavka/sdstart',{method:'POST'},15000)).json(); if (j.state==='running'){ if (then) then(); return; } }
  catch(e){ let m=e.message||''; try{ const k=m.indexOf('{'); if (k>=0){ const jj=JSON.parse(m.slice(k)); if (jj.error) m=jj.error; } }catch(_){ }
    if (!/пульт/.test(m)){ toast('Stable не отвечает: '+(/HTTP 404/.test(e.message)?'мост старой версии — обнови мост':m),4000); return; } }
  const w=sdStart.wait={stop:false}; sdqChip('Жду Stable — включи его пультом на рабочем столе'); const t0=Date.now();
  try{
    while (Date.now()-t0<300000 && !w.stop){ await new Promise(r=>setTimeout(r,4000)); if (w.stop) break;
      try{ const ctl=w.ctl=new AbortController(), T=setTimeout(()=>ctl.abort(),8000); let r; try{ r=await fetch(sdBase()+'/sdapi/v1/sd-models',{cache:'no-store', signal:ctl.signal}); } finally{ clearTimeout(T); } if (w.stop) break; if (r.ok){ sdqChip(null); sdModelsCache=null; toast('Stable готов',1500); if (then) then(); return; } }catch(e){}
      sdqChip('Жду Stable — включи его пультом · '+Math.round((Date.now()-t0)/1000)+' с'); }
    sdqChip(null);
    if (w.stop) toast('Не жду Stable — когда включишь его пультом, F2 сработает',3200);
    else toast('Stable так и не включился за 5 минут — включи его пультом на рабочем столе и попробуй ещё раз',5000);
  } finally{ sdStart.wait=null; } }
const sdDown = e => /Automatic1111 не запущен/.test(e && e.message || '');
async function sdQuick(o){ // №144: ×2 is the default F2 (hair, fine texture); o.x1 — the old 1:1 crop (Shift+F2)
  const X2=!(o&&o.x1), NM=X2?'SD-ретушь':'SD-ретушь 1:1';
  if (!doc) return; if (sdq){ toast('SD ещё считает прошлое выделение',1500); return; }
  if (!sel){ toast(IS_DESK ? 'Сначала выдели участок — F2 прогонит его через SD, как в Фотошопе' : 'Сначала выдели участок — SD-ретушь прогонит его через Stable на компьютере',2600); return; }
  if (!sdBase()){ toast('Нужен адрес моста — открываю настройки',2200); genSettings('sd'); return; }
  if (panelBusy && panelBusy()) return; if (!settle()) return;
  const D=doc, W0=doc.w, H0=doc.h, q=sdq={cancelled:false, abort:new AbortController()}; let polling=true;
  try{
    const P=sdPrep({x2:X2}), selMask=mk(D.w,D.h); ctx2(selMask).drawImage(sel.mask,0,0);
    sdqChip(NM+' · отправляю '+P.W+'×'+P.H+'…');
    const pr=await sdPreset(), noPr=!String(pr.prompt||'').trim(); // №182: an empty prompt (wiped plugin storage) made the retouch visibly worse unnoticed
    if (noPr) sdqChip(NM+' · ⚠ промпт пустой · отправляю '+P.W+'×'+P.H+'…');
    const body={ init_images:[P.img.toDataURL('image/png')], mask:P.mask.toDataURL('image/png'), prompt:pr.prompt, negative_prompt:pr.neg, seed:-1,
      steps:60, cfg_scale:7, denoising_strength:0.05, sampler_name:'Euler a', mask_blur:4, inpainting_fill:1, inpaint_full_res:false, inpaint_full_res_padding:48,
      inpainting_mask_invert:0, resize_mode:0, width:P.W, height:P.H, batch_size:1, n_iter:1, include_init_images:false, save_images:false, send_images:true };
    (async()=>{ while (polling && sdq===q){ await new Promise(r=>setTimeout(r,1000)); if (!polling || sdq!==q) break;
      try{ const j=await (await fetch(sdBase()+'/sdapi/v1/progress?skip_current_image=true',{cache:'no-store'})).json(), st=j.state||{};
        if (q.cancelled) break; if (st.sampling_steps) sdqChip(NM+' · шаг '+(st.sampling_step||0)+' из '+st.sampling_steps); else sdqChip(NM+' · жду компьютер…'); }catch(e){} } })();
    let r; try{ r=await (await sdFetch('/sdapi/v1/img2img',{method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body), signal:q.abort.signal}, 600000)).json(); }
    finally{ polling=false; }
    if (q.cancelled) throw new Error('cancel');
    const imgs=r.images||[]; if (!imgs.length) throw new Error(r.error||r.detail||'Automatic1111 не вернул картинку');
    const bm=await createImageBitmap(await (await fetch('data:image/png;base64,'+String(imgs[imgs.length-1]).split(',').pop())).blob());
    if (doc!==D || doc.w!==W0 || doc.h!==H0){ bm.close&&bm.close(); toast(doc!==D ? 'Документ сменился — результат SD не положила' : 'Размер кадра изменился — результат SD не положила',3000); return; } // №126
    const tag=(pr.prompt||'retouch').trim().slice(0,40), L=newLayer((X2?'SD ':'SD 1:1 ')+tag);
    L.ctx.imageSmoothingQuality='high'; L.ctx.drawImage(bm, P.r.x, P.r.y, P.r.w, P.r.h); bm.close&&bm.close();
    const m=newMask(L); m.ctx.clearRect(0,0,D.w,D.h); m.ctx.drawImage(selMask,0,0); L.mask=m;
    insertLayer(L, doc.active+1, NM); layersChanged(); markDirty(); requestRender();
    if (noPr) toast('⚠ '+NM+' прошла без промпта — '+(pr.from==='own' ? 'плагин SD Inpaint не нашёлся, а свой промпт в настройках SD пуст' : 'поля «Промпт» и «Негатив» в панели SD Inpaint в Фотошопе пустые (серый текст там — только подсказка)')+'. Качество будет хуже: впиши промпт, Проявка возьмёт его сама',7000);
    else toast(NM+' легла слоем с маской'+(X2?' · считала '+P.W+'×'+P.H+', вернула в '+P.r.w+'×'+P.r.h:'')+(pr.from==='own'?' · промпт Проявки (плагин Фотошопа не нашёлся)':''),1800);
  }catch(e){ if (e.message==='cancel' || q.cancelled) toast('SD остановлен',1200); else if (sdDown(e)) toastAct(SD_OFF,'Подождать и прогнать',()=>sdStart(()=>{ if (sel) sdQuick(o); else toast('Stable готов — выдели участок и жми ещё раз',2600); }),8000); else { console.error(e); toast(NM+': '+e.message,5000); } }
  finally{ polling=false; if (sdq===q) sdq=null; sdqChip(null); }
}
function genSettings(tab){
  const d=dialog(`<h3>Генерация: откуда брать модель</h3><p>Каждый подключает свой аккаунт: ключ хранится только на этом устройстве и никуда, кроме выбранного сервиса, не уходит. OpenRouter — много моделей в одном аккаунте. Google AI Studio — Nano Banana напрямую, те же цены без комиссии OpenRouter. fal.ai — FLUX Fill строго по маске. Свой ПК — SD Inpaint на 4090 через мост.</p>
    <div class="seg" id="gsProv" style="margin:4px 0 10px"><button data-p="or">OpenRouter</button><button data-p="google">Google AI Studio</button><button data-p="fal">fal.ai</button><button data-p="sd">Свой ПК · SD</button></div>
    <div id="gsOr"><div class="row" style="margin:6px 0"><label>Ключ</label><input type="password" id="gsOrKey" autocomplete="off" spellcheck="false" placeholder="openrouter.ai → Keys"></div>
      <div class="row" style="margin:6px 0"><label>Модель</label><select id="gsOrModel" style="min-width:0;flex:1"></select></div>
      <div class="row" style="margin:6px 0"><label>Заливка · вписать</label><select id="gsOrFill" style="min-width:0;flex:1"></select></div>
      <div class="row" style="margin:6px 0"><label>Заливка · убрать</label><select id="gsOrErase" style="min-width:0;flex:1"></select></div>
      <p class="gh" style="margin:0 0 4px">Генеративная заливка: со словами — «вписать», пустое поле — «убрать». Остальные инструменты берут «Модель».</p></div>
    <div id="gsGg"><div class="row" style="margin:6px 0"><label>Ключ</label><input type="password" id="gsGgKey" autocomplete="off" spellcheck="false" placeholder="aistudio.google.com → Get API key"></div>
      <div class="row" style="margin:6px 0"><label>Модель</label><select id="gsGgModel" style="min-width:0;flex:1"></select></div>
      <p class="gh" style="margin:0 0 4px">Для картинок у ключа должен быть включён платный уровень (Billing в AI Studio). Из России — через VPN. Тот же ключ даёт арт-директора и умную подсказку для fal.ai.</p></div>
    <div id="gsResBox"><div class="row" style="margin:6px 0"><label>Размер ответа</label><div class="seg" id="gsOrRes"><button data-r="1K">1K</button><button data-r="2K">2K</button><button data-r="4K">4K</button></div></div>
      <p class="gh" id="gsOrResInfo" style="margin:0 0 4px"></p>
      <div class="row" style="margin:6px 0"><label>Арт-директор</label><div class="seg" id="gsCrit"><button data-m="fast">Быстрый · Flash</button><button data-m="deep">Глубокий · Argon</button></div></div>
      <p class="gh" style="margin:0 0 4px">Argon (Gemini 4) разбирает кадр глубже, но думает до пары минут и стоит дороже. Переключается и прямо в панели арт-директора.</p></div>
    <div id="gsFal"><div class="row" style="margin:6px 0"><label>Ключ</label><input type="password" id="gsFalKey" autocomplete="off" spellcheck="false" placeholder="fal.ai → Settings → Keys"></div>
      <div class="row" style="margin:6px 0"><label>Ключ Gemini</label><input type="password" id="gsGemKey" autocomplete="off" spellcheck="false" placeholder="необязательно: умная подсказка"></div></div>
    <div id="gsComfy"><p class="gh" style="margin:0 0 6px">Для SD Inpaint: на компьютере запусти Automatic1111 и «Мост Проявки» с рабочего стола, адрес моста — в его окне и в файле «Проявка-адрес-моста.txt».</p>
      <div class="row" style="margin:6px 0"><label>Адрес моста</label><input type="text" id="gsSdUrl" autocomplete="off" spellcheck="false" placeholder="https://192.168.…:7861/k/…"></div>
      <p class="gh" id="gsRemote" style="margin:0 0 6px"></p>
      <label class="chk" style="margin:8px 0 0;display:flex;gap:8px;align-items:center"><input type="checkbox" id="gsPcML"> Тяжёлые нейросети считать на компьютере <span class="gh" style="margin:0">(выделение объекта, «Убрать», «Сдвинуть», глубина — когда мост на связи)</span></label>
      <div class="row" style="margin:10px 0 4px"><label>Облако через ПК</label><div class="seg" id="gsCloud"><button data-c="auto">Авто</button><button data-c="pc">Всегда</button><button data-c="direct">Нет</button></div></div>
      <p class="gh" style="margin:0 0 4px">OpenRouter, Google и fal.ai — через компьютер и его VPN: дома айпаду свой VPN не нужен. «Авто» — с айпада, когда мост на связи и у него настроен выход через VPN; вне дома — напрямую. Ключи идут только через твой компьютер.</p></div>
    <p id="gsState" class="kbd" style="margin:10px 0 0;min-height:18px"></p>`,
    [['Проверить', d=>{ read(d); genSave(); const s=d.querySelector('#gsState'); s.textContent='проверяю…';
        const p=view==='sd' ? sdPing()
          : view==='or' ? orPing().then(async t=>{ try{ const L=await orModels(); fillModels(sel_, L, PRESET, NB21, genCfg.orModel); fillModels(selF, L, PRESET, 'krea/k3-edit', genCfg.orFillModel); fillModels(selE, L, PRESET, NB21, genCfg.orEraseModel); }catch(e){} return t+' · моделей с картинками: '+sel_.options.length; })
          : view==='google' ? ggPing().then(t=>{ if (ggModelsCache && ggModelsCache.length) fillModels(selG, ggModelsCache, GPRESET, GG_NB21, genCfg.ggModel); return t+' · моделей с картинками: '+selG.options.length; })
          : view==='fal' ? falPing() : genPing();
        p.then(t=>{ s.textContent='✓ '+t; }).catch(e=>{ s.textContent='✕ '+e.message; }); return false; }],
     ['Сохранить', d=>{ read(d); genSave(); if (gen){ gen.modelsAsked=false; genBuild(); } if (lift && lift.open) objBuild(); if (aip) aiBuild(); }, true]]);
  const sel_=d.querySelector('#gsOrModel'), selG=d.querySelector('#gsGgModel'), selF=d.querySelector('#gsOrFill'), selE=d.querySelector('#gsOrErase');
  const PRESET=[[NB3,'Nano Banana 3 (новая)'],[NB21,'Nano Banana 2.1'],['krea/k3-edit','Krea K3 Edit'],['bytedance-seed/seedream-5-5','Seedream 5.5'],['openai/gpt-image-2.6-sunburst','GPT Image 2.6 Sunburst'],['qwen/qwen-image-3','Qwen Image 3'],['google/gemini-3.1-flash-image-preview','Nano Banana 2 (Google выключит 29 окт.)'],['google/gemini-2.5-flash-image','Nano Banana (Gemini 2.5 Flash Image)'],['black-forest-labs/flux.2-pro','FLUX.2 Pro'],['bytedance-seed/seedream-5-0-pro','Seedream 5.0 Pro'],['bytedance-seed/seedream-4.5','Seedream 4.5'],['openai/gpt-image-1','GPT Image 1']];
  const GPRESET=[[GG_NB3,'Nano Banana 3 (новая)'],[GG_NB21,'Nano Banana 2.1'],['gemini-3-pro-image-preview','Nano Banana Pro'],['gemini-2.5-flash-image','Nano Banana (2.5 Flash Image)']];
  const fillModels=(el, list, preset, top, cur)=>{ el.textContent=''; const seen=new Set();
    const all=list.length ? list.map(x=>[x.id,x.name]) : preset; all.sort((a,b)=>(b[0]===top)-(a[0]===top));
    for (const m of all){ if (seen.has(m[0])) continue; seen.add(m[0]); const o=document.createElement('option'); o.value=m[0]; o.textContent=m[1]; el.append(o); }
    if (cur && !seen.has(cur)){ const o=document.createElement('option'); o.value=cur; o.textContent=cur; el.prepend(o); } el.value=cur||top; };
  d.querySelectorAll('#gsCrit button').forEach(b=>{ b.classList.toggle('on',(b.dataset.m==='deep')===!!genCfg.critDeep); b.onclick=()=>{ genCfg.critDeep=b.dataset.m==='deep'; genSave(); d.querySelectorAll('#gsCrit button').forEach(x=>x.classList.toggle('on',x===b)); }; });
  { const el=d.querySelector('#gsRemote'), show=()=>{ const r=clean(genCfg.sdRemote), now=sdBase();
      el.textContent = r ? ('Из любой сети (Tailscale): '+r.replace(/\/k\/.*/,'')+' — запомнен ✓'+(now&&now===r?' · сейчас связь через Tailscale':now&&now===clean(genCfg.sdUrl)?' · сейчас связь по домашней сети':' · сейчас моста не видно'))
                         : 'Адрес для связи из любой сети ещё не получен: открой Проявку дома, когда мост запущен (на компьютере — Tailscale).'; };
    show(); bridgePick(true).then(show); }
  d.querySelectorAll('#gsCloud button').forEach(b=>{ b.classList.toggle('on', b.dataset.c===(genCfg.cloudVia||'auto')); b.onclick=()=>{ genCfg.cloudVia=b.dataset.c; genSave(); CLOUD.via=null; d.querySelectorAll('#gsCloud button').forEach(x=>x.classList.toggle('on',x===b)); }; });
  fillModels(sel_, [], PRESET, NB21, genCfg.orModel); fillModels(selF, [], PRESET, 'krea/k3-edit', genCfg.orFillModel); fillModels(selE, [], PRESET, NB21, genCfg.orEraseModel); fillModels(selG, ggModelsCache||[], GPRESET, GG_NB21, genCfg.ggModel||GG_NB21);
  const curModel=()=> view==='google' ? selG.value : sel_.value, nb=()=> [NB21,GG_NB21,NB3,GG_NB3].includes(curModel());
  const RS={'1K':'≈1 Мп, ~$0.03 за картинку у Nano Banana 2.1 — для правок и черновиков','2K':'≈4 Мп, ~$0.05 — заметно больше деталей на крупных кусках','4K':'≈16 Мп, ~$0.08 — медленно; для больших заливок и расширения кадра'};
  const box=d.querySelector('#gsOrRes'), info=d.querySelector('#gsOrResInfo'), setRes=r=>{ box.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.r===r)); info.textContent=RS[r]+(view==='google'?' · напрямую, без комиссии OpenRouter':'')+(!nb() && r!=='1K' ? ' · другие модели могут не уметь 2K/4K — тогда ответ придёт в 1K' : ''); };
  box.querySelectorAll('button').forEach(b=>b.onclick=()=>setRes(b.dataset.r)); [sel_,selG].forEach(el=>el.addEventListener('change',()=>setRes(box.querySelector('.on')?.dataset.r||'1K')));
  // one Google key, two fields (Google tab and the fal.ai smart prompt) — keep them in step
  const gk1=d.querySelector('#gsGgKey'), gk2=d.querySelector('#gsGemKey'); gk1.oninput=()=>{ gk2.value=gk1.value; }; gk2.oninput=()=>{ gk1.value=gk2.value; };
  const read=d=>{ genCfg.orKey=d.querySelector('#gsOrKey').value.trim(); genCfg.orModel=sel_.value||genCfg.orModel; genCfg.orFillModel=selF.value||genCfg.orFillModel; genCfg.orEraseModel=selE.value||genCfg.orEraseModel; genCfg.ggModel=selG.value||genCfg.ggModel||GG_NB21; genCfg.orRes=d.querySelector('#gsOrRes .on')?.dataset.r||genCfg.orRes||'1K'; genCfg.falKey=d.querySelector('#gsFalKey').value.trim(); genCfg.gemKey=gk1.value.trim(); genCfg.sdUrl=d.querySelector('#gsSdUrl').value.trim(); genCfg.pcML=d.querySelector('#gsPcML').checked; sdModelsCache=null; PC.alive=null; PC.sess={}; PC.failAt=0; CLOUD.via=null; };
  d.querySelector('#gsOrKey').value=genCfg.orKey; d.querySelector('#gsFalKey').value=genCfg.falKey; gk1.value=gk2.value=genCfg.gemKey||''; d.querySelector('#gsSdUrl').value=genCfg.sdUrl; d.querySelector('#gsPcML').checked=genCfg.pcML!==false;
  let view = tab==='sd' ? 'sd' : genCfg.provider;
  const sync=()=>{ d.querySelectorAll('#gsProv button').forEach(b=>b.classList.toggle('on', b.dataset.p===view)); d.querySelector('#gsOr').hidden=view!=='or'; d.querySelector('#gsGg').hidden=view!=='google'; d.querySelector('#gsResBox').hidden=view!=='or'&&view!=='google'; d.querySelector('#gsFal').hidden=view!=='fal'; d.querySelector('#gsComfy').hidden=view!=='sd'; d.querySelector('#gsState').textContent=''; setRes(box.querySelector('.on')?.dataset.r||genCfg.orRes||'1K'); };
  d.querySelectorAll('#gsProv button').forEach(b=>b.onclick=()=>{ view=b.dataset.p; if (view!=='sd'){ genCfg.provider=view; genSave(); } sync(); }); setRes(genCfg.orRes||'1K'); sync();
}
async function falPing(){ // a key check without spending money: an empty request is refused with 422 when the key is valid
  const base=genCfg.falBase.replace(/\/+$/,''); const r=await cloudFetch(base+'/'+genCfg.falModel,{method:'POST', mode:'cors', headers:{'Authorization':'Key '+genCfg.falKey.trim(),'Content-Type':'application/json'}, body:'{}'}).catch(e=>{ throw new Error('нет связи с fal.ai (VPN?)'); });
  if (r.status===401||r.status===403) throw new Error('ключ не подошёл');
  return 'fal.ai на связи, ключ принят'+(genCfg.gemKey?' · Gemini проверится при первой генерации':''); }
function filtMenu(){
  dialog('<h3>Фильтр на слой</h3><p>Действует на весь активный слой, а если есть выделение — только на выделенное, с мягким краем.</p>',
    [...(AL() && AL().mask ? [['Размытие маски', ()=>maskBlurOpen(), false, 'растушевать край маски слоя — радиус в пикселях, видно сразу']] : []),
     ['Размытие объектива', ()=>filtOpen('lens'), false, 'как у настоящего объектива: блики раскрываются в боке, форма диафрагмы'],
     ['Размытие по Гауссу', ()=>filtOpen('blur'), false, 'ровное размытие слоя: фон, дальний план, подложка'],
     ['Резкость', ()=>filtOpen('sharp'), false, 'контурная резкость: сила, радиус, порог (чтобы не тащить шум)'],
     ['Добавить шум', ()=>filtOpen('noise'), false, 'зерно как в Фотошопе: эффект %, равномерное / по Гауссу, монохромный; сшить вклейку с фото'],
     ['Софт-фокус', ()=>filtOpen('soft'), false, 'мягкое свечение поверх резкой картинки, как диффузионный фильтр на объективе; температура, оттенок, насыщенность, мягкая виньетка'],
     ['Глубина', ()=>depthMenuOpen(), false, 'карта глубины: выделение по глубине, дымка, размытие по глубине, «за объект»'],
     ['Свет', ()=>lightOpen(), false, 'до трёх ламп по объёму кадра; «✦ Переосветить» — нейросеть перерисует свет'],
     [IS_DESK ? 'Резкость · экшен (F3)' : 'Резкость · экшен', ()=>sharpAction(), false, 'как экшен «Резкость» в Фотошопе: копия слоя, Цветовой контраст 1 px, Перекрытие, своя группа'],
     ['Отмена', null]], {list:true});
}
/* ============ №196 «Правка словами»: she writes what the frame should become («вечер, тёплый свет из окна слева»),
   a looking model (the art director's Flash / Argon, OpenRouter or Google) answers with a RECIPE — numbers for ordinary
   editable layers: curves, levels, colour balance, hue / saturation, selective colour, gradient map, light / shade
   colour fills with gradient masks (oval, linear, vignette) and a soft glow (a blurred copy of the frame, soft focus).
   Proyavka builds them into one pass-through group «✦ …» on top of the stack; every layer stays editable by hand.
   The panel stays open: «теплее», «окно правее» rebuild the same group — the model sees what it built and what she
   changed by hand since (opacity, hidden layers, adjustment values, blend). One undo per build. ============ */
let wed=null; // {busy, steps:[{text}], G, summary, cost, secs, mode, t0}
const WED_CHIPS=['вечер','тёплый свет из окна','утро, мягкий свет','пасмурно, холоднее','ночь, луна','драматичнее','теплее','мягче'];
const WED_ADJ={curves:'curves', levels:'levels', balance:'balance', hue:'hue', selc:'selc', gmap:'gmap'};
const wedAlive=()=> !!(wed && wed.G && doc && doc.layers.includes(wed.G));
function wedOpen(){
  if (!doc) return; if (crit){ crit=null; $('#critbar').hidden=true; }
  if (!wed) wed={steps:[], G:null};
  if (!wedAlive()){ const G=isGroup(AL()) && AL()._wedG ? AL() : null; wed.G=G; wed.steps = G ? (G._wedSteps||[]).slice() : []; } // she picked an older «✦» group — continue it
  wedBuild(); $('#wedbar').hidden=false; dockPlace($('#wedbar'));
  if (IS_DESK) setTimeout(()=>{ const t=$('#wedText'); if (t) t.focus(); }, 30);
}
function wedClose(){ if (wed && wed.busy){ wed.cancelled=true; try{ wed.abort&&wed.abort.abort(); }catch(e){} } if (wed){ wed.busy=false; } $('#wedbar').hidden=true; }
function wedBuild(){ const w=wed, box=$('#wedbar'); if (!w) return; const keep=$('#wedText') ? $('#wedText').value : (w.text||''); box.textContent='';
  const alive=wedAlive(), mk_=(t,fn,cls)=>{ const b=document.createElement('button'); b.textContent=t; b.onclick=fn; if(cls) b.className=cls; return b; };
  const head=document.createElement('div'); head.className='eh'; head.innerHTML='✦ Правка словами <span></span>';
  head.lastChild.textContent = w.busy ? (w.mode==='deep' ? 'Argon смотрит кадр — до пары минут…' : 'смотрю кадр и собираю слои…') : alive ? 'группа «'+w.G.name.replace(/^✦\s*/,'')+'»' : 'свет и цвет обычными слоями';
  box.append(head);
  const ta=document.createElement('textarea'); ta.id='wedText'; ta.rows=2; ta.spellcheck=false; ta.value=keep; ta.disabled=!!w.busy;
  ta.placeholder = alive ? 'что поправить: «теплее», «окно правее», «тени мягче»…' : 'каким сделать кадр: «вечер, тёплый свет из окна слева»';
  ta.addEventListener('keydown',e=>{ e.stopPropagation(); if (e.key==='Enter' && !e.shiftKey){ e.preventDefault(); wedGo(); } else if (e.key==='Escape'){ e.preventDefault(); ta.blur(); wedClose(); } });
  ta.addEventListener('input',()=>{ w.text=ta.value; });
  box.append(ta);
  const chips=document.createElement('div'); chips.className='wchips';
  for (const c of WED_CHIPS){ const b=mk_(c,()=>{ const t=$('#wedText'); t.value = t.value.trim() ? t.value.replace(/[\s,]*$/,'')+', '+c : c; w.text=t.value; t.focus(); }); b.disabled=!!w.busy; chips.append(b); }
  box.append(chips);
  { const r=document.createElement('div'); r.className='er'; r.innerHTML='<label>Модель</label><div class="seg"><button data-m="fast">Быстро · Flash</button><button data-m="deep">Тоньше · Argon</button></div>';
    r.querySelectorAll('button').forEach(b=>{ b.classList.toggle('on', (b.dataset.m==='deep')===!!genCfg.wedDeep); b.disabled=!!w.busy;
      b.onclick=()=>{ genCfg.wedDeep = b.dataset.m==='deep'; genSave(); wedBuild(); }; });
    box.append(r); }
  if (w.summary && !w.busy && alive){ const s=document.createElement('div'); s.className='gh keep'; s.style.fontSize='13px'; s.style.color='var(--fg)'; s.textContent=w.summary+(w.secs?' · '+w.secs+' с':'')+(w.cost?' · $'+w.cost.toFixed(3):''); box.append(s); }
  if (!w.busy){ const g=document.createElement('div'); g.className='gh';
    g.textContent = alive ? 'Слои группы правятся как обычно (клик по значку коррекции, маска кистью, непрозрачность). Новые слова переделают эту же группу с учётом твоих правок.'
      : 'Модель смотрит на кадр и собирает рецепт: кривые, цветовой баланс, свет и тени заливками с масками, свечение. Картинку она не рисует.'+(sel?' Есть выделение — группа будет только в нём.':'');
    box.append(g); }
  const foot=document.createElement('div'); foot.className='eb'; const sp=document.createElement('span'); sp.style.flex='1';
  if (w.busy){ foot.append(sp, mk_('Остановить',()=>{ w.cancelled=true; try{ w.abort&&w.abort.abort(); }catch(e){} w.busy=false; wedBuild(); })); box.append(foot); return; }
  if (alive) foot.append(mk_('Новая группа',()=>{ w.G=null; w.steps=[]; w.summary=''; w.cost=0; w.secs=0; const t=$('#wedText'); if (t) t.value=''; w.text=''; wedBuild(); }));
  foot.append(sp, mk_('Закрыть',wedClose), mk_(alive?'✦ Переделать':'✦ Собрать', wedGo, 'pri'));
  box.append(foot);
}
/* ---- what goes to the model ---- */
function wedPrompt(text, prev, two){
  return 'Ты — колорист и художник по свету кат-сцен визуальных новелл. Художница пишет словами, каким должен стать кадр. '+
  'Ты НЕ рисуешь картинку: ты собираешь рецепт из обычных редактируемых слоёв, как сделал бы опытный ретушёр в Фотошопе. '+
  'Слои лягут поверх всего кадра одной сквозной группой, снизу вверх в порядке массива, и художница потом доправит их руками.\n\n'+
  'Её слова: «'+text+'»\n\n'+
  'Типы слоёв (все поля, кроме type, необязательны):\n'+
  '- curves (Кривые): rgb, red, green, blue — точки [[вход,выход],…] 0–255, с концами [0,…] и [255,…].\n'+
  '- levels (Уровни): rgb {black, white, gamma, outBlack, outWhite}.\n'+
  '- balance (Цветовой баланс): shadows, midtones, highlights — [голубой↔красный, пурпурный↔зелёный, жёлтый↔синий], каждое −100…100.\n'+
  '- hue (Цветовой тон / Насыщенность): hue −180…180, saturation −100…100, lightness −100…100.\n'+
  '- selc (Выборочная коррекция): reds, yellows, greens, cyans, blues, magentas, whites, neutrals, blacks — [c,m,y,k], −100…100.\n'+
  '- gmap (Карта градиента): stops [["#rrggbb",0…1],…] от теней к светам; обычно blend "soft light" и opacity 15–40.\n'+
  '- light: заливка цветом color "#rrggbb" — свет от источника (окно, лампа, закат, луна, небо); blend "soft light", "screen", "linear dodge", "color dodge" или "overlay"; почти всегда с маской там, откуда и куда падает свет.\n'+
  '- shade: тёмная заливка color — сумерки, тени, затемнение углов; blend "multiply" или "soft light"; с маской.\n'+
  '- glow: свечение, как софт-фокус — размытая копия кадра; radius 0.005…0.06 (доля длинной стороны кадра), threshold 0…0.9 (0 — мягчает весь кадр, 0.6 — светятся только света); blend "screen" или "soft light"; opacity 10–40.\n\n'+
  'У каждого слоя: name — по-русски, коротко и по делу («Вечер — тон», «Тёплый свет из окна», «Виньетка»); opacity 1–100; '+
  'blend — режим Фотошопа по-английски (normal, multiply, screen, overlay, soft light, hard light, color dodge, linear dodge, color, luminosity); mask — где действует слой:\n'+
  '- нет поля — весь кадр;\n'+
  '- {"shape":"radial","x":0…1,"y":0…1,"rx":…,"ry":…,"soft":0…1} — овал: центр и радиусы в долях ширины и высоты кадра, внутри полная сила, к краю мягко в ноль;\n'+
  '- {"shape":"linear","x1":…,"y1":…,"x2":…,"y2":…} — от точки 1 (полная сила) к точке 2 (ноль); можно выходить за край (−0.3, 1.3);\n'+
  '- {"shape":"vignette","rx":…,"ry":…,"soft":0…1} — края и углы, середина чистая;\n'+
  '- "invert": true в маске — наоборот.\n'+
  'x идёт слева направо, y сверху вниз. Посмотри на кадр: где окно, лампа, небо, лица — туда и ставь маски, свет должен падать правдоподобно.\n\n'+
  'Как работать:\n'+
  '- 3–7 слоёв, у каждого своя задача, без дублей. Лучше мягче, чем пережать: дотянуть она сможет сама.\n'+
  '- Тон и контраст — кривые; температура — цветовой баланс или карта градиента; локальный свет и тени — light / shade с масками; сочность — hue.\n'+
  '- Кожа и лица остаются живыми: не уводи кожу в серость, зелень и грязь.\n'+
  '- Кривые обычно в пределах ±40 от диагонали.\n'+
  (prev ? '\nСейчас в кадре уже стоит твоя группа. Вот она в том виде, как она есть СЕЙЧАС, с ручными правками художницы (непрозрачность, выключенные слои — "hidden": true, значения коррекций):\n'+
    JSON.stringify(prev.layers)+'\nПрошлые просьбы по порядку: '+prev.steps.map(s=>'«'+s+'»').join(', ')+'.\n'+
    'Новые слова — поправка к этой группе. Верни ПОЛНЫЙ новый рецепт: всё, о чём она не просила, оставь как есть (вместе с её ручными правками), поменяй только то, о чём просит.\n'+
    (two ? 'Первая картинка — кадр без группы, вторая — как он выглядит сейчас с группой.\n' : '') : '')+
  '\nОтвет — только JSON: {"name":"2–4 слова для имени группы","summary":"одна-две фразы по-русски: что сделано","layers":[…снизу вверх…]}';
}
/* ---- recipe ↔ layers ---- */
const wedNum=(v,a,b,d)=>{ v=+v; return isFinite(v) ? clamp(v,a,b) : d; };
const wedHex=(h,d)=>{ h=String(h||'').trim(); if (/^#?[0-9a-f]{6}$/i.test(h)) return (h[0]==='#'?h:'#'+h).toLowerCase(); if (/^#?[0-9a-f]{3}$/i.test(h)){ h=h.replace('#',''); return '#'+h.split('').map(c=>c+c).join('').toLowerCase(); } return d; };
function wedBlend(b, d){ if (!b) return d; const s=String(b).toLowerCase().trim().replace(/[-_]+/g,' ');
  const al={'normal':'source-over','add':'lighter','linear dodge (add)':'lighter','softlight':'soft-light','soft':'soft-light'};
  if (al[s]) return al[s]; const f=BLENDS.find(x=>x[2]===s || x[0]===s.replace(/ /g,'-') || x[1].toLowerCase()===s); return f ? f[0] : d; }
function wedPts(a){ if (!Array.isArray(a)) return null; const m=new Map();
  for (const p of a){ const i=Array.isArray(p)?p[0]:p&&(p.input??p.x), o=Array.isArray(p)?p[1]:p&&(p.output??p.y); if (!isFinite(+i)||!isFinite(+o)) continue; m.set(Math.round(clamp(+i,0,255)), Math.round(clamp(+o,0,255))); }
  const r=[...m].sort((p,q)=>p[0]-q[0]).map(([input,output])=>({input,output})); return r.length>=2 ? r.slice(0,14) : null; }
const wedTrip=(v)=>{ const a=Array.isArray(v) ? v : v&&typeof v==='object' ? [v.cyanRed??v.r, v.magentaGreen??v.g, v.yellowBlue??v.b] : [0,0,0];
  return {cyanRed:wedNum(a[0],-100,100,0), magentaGreen:wedNum(a[1],-100,100,0), yellowBlue:wedNum(a[2],-100,100,0)}; };
function wedAdj(t, it){ const a=adjDefaults(t);
  if (t==='curves'){ for (const k of ['rgb','red','green','blue']){ const p=wedPts(it[k]); if (p) a[k]=p; } }
  else if (t==='levels'){ const v=it.rgb||it; a.rgb={shadowInput:wedNum(v.black??v.shadowInput,0,253,0), highlightInput:wedNum(v.white??v.highlightInput,2,255,255), shadowOutput:wedNum(v.outBlack??v.shadowOutput,0,255,0), highlightOutput:wedNum(v.outWhite??v.highlightOutput,0,255,255), midtoneInput:wedNum(v.gamma??v.midtoneInput,0.1,9.99,1)};
    if (a.rgb.highlightInput<=a.rgb.shadowInput) a.rgb.highlightInput=Math.min(255,a.rgb.shadowInput+2); }
  else if (t==='balance'){ for (const k of ['shadows','midtones','highlights']) if (it[k]) a[k]=wedTrip(it[k]); a.preserveLuminosity = it.preserve!==false; }
  else if (t==='hue'){ const m=it.master||it; a.master={hue:wedNum(m.hue,-180,180,0), saturation:wedNum(m.saturation,-100,100,0), lightness:wedNum(m.lightness,-100,100,0)}; }
  else if (t==='selc'){ for (const k of SELC_KEYS){ const v=it[k]; if (!v) continue; const q=Array.isArray(v)?v:[v.c,v.m,v.y,v.k]; a[k]={c:wedNum(q[0],-100,100,0), m:wedNum(q[1],-100,100,0), y:wedNum(q[2],-100,100,0), k:wedNum(q[3],-100,100,0)}; } a.mode = it.mode==='absolute' ? 'absolute' : 'relative'; }
  else if (t==='gmap'){ const st=(Array.isArray(it.stops)?it.stops:[]).map(s=>{ const c=wedHex(Array.isArray(s)?s[0]:s&&s.color, null), p=Array.isArray(s)?s[1]:s&&(s.pos??s.location); return c ? {location:wedNum(p,0,1,0), midpoint:0.5, color:hexCol(c)} : null; }).filter(Boolean).sort((p,q)=>p.location-q.location);
    if (st.length>=2) a.colorStops=st.slice(0,8); else a.colorStops=[{location:0,midpoint:0.5,color:hexCol('#1c2233')},{location:1,midpoint:0.5,color:hexCol('#ffe2b8')}]; }
  return a; }
function wedAdjOut(L){ const a=L.adj, t=adjType(L), P=p=>p.map(q=>[Math.round(q.input),Math.round(q.output)]), T=v=>[Math.round(v.cyanRed),Math.round(v.magentaGreen),Math.round(v.yellowBlue)];
  if (t==='curves') return {rgb:P(a.rgb), red:P(a.red), green:P(a.green), blue:P(a.blue)};
  if (t==='levels') return {rgb:{black:a.rgb.shadowInput, white:a.rgb.highlightInput, gamma:+(+a.rgb.midtoneInput).toFixed(2), outBlack:a.rgb.shadowOutput, outWhite:a.rgb.highlightOutput}};
  if (t==='balance') return {shadows:T(a.shadows), midtones:T(a.midtones), highlights:T(a.highlights)};
  if (t==='hue') return {hue:Math.round(a.master.hue), saturation:Math.round(a.master.saturation), lightness:Math.round(a.master.lightness)};
  if (t==='selc'){ const o={}; for (const k of SELC_KEYS){ const v=a[k]; if (v.c||v.m||v.y||v.k) o[k]=[v.c,v.m,v.y,v.k].map(Math.round); } return o; }
  if (t==='gmap') return {stops:a.colorStops.map(s=>[colHex(s.color), +(+s.location).toFixed(3)])};
  return {}; }
function wedSmooth(g, inv){ for (let i=0;i<=12;i++){ const t=i/12, s=t*t*(3-2*t), v=Math.round(255*(inv ? s : 1-s)); g.addColorStop(t,'rgb('+v+','+v+','+v+')'); } return g; }
function wedMask(m){ // → a layer mask drawn from the recipe's shape, or null for «everywhere»
  if (!m || typeof m!=='object' || !m.shape || m.shape==='full') return null;
  const W=doc.w, H=doc.h, c=mk(W,H), x=ctx2(c), inv=!!m.invert, sh=String(m.shape);
  if (sh==='linear'){ const g=x.createLinearGradient(wedNum(m.x1,-2,3,0)*W, wedNum(m.y1,-2,3,0.5)*H, wedNum(m.x2,-2,3,1)*W, wedNum(m.y2,-2,3,0.5)*H);
    x.fillStyle=wedSmooth(g, inv); x.fillRect(0,0,W,H); }
  else if (sh==='radial' || sh==='vignette'){ const vg=sh==='vignette', cx=wedNum(m.x,-1,2,0.5)*W, cy=wedNum(m.y,-1,2,0.5)*H,
      rx=Math.max(4, wedNum(m.rx,0.02,3,vg?0.62:0.35)*W), ry=Math.max(4, m.ry!=null ? wedNum(m.ry,0.02,3,0.35)*H : vg ? wedNum(m.rx,0.02,3,0.62)*H : rx), soft=wedNum(m.soft,0.05,1,vg?0.85:0.7);
    x.fillStyle = (vg!==inv) ? '#fff' : '#000'; x.fillRect(0,0,W,H);
    x.save(); x.translate(cx,cy); x.scale(1, ry/rx); const g=x.createRadialGradient(0,0,rx*(1-soft),0,0,rx); x.fillStyle=wedSmooth(g, vg!==inv);
    x.beginPath(); x.arc(0,0,rx,0,Math.PI*2); x.fill(); x.restore(); }
  else return null;
  return maskGrayToAlpha({canvas:c, ctx:x, enabled:true}); }
function wedGlow(base, it){ // the frame (small) → highlights → gaussian blur → full-size layer; colours kept
  const W=base.width, H=base.height, d=ctx2(base,{willReadFrequently:true}).getImageData(0,0,W,H), p=d.data, N=W*H, th=wedNum(it.threshold,0,0.95,0.55);
  const ch=[new Float32Array(N),new Float32Array(N),new Float32Array(N)];
  for (let i=0;i<N;i++){ const j=i*4, l=(0.299*p[j]+0.587*p[j+1]+0.114*p[j+2])/255; let f=1;
    if (th>0){ const u=clamp((l-th)/Math.max(0.05,1-th),0,1); f=u*u*(3-2*u); }
    ch[0][i]=p[j]*f; ch[1][i]=p[j+1]*f; ch[2][i]=p[j+2]*f; }
  const sig=Math.max(0.6, wedNum(it.radius,0.003,0.12,0.02)*Math.max(W,H)), bl=ch.map(f=>gauss(f,W,H,sig));
  for (let i=0;i<N;i++){ const j=i*4; p[j]=clamp(bl[0][i],0,255); p[j+1]=clamp(bl[1][i],0,255); p[j+2]=clamp(bl[2][i],0,255); p[j+3]=255; }
  const s=mk(W,H); ctx2(s).putImageData(d,0,0); return s; }
function wedLayer(it, base){
  if (!it || typeof it!=='object') return null; const t=String(it.type||'').toLowerCase().trim(), nm=String(it.name||'').trim().slice(0,60); let L;
  if (WED_ADJ[t]){ const k=WED_ADJ[t]; L=newAdj(k, nm||ADJ_NAMES[k]); L.adj=wedAdj(k, it); L.blend=wedBlend(it.blend, k==='gmap'?'soft-light':'source-over'); }
  else if (t==='light' || t==='shade' || t==='fill'){ const dk=t==='shade'; L=newLayer(nm||(dk?'Тень':'Свет'));
    L.ctx.fillStyle=wedHex(it.color, dk?'#1d2236':'#ffb46a'); L.ctx.fillRect(0,0,doc.w,doc.h); L.blend=wedBlend(it.blend, dk?'multiply':'soft-light'); }
  else if (t==='glow'){ if (!base) return null; L=newLayer(nm||'Свечение'); L.ctx.imageSmoothingQuality='high'; L.ctx.drawImage(wedGlow(base, it),0,0,doc.w,doc.h); L.blend=wedBlend(it.blend,'screen'); }
  else return null;
  const op=+it.opacity; L.opacity = isFinite(op) ? clamp(op>1 ? op/100 : op, 0.01, 1) : (t==='gmap'?0.3:t==='glow'?0.25:1);
  const m=wedMask(it.mask); if (m) L.mask=m; if (it.hidden===true) L.visible=false;
  L._wed=JSON.parse(JSON.stringify(Object.assign({}, it, {type:t}))); L.saved=false; L.dirty=true;
  return L; }
function wedRead(G){ // the group as it is NOW (her hand edits included) → recipe layers
  return doc.layers.filter(x=>x.parent===G).map(L=>{ const r=Object.assign({}, L._wed||{type:isAdj(L)?adjType(L):'light'});
    if (isAdj(L)) Object.assign(r, wedAdjOut(L)); r.name=L.name; r.opacity=Math.round(L.opacity*100); r.blend=blendToPsd(L.blend);
    if (!L.visible) r.hidden=true; else delete r.hidden; if (!L.mask) delete r.mask; else if (!r.mask) r.mask='нарисована руками';
    return r; }); }
/* ---- one press: picture + words → recipe → group ---- */
async function wedGo(){
  const w=wed; if (!doc || !w || w.busy) return; const ta=$('#wedText'), text=(ta?ta.value:w.text||'').trim();
  if (!text){ toast('Напиши словами, каким сделать кадр',2200); if (ta) ta.focus(); return; }
  if (!orNeed()) return;
  const alive=wedAlive(), G=alive?w.G:null, mode=genCfg.wedDeep?'deep':'fast', CM=CRIT_MODELS[mode];
  const prev = G ? {layers:wedRead(G), steps:w.steps.map(s=>s.text)} : null;
  const k=Math.min(1,(mode==='deep'?1568:1024)/Math.max(doc.w,doc.h)), W=Math.max(8,Math.round(doc.w*k)), H=Math.max(8,Math.round(doc.h*k));
  const full={x:0,y:0,w:doc.w,h:doc.h}, before=regionImage(full,W,H,G?[G]:[]), after = G && edProv()!=='google' ? regionImage(full,W,H) : null;
  Object.assign(w,{busy:true, cancelled:false, mode, t0:Date.now(), text}); wedBuild();
  const ask=wedPrompt(text, prev, !!after), u1=before.toDataURL('image/jpeg',0.88);
  const content=[{type:'text', text:ask},{type:'image_url', image_url:{url:u1}}]; if (after) content.push({type:'image_url', image_url:{url:after.toDataURL('image/jpeg',0.88)}});
  const body={model: mode==='deep' ? CM.or : (genCfg.orVision||CM.or), messages:[{role:'user', content}], response_format:{type:'json_object'}, temperature:0.4};
  let j=null, cost=0; netSess=w;
  try{ let txt='';
    const ms = mode==='deep' ? 360000 : 120000;
    if (edProv()==='google') txt=await ggVision(ask, u1, {json:true, model:CM.gg, ms, temperature:0.4});
    else { const r=await (await netFetch(orBaseUrl()+'/api/v1/chat/completions',{method:'POST', headers:{'Authorization':'Bearer '+genCfg.orKey.trim(),'Content-Type':'application/json'}, body:JSON.stringify(body)},ms)).json();
      txt=(r.choices&&r.choices[0]&&r.choices[0].message&&r.choices[0].message.content)||''; cost=(r.usage&&r.usage.cost)||0; }
    const m=String(txt).match(/\{[\s\S]*\}/); if (!m) throw new Error('модель ответила не по форме');
    j=JSON.parse(m[0]); if (!Array.isArray(j.layers) || !j.layers.length) throw new Error('модель не прислала ни одного слоя');
  }catch(e){ netSess=null; if (wed!==w || w.cancelled) return; w.busy=false; wedBuild(); if (e.message!=='cancel'){ console.error(e); toast('Правка словами: '+e.message,4500); } return; }
  netSess=null; if (wed!==w || w.cancelled || !doc) return;
  if (G && !doc.layers.includes(G)){ w.busy=false; w.G=null; wedBuild(); toast('Группу удалили, пока модель думала — нажми ещё раз',3000); return; }
  try{ wedApply(j, text, G); }catch(e){ console.error(e); toast('Правка словами: не собрала слои — '+e.message,4500); }
  w.busy=false; w.cost=cost; w.secs=Math.round((Date.now()-w.t0)/1000); w.summary=String(j.summary||'').slice(0,400);
  const t2=$('#wedText'); if (t2){ t2.value=''; } w.text=''; wedBuild(); dockPlace($('#wedbar'));
}
function wedApply(j, text, G){
  const items=j.layers.slice(0,10), needGlow=items.some(it=>it && String(it.type).toLowerCase()==='glow');
  let base=null; if (needGlow){ const k=Math.min(1,900/Math.max(doc.w,doc.h)); base=regionImage({x:0,y:0,w:doc.w,h:doc.h}, Math.max(8,Math.round(doc.w*k)), Math.max(8,Math.round(doc.h*k)), G?[G]:[]); }
  const kids=items.map(it=>wedLayer(it, base)).filter(Boolean); if (!kids.length) throw new Error('ни одного понятного слоя');
  const nm='✦ '+(String(j.name||'').trim().slice(0,40) || text.slice(0,40));
  const fresh=!G; if (fresh){ G=newGroup(nm); G.blend='pass'; G._wedG=true; if (sel) G.mask=newMask(G,true); }
  const nameB=G.name, stepsB=(G._wedSteps||[]).slice(), b=structSnap();
  if (!fresh){ for (const x of doc.layers.filter(x=>isDesc(x,G))) doc.layers.splice(doc.layers.indexOf(x),1); }
  else doc.layers.push(G);
  const gi=doc.layers.indexOf(G); kids.forEach(L=>L.parent=G); doc.layers.splice(gi,0,...kids);
  G.name=nm; G.collapsed=false; const steps=stepsB.concat([text]).slice(-8); G._wedSteps=steps; doc.active=doc.layers.indexOf(G); doc.editMask=false;
  const a=structSnap();
  pushHist({undo(){ structLoad(b); G.name=nameB; G._wedSteps=stepsB; if (wed && wed.G===G){ wed.steps=stepsB.map(t=>({text:t})); if (fresh) wed.G=null; } layersChanged(); requestRender(); },
            redo(){ structLoad(a); G.name=nm; G._wedSteps=steps; if (wed){ wed.G=G; wed.steps=steps.map(t=>({text:t})); } layersChanged(); requestRender(); }, bytes: kids.filter(L=>!isAdj(L)).length*doc.w*doc.h*4});
  wed.G=G; wed.steps=steps.map(t=>({text:t}));
  layersChanged(); requestRender(); markDirty();
}
