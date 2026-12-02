"use strict";
(() => {
  const PREFIX = "tnc-regenbogen-thale-readings-v2";
  const DB = "tnc-regenbogen-thale-photos-v1";
  const VALID = new Set(["electricity", "water", "materials"]);
  const LEGACY_ITEMS = [
    {key:"papier",label:"Toilettenpapier",unit:"Kartons"},
    {key:"handtuecher",label:"Papierhandtücher",unit:"Kartons"},
    {key:"muell",label:"Müllsäcke",unit:"Kartons"},
    {key:"windeln",label:"Windeln",unit:"Kartons"},
    {key:"feucht",label:"Feuchttücher",unit:"Kartons"},
    {key:"reiniger",label:"Reinigungsmittel",unit:"Kanister"}
  ];
  let ITEMS = LEGACY_ITEMS;
  let usingChefConfig = false;
  const quantityUnit = unit => !["Liter","kg"].includes(unit);
  function loadChefItems(){
    // Configuration is only shared within this same browser, not across devices.
    // Never use an unrelated chain's metric configuration for Regenbogen Thale.
    try{
      const config = JSON.parse(localStorage.getItem("tnc-setup-metrics")||"null");
      const store = JSON.parse(localStorage.getItem("tnc-setup-branches")||"null");
      const belongs = !!store?.branches?.some(b=>/regenbogen/i.test(b.name||"") && /thale/i.test(b.city||""));
      if (!belongs || config?.industry!=="Kindergarten / Kita" || !Array.isArray(config.items)) return LEGACY_ITEMS;
      const selected=config.items.filter(item=>item && item.active===true &&
        ["betriebsmittel","zusatz"].includes(item.group) && config.groups?.[item.group]===true &&
        typeof item.id==="string" && typeof item.name==="string" && typeof item.unit==="string" && item.unit.trim());
      usingChefConfig = true;
      return selected.map(item=>({key:item.id,label:item.name,unit:item.unit}));
    }catch{return LEGACY_ITEMS;}
  }
  function recordedItems(reading){
    return Object.entries(reading.items||{}).map(([key,amount])=>{
      const legacy=LEGACY_ITEMS.find(item=>item.key===key);
      const current=ITEMS.find(item=>item.key===key);
      return {key, amount, label:reading.itemLabels?.[key]||legacy?.label||current?.label||key,
        unit:reading.itemUnits?.[key]||legacy?.unit||current?.unit||"Einheit"};
    });
  }
  const TITLES = {
    electricity: "Stromerfassung",water:"Wassererfassung",materials:"Betriebsmittel"
  };
  const $ = id => document.getElementById(id);
  const numberFormat = new Intl.NumberFormat("de-DE",{maximumFractionDigits:3});
  const allTiles = [...document.querySelectorAll("[data-open]")];
  const localNow = (date=new Date()) => new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  const niceDate = str => {
    const d=new Date(str);
    return Number.isNaN(d.getTime()) ? str : d.toLocaleString("de-DE",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"});
  };
  let records = [];
  let active = null;
  let draftPhoto = null;
  let previewUrl = null;
  let historyUrls = [];
  let ocrBusy = false;
  let formBusy = false;
  const freshRecord = (section) => ({id:crypto.randomUUID?.()||"r-"+Date.now()+"-"+Math.random().toString(36).slice(2),section,at:localNow(),value:"",items:{},note:"",photoId:null,createdAt:""});
  const safeNumeric = value => /^\d{1,9}(?:[,.]\d{1,3})?$/.test(String(value).trim()) && Number.isFinite(Number(String(value).replace(",",".")));
  const safeWhole = value => /^(?:0|[1-9]\d{0,7})$/.test(String(value).trim());
  const num = value => Number(String(value).replace(",","."));
  const msg = (text,bad=false) => {
    const el=$("message");el.textContent=text;el.className="message show "+(bad?"warn":"ok");
  };
  function loadRecords() {
    try {
      const parsed=JSON.parse(localStorage.getItem(PREFIX)||"[]");
      return Array.isArray(parsed)?parsed.filter(r=>r&&VALID.has(r.section)&&typeof r.id==="string"&&typeof r.at==="string"
        &&typeof r.value==="string"&&r.items&&typeof r.items==="object"):[];
    }catch{return [];}
  }
  function saveRecords(next) {
    try{localStorage.setItem(PREFIX,JSON.stringify(next));return true;}catch{msg("Speichern fehlgeschlagen: Gerätespeicher prüfen.",true);return false;}
  }
  const bySection = section => records.filter(r=>r.section===section).sort((a,b)=>a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
  const last = section => bySection(section).at(-1)||null;
  const valueWithUnit = r => r.section==="materials"?"Erfasste Betriebsmittel":num(r.value).toLocaleString("de-DE",{maximumFractionDigits:3})+" "+(r.section==="water"?"m³":"kWh");
  const areaText = section => section==="materials"?(usingChefConfig?"Erfassungseinheiten wie von der Leitung festgelegt: ganze Rollen, Flaschen, Pakete, Kartons oder andere Gebinde.":"Beispielartikel: ganze Rollen, Flaschen, Pakete oder Kartons; die Einheit legt später die Leitung fest."):
    "Die neueste Ablesung steht oben. Nach jeder Ablesung wird der Zeitraum zum vorherigen Stand angezeigt.";
  const extUrl = file => URL.createObjectURL(file);
  function closeUrls(){
    if(previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl=null;
    historyUrls.forEach(x=>URL.revokeObjectURL(x));
    historyUrls=[];
  }
  function renderTiles() {
    allTiles.forEach(tile=>{
      const section=tile.dataset.open;
      const rows=bySection(section);
      const done=rows.length>0;
      const state=tile.querySelector("[data-state]");
      state.textContent=done?rows.length+" "+(rows.length===1?"Ablesung":"Ablesungen"):"Noch keine Ablesung";
      state.classList.toggle("done",done);
      tile.setAttribute("aria-expanded",String(active===section));
      const extra=tile.querySelector("[data-latest]");
      if(extra) extra.textContent=done?"Zuletzt "+niceDate(rows.at(-1).at):"";
    });
  }
  async function photoDb(){
    if(!("indexedDB" in window))throw Error("Bildspeicher wird von diesem Browser nicht unterstützt.");
    return await new Promise((resolve,reject)=>{
      const req=indexedDB.open(DB,1);
      req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains("photos"))req.result.createObjectStore("photos");};
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(Error("Bildspeicher konnte nicht geöffnet werden."));
    });
  }
  async function storePhoto(id,blob) {
    const db=await photoDb();
    try{await new Promise((resolve,reject)=>{
      const tx=db.transaction("photos","readwrite");
      tx.objectStore("photos").put(blob,id);
      tx.oncomplete=resolve;
      tx.onerror=()=>reject(Error("Foto konnte nicht gespeichert werden."));
      tx.onabort=()=>reject(Error("Foto konnte nicht gespeichert werden."));
    });}finally{db.close();}
  }
  async function getPhoto(id){
    if(!id)return null;
    const db=await photoDb();
    try{return await new Promise((resolve,reject)=>{
      const tx=db.transaction("photos","readonly");
      const req=tx.objectStore("photos").get(id);
      req.onsuccess=()=>resolve(req.result||null);
      req.onerror=()=>reject(Error("Foto konnte nicht gelesen werden."));
    });}finally{db.close();}
  }
  async function compress(file){
    if(file.size>20*1024*1024)throw Error("Bitte ein Bild mit maximal 20 MB auswählen.");
    const temp=extUrl(file);
    try{
      const image=await new Promise((resolve,reject)=>{
        const el=new Image();
        el.onload=()=>resolve(el);el.onerror=()=>reject(Error("Bildformat kann nicht gelesen werden."));
        el.src=temp;
      });
      const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
      const canvas=document.createElement("canvas");
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext("2d");if(!ctx)throw Error("Bildverarbeitung nicht verfügbar.");
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error("Bild konnte nicht verkleinert werden.")),"image/jpeg",.79));
    }finally{URL.revokeObjectURL(temp);}
  }
  function closeForm(){
    closeUrls();draftPhoto=null;ocrBusy=false;
    $("readingForm").hidden=true;$("photoPreview").hidden=true;$("ocrOutput").hidden=true;
    $("readingFormElement").reset();
    $("photoStatus").textContent="Noch kein Foto aufgenommen.";
  }
  function refreshHistory() {
    const panel=$("sectionDetails");
    const rows=bySection(active);
    $("sectionTitle").textContent=TITLES[active];
    $("sectionIntro").textContent=areaText(active);
    const latest=rows.at(-1)||null;
    $("latestValue").textContent=latest?(latest.section==="materials"?"Zuletzt "+recordedItems(latest).length+" Artikel gemeldet":valueWithUnit(latest)):"–";
    $("latestTime").textContent=latest?niceDate(latest.at):"Noch keine Ablesung";
    const prior=rows.at(-2);
    const diff=$("sinceLast");
    if(latest&&prior&&active!=="materials"){
      const delta=Math.round((num(latest.value)-num(prior.value))*1000)/1000;
      diff.textContent="+"+numberFormat.format(delta)+" "+(active==="water"?"m³":"kWh")+" seit vorheriger Ablesung";
    }else if(active==="materials"){
      diff.textContent="Ganze verbrauchte Gebinde pro Eintrag; nicht automatisch als Bestand oder Lieferung werten";
    }else{
      diff.textContent=latest?"Erste Ablesung · Ausgangsstand":"Ab zwei Ablesungen wird die Differenz berechnet";
    }
    $("readingCount").textContent=rows.length+" "+(rows.length===1?"Eintrag":"Einträge");
    const list=$("readingHistory");
    list.replaceChildren();
    closeUrls();
    if(!rows.length){
      const empty=document.createElement("li");empty.className="history-empty";
      empty.textContent="Noch keine Ablesungen. Mit + eine neue Ablesung erfassen.";
      list.appendChild(empty);
      return;
    }
    [...rows].reverse().forEach((r,idx)=>{
      const li=document.createElement("li");li.className="reading-row";
      const head=document.createElement("div");head.className="reading-row-head";
      const date=document.createElement("span");date.textContent=niceDate(r.at);
      const val=document.createElement("strong");
      if(active==="materials"){
        val.textContent=recordedItems(r).length+" Positionen";
      }else val.textContent=valueWithUnit(r);
      head.append(date,val);li.appendChild(head);
      if(active==="materials"){
        const d=document.createElement("p");d.className="reading-sub";
        d.textContent=recordedItems(r).map(item=>item.label+": "+item.amount+" "+item.unit).join(" · ");
        li.appendChild(d);
      }else if(idx<rows.length-1){
        const previous=rows[rows.length-idx-2];
        const diff=Math.round((num(r.value)-num(previous.value))*1000)/1000;
        const d=document.createElement("p");d.className="reading-sub";d.textContent="+"+numberFormat.format(diff)+" "+(active==="water"?"m³":"kWh")+" seit vorheriger Ablesung";
        li.appendChild(d);
      }else{
        const d=document.createElement("p");d.className="reading-sub";d.textContent="Ausgangsstand";li.appendChild(d);
      }
      if(r.note){
        const note=document.createElement("p");note.className="reading-note";note.textContent=r.note;li.appendChild(note);
      }
      if(r.photoId){
        const img=document.createElement("img");img.alt="Foto zur Ablesung";img.className="reading-photo";img.loading="lazy";
        li.appendChild(img);
        getPhoto(r.photoId).then(blob=>{
          if(blob && panel.hidden===false && active===r.section && li.isConnected){
            const url=extUrl(blob);historyUrls.push(url);img.src=url;
          }
        }).catch(()=>{img.alt="Foto derzeit nicht verfügbar";});
      }
      const st=document.createElement("p");st.className="reading-local";st.textContent="Auf diesem Gerät gespeichert · zentrale Übertragung fehlt";
      li.appendChild(st);list.appendChild(li);
    });
  }
  function openSection(section){
    if(!VALID.has(section))return;
    if(active!==section)closeForm();
    active=section;renderTiles();$("sectionDetails").hidden=false;
    refreshHistory();$("sectionDetails").scrollIntoView({block:"start",behavior:"smooth"});
  }
  function closeSection(){
    closeForm();active=null;$("sectionDetails").hidden=true;renderTiles();closeUrls();
  }
  function showForm(){
    if(!active)return;
    const current=freshRecord(active);
    closeForm();
    $("readingForm").hidden=false;
    $("readingDate").value=current.at;
    $("readingFormTitle").textContent=active==="materials"?"Neue Betriebsmittel-Erfassung":"Neue "+(active==="water"?"Wasser":"Strom")+"ablesung";
    const rows=bySection(active);
    const prev=rows.at(-1);
    $("previousHint").textContent=active==="materials"?
      "Bitte nur die von der Leitung festgelegte Einheit erfassen: ganze Gebinde wie Rollen, Flaschen, Pakete oder Kartons. Angebrochene Gebinde zählen nicht.":
      prev?"Vorheriger Stand: "+valueWithUnit(prev)+" am "+niceDate(prev.at):
        "Noch kein vorheriger Stand: Diese Ablesung ist der Ausgangsstand.";
    const values=$("readingValues");values.replaceChildren();
    const material=active==="materials";
    $("materialHint").hidden=!material;
    if(material){
      const grid=document.createElement("div");grid.className="materials";
      ITEMS.forEach(item=>{
        const label=document.createElement("label");label.className="field";
        const text=document.createElement("span");text.textContent=item.label+" ("+item.unit+") *";
        const input=document.createElement("input");input.type="text";input.inputMode="numeric";
        input.autocomplete="off";input.placeholder="0";input.name=item.key;
        input.inputMode=quantityUnit(item.unit)?"numeric":"decimal";
        input.value="";input.setAttribute("aria-label",item.label);
        const info=document.createElement("small");info.textContent=quantityUnit(item.unit)?"Ganze "+item.unit+" · 0 ist zulässig":"Menge in "+item.unit+" · 0 ist zulässig";
        label.append(text,input,info);grid.appendChild(label);
      });
      values.appendChild(grid);
    }else{
      const label=document.createElement("label");label.className="field";
      const title=document.createElement("span");title.textContent=(active==="water"?"Wasserzähler (m³)":"Stromzähler (kWh)")+" *";
      const input=document.createElement("input");input.name="readingValue";input.id="readingValue";input.type="text";
      input.inputMode="decimal";input.autocomplete="off";input.placeholder="Zählerstand";input.required=true;
      input.setAttribute("aria-label",active==="water"?"Wasserzähler":"Stromzähler");
      const info=document.createElement("small");info.textContent="Keine Tausenderpunkte; Komma für Nachkommastellen; Erkennung unbedingt prüfen.";
      label.append(title,input,info);values.appendChild(label);
    }
    $("ocrTargetBox").hidden=!material;
    if(material){
      const select=$("ocrTarget");select.replaceChildren();
      ITEMS.forEach(item=>{const option=document.createElement("option");option.value=item.key;option.textContent=item.label;select.appendChild(option);});
    }
    $("photoCamera").value="";$("photoUpload").value="";
    updateSummary();
    $("readingForm").scrollIntoView({behavior:"smooth",block:"start"});
  }
  function updateSummary(){
    const at=$("readingDate").value;
    $("summaryWhen").textContent=at?niceDate(at):"Bitte Datum und Uhrzeit eingeben";
    if(active==="materials"){
      const vals=ITEMS.map(i=>{const el=document.querySelector('[name="'+i.key+'"]');return i.label+": "+(el?.value||"–")+" "+i.unit;});
      $("summaryValues").textContent=vals.join(" · ");
    }else $("summaryValues").textContent=($("readingValue")?.value||"–")+" "+(active==="water"?"m³":"kWh");
    $("summaryPhoto").textContent=draftPhoto?"Foto hinzugefügt":"Ohne Foto";
  }
  async function onFile(file){
    if(!file)return;
    try{
      if(!file.type.startsWith("image/"))throw Error("Bitte ein Foto auswählen.");
      $("photoStatus").textContent="Foto wird vorbereitet …";
      draftPhoto=await compress(file);
      if(previewUrl)URL.revokeObjectURL(previewUrl);
      previewUrl=extUrl(draftPhoto);
      const img=$("photoPreview");img.src=previewUrl;img.hidden=false;
      $("ocrOutput").hidden=true;$("photoStatus").textContent="Foto vorbereitet. Auf „Zahlen erkennen“ tippen oder direkt manuell erfassen.";
      updateSummary();
    }catch(error){draftPhoto=null;$("photoStatus").textContent=error.message||"Foto konnte nicht geöffnet werden.";msg("Foto konnte nicht vorbereitet werden: "+(error.message||"Unbekannter Fehler"),true);}
  }
  async function tesseractApi(){
    if(window.Tesseract?.createWorker)return window.Tesseract;
    const existing=document.getElementById("tnc-ocr-script");
    if(existing) {await new Promise((resolve,reject)=>{
      if(window.Tesseract?.createWorker)return resolve();
      existing.addEventListener("load",resolve,{once:true});existing.addEventListener("error",reject,{once:true});
    });return window.Tesseract;}
    await new Promise((resolve,reject)=>{
      const script=document.createElement("script");script.id="tnc-ocr-script";
      script.src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
      script.onload=resolve;script.onerror=()=>reject(Error("Texterkennung konnte nicht geladen werden. Internetverbindung prüfen."));
      document.head.appendChild(script);
    });
    if(!window.Tesseract?.createWorker)throw Error("Texterkennung ist in diesem Browser nicht verfügbar.");
    return window.Tesseract;
  }
  async function runOcr(){
    if(!draftPhoto||ocrBusy)return;
    ocrBusy=true;
    $("ocrBtn").disabled=true;
    $("ocrStatus").textContent="Texterkennung wird lokal gestartet … beim ersten Mal werden Sprachdaten geladen.";
    const panel=$("ocrOutput");panel.hidden=false;
    let worker;
    try{
      const api=await tesseractApi();
      worker=await api.createWorker("eng");
      $("ocrStatus").textContent="Das Foto wird nach Zahlen durchsucht …";
      const result=await worker.recognize(draftPhoto);
      const raw=String(result?.data?.text||"").trim();
      const digits=[...raw.matchAll(/(?:^|[^\d])(\d{1,9}(?:[.,]\d{1,3})?)(?=[^\d]|$)/gm)]
        .map(m=>m[1]).filter(x=>x&&x.length>0);
      const suggestions=[...new Set(digits)].slice(0,12);
      const container=$("ocrSuggestions");container.replaceChildren();
      const visible=document.createElement("p");visible.className="ocr-raw";
      visible.textContent=raw?"Gelesener Text: "+raw.slice(0,500):
        "Keine gut lesbaren Ziffern gefunden. Bitte manuell erfassen.";
      container.appendChild(visible);
      if(suggestions.length){
        const hint=document.createElement("p");hint.className="ocr-hint";
        hint.textContent=active==="materials"?
          "Zahlen auf Kartons können Artikelnummern sein. Einen Vorschlag nur nach Sichtprüfung beim richtigen Artikel übernehmen.":
          "Zählernummern können als Zählerstände erscheinen. Bitte einen Vorschlag ausschließlich nach Sichtprüfung übernehmen.";
        container.appendChild(hint);
        const area=document.createElement("div");area.className="ocr-candidates";
        suggestions.forEach(candidate=>{
          const btn=document.createElement("button");btn.type="button";btn.className="btn ocr-choice";btn.textContent=candidate+" übernehmen";
          btn.addEventListener("click",()=>{
            const id=active==="materials"?$("ocrTarget").value:"readingValue";
            const input=active==="materials"?document.querySelector('[name="'+id+'"]'):$("readingValue");
            if(input){input.value=candidate;input.dispatchEvent(new Event("input",{bubbles:true}));updateSummary();}
          });
          area.appendChild(btn);
        });
        container.appendChild(area);
      }
      $("ocrStatus").textContent="Zahlen erkannt – bitte das Foto mit dem Wert vergleichen. Nichts wurde automatisch gespeichert.";
    }catch(error){
      $("ocrStatus").textContent=(error.message||"Texterkennung fehlgeschlagen.")+" Die manuelle Eingabe bleibt möglich.";
    }finally{
      try{await worker?.terminate();}catch{}
      ocrBusy=false;$("ocrBtn").disabled=false;
    }
  }
  async function saveReading(event){
    event.preventDefault();
    if(!active||formBusy)return;
    const section=active,at=$("readingDate").value;
    const time=new Date(at).getTime();
    if(!at||!Number.isFinite(time)||time<Date.UTC(2000,0,1)||time>Date.now()+5*60000){
      msg("Bitte ein gültiges Datum mit Uhrzeit eingeben (nicht in der Zukunft).",true);return;
    }
    const rows=bySection(section),previous=rows.at(-1);
    if(previous&&time<=new Date(previous.at).getTime()){
      msg("Datum/Uhrzeit muss nach der letzten Ablesung ("+niceDate(previous.at)+") liegen.",true);return;
    }
    const r=freshRecord(section);
    r.at=new Date(at).toISOString();
    r.note=$("readingNote").value.trim();
    if(section==="materials"){
      for(const item of ITEMS){
        const field=document.querySelector('[name="'+item.key+'"]');
        const value=field?.value.trim()||"";
        if(!(quantityUnit(item.unit)?safeWhole(value):safeNumeric(value))){field?.setAttribute("aria-invalid","true");
          msg("Für "+item.label+" bitte "+(quantityUnit(item.unit)?"ganze "+item.unit:"eine gültige Menge in "+item.unit)+" ab 0 erfassen.",true);field?.focus();return;}
        r.items[item.key]=value;
        r.itemUnits ??= {};r.itemLabels ??= {};
        r.itemUnits[item.key]=item.unit;r.itemLabels[item.key]=item.label;
      }
    }else{
      const input=$("readingValue");
      const value=input.value.trim();
      if(!safeNumeric(value)){input.setAttribute("aria-invalid","true");msg("Bitte einen gültigen Zählerstand ohne Tausenderpunkte mit maximal drei Nachkommastellen eingeben.",true);input.focus();return;}
      if(previous&&num(value)<num(previous.value)){
        msg("Der Stand darf nicht unter dem letzten Wert ("+valueWithUnit(previous)+") liegen. Bei Zählerwechsel bitte dokumentieren und später mit der Zentrale klären.",true);return;
      }
      r.value=value;
    }
    formBusy=true;$("saveReading").disabled=true;
    try{
      if(draftPhoto){
        r.photoId=r.id;
        try{await storePhoto(r.id,draftPhoto);}
        catch(error){msg("Foto konnte nicht gesichert werden. Ablesung wurde NICHT gespeichert: "+(error.message||""),true);return;}
      }
      r.createdAt=new Date().toISOString();
      const next=[...records,r];
      if(!saveRecords(next))return;
      records=next;
      closeForm();refreshHistory();renderTiles();
      msg("Ablesung vom "+niceDate(r.at)+" gespeichert – nur auf diesem Gerät. Eine Übermittlung an die Leitung ist noch nicht eingerichtet.");
    }finally{formBusy=false;$("saveReading").disabled=false;}
  }
  function initial(){
    ITEMS=loadChefItems();
    records=loadRecords();
    allTiles.forEach(tile=>tile.addEventListener("click",()=>{
      const section=tile.dataset.open;
      if(active===section)closeSection();else openSection(section);
    }));
    $("closeDetails").addEventListener("click",closeSection);
    $("newReading").addEventListener("click",showForm);
    $("closeForm").addEventListener("click",closeForm);
    $("cancelForm").addEventListener("click",closeForm);
    $("readingFormElement").addEventListener("submit",saveReading);
    $("photoCamera").addEventListener("change",e=>onFile(e.target.files?.[0]));
    $("photoUpload").addEventListener("change",e=>onFile(e.target.files?.[0]));
    $("ocrBtn").addEventListener("click",runOcr);
    $("readingFormElement").addEventListener("input",updateSummary);
    renderTiles();
  }
  initial();
})();