// Check the actual deployed static app in headless Chrome, including typing.
// No real customer data are used or uploaded.
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function check(value, reason) { if (!value) throw new Error(reason); }
async function waitFor(fn, max = 14000, step = 200) {
  const started = Date.now();
  let last;
  while (Date.now() - started < max) {
    try { const result = await fn(); if (result) return result; } catch (e) { last = e; }
    await delay(step);
  }
  throw last || new Error("Timed out waiting for page readiness");
}
const chrome = process.env.CHROME_BIN || ["google-chrome", "chromium", "chromium-browser"].find(b => {
  try { execFileSync("which", [b], { stdio: "ignore" }); return true; } catch { return false; }
});
check(chrome, "Chrome/Chromium is required for the browser smoke test.");
const previewUrl = "http://127.0.0.1:4173" + (process.env.TNC_SITE_BASE === "/" ? "/" : "/Thenumberscheck/");
const directory = await mkdtemp(join(tmpdir(), "tnc-browser-"));
const server = spawn("bunx", ["vite","preview","--config","vite.pages.config.ts","--host","127.0.0.1","--port","4173","--strictPort"], { stdio: "pipe" });
let chromeProc;
let socket;
let messages = new Map(), serial = 1, exceptions = [];
let ok = false;
try {
  await waitFor(async () => { const r = await fetch((previewUrl + "")); return r.ok; });
  const port = 9222;
  console.log("Starting browser smoke test with", chrome);
  chromeProc = spawn(chrome, [
    "--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage",
    "--no-first-run","--no-default-browser-check","--disable-extensions","--disable-background-networking","--remote-debugging-port=" + port,"--user-data-dir=" + directory,"about:blank",
  ], { stdio: ["ignore","ignore","pipe"] });
  chromeProc.on("error", err => console.error("Chrome start error:", String(err)));
  chromeProc.stderr?.on("data", data => console.warn("Chrome stderr:", String(data).slice(0,160)));
  await waitFor(async () => {
    const response = await fetch("http://127.0.0.1:" + port + "/json");
    return response.ok;
  },55000);
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json")).json();
  check(tabs.length && tabs[0].webSocketDebuggerUrl, "No Chrome debugging target");
  socket = new WebSocket(tabs[0].webSocketDebuggerUrl);
  await new Promise((resolve,reject) => {
    socket.addEventListener("open",resolve,{once:true});
    socket.addEventListener("error",reject,{once:true});
  });
  socket.addEventListener("message",e => {
    const value = JSON.parse(e.data);
    if (value.id && messages.has(value.id)) {
      const p=messages.get(value.id); messages.delete(value.id);
      if (value.error) p.reject(new Error(JSON.stringify(value.error)));
      else p.resolve(value.result);
    }
    if (value.method==="Runtime.exceptionThrown") exceptions.push(value.params?.exceptionDetails?.text || "Uncaught exception");
    if (value.method==="Debugger.paused") {
      const frames=(value.params?.callFrames || []).slice(0,20);
      console.error("DEBUG PAUSED STACK:",frames.map(f=>f.functionName+" @ "+f.url+":"+(f.location.lineNumber+1)+":"+(f.location.columnNumber+1)).join(" || "));
      cmd("Debugger.resume").catch(e=>console.warn("Could not resume debugger:",String(e)));
    }
  });
  function cmd(method,params={}) {
    const id=serial++;
    return new Promise((resolve,reject) => {
      const timer=setTimeout(()=>{messages.delete(id); reject(new Error("Browser not responding to "+method));},6500);
      messages.set(id,{resolve:x=>{clearTimeout(timer);resolve(x);},reject:x=>{clearTimeout(timer);reject(x);}});
      socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(expression) {
    const out=await cmd("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if (out.exceptionDetails) throw new Error("JS exception: "+JSON.stringify(out.exceptionDetails).slice(0,200));
    return out.result?.value;
  }
  await cmd("Page.enable");
  await cmd("Runtime.enable");
  await cmd("Debugger.enable");
  await cmd("Page.navigate",{url:(previewUrl + "?utm_source=chatgpt.com")});
  await waitFor(async () => (await evaluate("location.pathname.includes('/anmelden') && !!document.querySelector('#auth-email')")),18000);
  console.log("PASS: / redirects to /anmelden login/registration screen");

  await cmd("Page.navigate",{url:(previewUrl + "einrichtung?utm_source=chatgpt.com")});
  await waitFor(async () => (await evaluate("!!document.querySelector('#company')")),18000);
  await evaluate("document.querySelector('#company').focus()");
  const pauseTimer=setTimeout(()=>cmd("Debugger.pause").catch(e=>console.warn("pause failed:",String(e))),1500);
  await cmd("Input.insertText",{text:"Pruefunternehmen Muster GmbH"});
  clearTimeout(pauseTimer);
  await delay(400);
  const typed = await evaluate("document.querySelector('#company')?.value");
  check(typed==="Pruefunternehmen Muster GmbH","Company field typing failed, got "+JSON.stringify(typed));
  console.log("PASS: Browser remained responsive while entering company name");

  await evaluate("(()=>{ const e=document.querySelector('#industry'); const set=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set; set.call(e,'Fitnessstudio'); e.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await evaluate("document.querySelector('#branches').focus()");
  await cmd("Input.insertText",{text:"2"});
  await delay(250);
  const num=await evaluate("document.querySelector('#branches')?.value");
  check(num==="2","Branch count typing failed: "+JSON.stringify(num));
  await evaluate("document.querySelector('button[type=submit]').click()");
  await waitFor(async () => (await evaluate("location.pathname.includes('/filialen') && !!document.querySelector('.setup-card')")),12000);
  const status=await evaluate("({url:location.href,count:document.querySelectorAll('.setup-cards .setup-card').length})");
  check(status.count===2,"Expected two branch cards: "+JSON.stringify(status));
  const firstName=await evaluate("document.querySelector('.setup-cards input[id$=\"-name\"]')?.id");
  check(firstName,"Expected branch name input");
  await evaluate("document.getElementById("+JSON.stringify(firstName)+").focus()");
  await cmd("Input.insertText",{text:"Studio A"});
  await delay(300);
  const branchName=await evaluate("document.getElementById("+JSON.stringify(firstName)+")?.value");
  check(branchName==="Studio A","Branch input not responding: "+JSON.stringify(branchName));
  console.log("PASS: Onboarding branch form is responsive, " + JSON.stringify(status));

  // Exercise the new local-only reporting pages (no production/customer data).
  await evaluate("(()=>{localStorage.setItem('filialkompass-setup-draft',JSON.stringify({name:'Pruefunternehmen Muster GmbH',industry:'Fitnessstudio',branches:'1',regional:false}));localStorage.setItem('tnc-setup-branches',JSON.stringify({otherLabel:'',branches:[{id:'smoke-branch',name:'Studio A',city:'Thale',area:'100',counts:{members:'20'}}]}));localStorage.setItem('tnc-setup-metrics',JSON.stringify({industry:'Fitnessstudio',groups:{strom:true,wasser:true,betriebsmittel:false,zusatz:false},items:[]}));localStorage.setItem('tnc-setup-complete',JSON.stringify(true));})()");
  await cmd("Page.navigate",{url:(previewUrl + "monatsmeldung")});
  await waitFor(async () => await evaluate("!!document.querySelector('input[aria-label=\"Wasserzähler\"]')"),15000);
  await evaluate("document.querySelector('input[aria-label=\"Wasserzähler\"]').focus()");
  await cmd("Input.insertText",{text:"1234"});
  await evaluate("document.querySelector('input[aria-label=\"Stromzähler\"]').focus()");
  await cmd("Input.insertText",{text:"2345"});
  const water = await evaluate("document.querySelector('input[aria-label=\"Wasserzähler\"]').value");
  check(water==="1234","Meter reading field not responsive: "+JSON.stringify(water));
  await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Monatsmeldung abschließen'))?.click()");
  const storedReport=await waitFor(async()=>await evaluate("JSON.parse(localStorage.getItem('tnc-monthly-reports-v1')||'[]').find(r=>r.branchId==='smoke-branch')?.status"),8000);
  check(storedReport==="submitted","The report was not saved as submitted");
  console.log("PASS: Monthly reporting page saves submitted meter readings");
  await cmd("Page.navigate",{url:(previewUrl + "verlauf")});
  await waitFor(async()=>await evaluate("!!document.querySelector('.report-history-item')"),15000);
  const history=await evaluate("document.querySelector('.report-history-item')?.textContent");
  check(history?.includes("Abgesendet"),"Report was not listed in history");
  console.log("PASS: Monthly reporting history displays saved local submission");

  // Test Siebenspringe-style 1–2–3 reader independently of the React chef UI.
  await cmd("Page.navigate",{url:(previewUrl + "regenbogen-thale/")});
  await waitFor(async()=>await evaluate("!!document.querySelector('[data-open=\"water\"]')"),15000);
  check(await evaluate("document.querySelectorAll('.tile').length")===3,"Exactly three tiles expected");
  check(!await evaluate("!!document.querySelector('.sidebar')"),"No chef navigation on reader page");
  await evaluate("document.querySelector('[data-open=\"water\"]').click()");
  await waitFor(async()=>await evaluate("!!document.querySelector('#newReading')"),3000);
  check(await evaluate("document.querySelector('#latestTime').textContent.includes('Noch keine')"),"Initial reading not empty");
  await evaluate("document.querySelector('#newReading').click()");
  await waitFor(async()=>await evaluate("!!document.querySelector('#readingValue')"),3000);
  check(await evaluate("document.querySelectorAll('.reading-step').length")===3,"1–2–3 steps missing");
  check(await evaluate("!!document.querySelector('#readingDate').value"),"Reading date/time missing");
  // Select an image without a camera via an actual <input type=file>. Image is saved in IndexedDB.
  await evaluate("(async()=>{ const canvas=document.createElement('canvas');canvas.width=300;canvas.height=120;const c=canvas.getContext('2d');c.fillStyle='#fff';c.fillRect(0,0,300,120);c.fillStyle='#111';c.font='bold 54px Arial';c.fillText('1234',20,77);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const file=new File([blob],'test.png',{type:'image/png'});const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('#photoUpload');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()");
  await waitFor(async()=>await evaluate("document.querySelector('#photoStatus').textContent.includes('Foto vorbereitet')"),7000);
  // Mock OCR worker only in smoke test (production actually loads Tesseract.js on demand).
  await evaluate("window.Tesseract={createWorker:async()=>({recognize:async()=>({data:{text:'1234'}}),terminate:async()=>{}})}");
  await evaluate("document.querySelector('#ocrBtn').click()");
  await waitFor(async()=>await evaluate("!!document.querySelector('.ocr-choice')"),5000);
  await evaluate("document.querySelector('.ocr-choice').click()");
  check(await evaluate("document.querySelector('#readingValue').value")==="1234","OCR candidate not copied");
  await evaluate("document.querySelector('#readingFormElement').requestSubmit()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.reading-row').length===1"),6000);
  const first=await evaluate("JSON.parse(localStorage.getItem('tnc-regenbogen-thale-readings-v2')||'[]')[0]");
  check(first&&first.section==='water'&&first.photoId&&first.value==="1234"&&first.at,"Water+photo reading not persisted");
  const savedPhoto=await evaluate("(async()=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open('tnc-regenbogen-thale-photos-v1');r.onsuccess=()=>ok(r.result);r.onerror=no});const result=await new Promise((ok,no)=>{const tx=db.transaction('photos','readonly');const r=tx.objectStore('photos').get("+JSON.stringify(first.photoId)+");r.onsuccess=()=>ok(r.result);r.onerror=no});db.close();return !!result;})()");
  check(savedPhoto,"Photo blob missing from IndexedDB");
  check(await evaluate("document.querySelector('.reading-row-head').textContent.includes('1.234') && document.querySelector('.reading-row-head').textContent.includes(':')"),"Reading history should show the formatted value and date/time");

  await evaluate("document.querySelector('[data-open=\"materials\"]').click()");
  await evaluate("document.querySelector('#newReading').click()");
  await waitFor(async()=>await evaluate("!!document.querySelector('[name=\"papier\"]')"),3000);
  await evaluate("Array.from(document.querySelectorAll('.materials input')).forEach(input=>input.value='2')");
  await evaluate("document.querySelector('[name=\"windeln\"]').value='1,5'");
  await evaluate("document.querySelector('#readingFormElement').requestSubmit()");
  const validation=await evaluate("document.querySelector('#message').textContent");
  check(validation.includes("ganze"),"Fractional cartons must be rejected");
  await evaluate("document.querySelector('[name=\"windeln\"]').value='3'");
  await evaluate("document.querySelector('#readingFormElement').requestSubmit()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.reading-row').length===1"),5000);
  check(await evaluate("JSON.parse(localStorage.getItem('tnc-regenbogen-thale-readings-v2')||'[]').length")===2,
    "Material reading not persisted separately");

  await evaluate("document.querySelector('[data-open=\"electricity\"]').click()");
  await evaluate("document.querySelector('#newReading').click()");
  await evaluate("document.querySelector('#readingValue').focus()");
  await cmd("Input.insertText",{text:"5678"});
  await evaluate("document.querySelector('#readingFormElement').requestSubmit()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.reading-row').length===1"),5000);
  check(await evaluate("JSON.parse(localStorage.getItem('tnc-regenbogen-thale-readings-v2')||'[]').length")===3,
    "Electricity reading not stored");

  await cmd("Page.navigate",{url:(previewUrl + "regenbogen-thale/")});
  await waitFor(async()=>await evaluate("document.querySelector('[data-state=\"water\"]')?.textContent?.startsWith('1 ')"),8000);
  await evaluate("document.querySelector('[data-open=\"water\"]').click()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.reading-row').length===1"),5000);
  check(await evaluate("document.querySelector('#latestTime').textContent.includes(':')"),
    "Last reading's time not displayed");

  // Chief-selected ordering/recording units must replace hardcoded demo units on the SAME browser.
  await evaluate("(()=>{ const entries=JSON.parse(localStorage.getItem('tnc-regenbogen-thale-readings-v2')||'[]');entries.forEach(r=>{if(r.section==='materials')r.at=new Date(Date.now()-86400000).toISOString()});localStorage.setItem('tnc-regenbogen-thale-readings-v2',JSON.stringify(entries));localStorage.setItem('tnc-setup-branches',JSON.stringify({otherLabel:'',branches:[{id:'regenbogen-test',name:'Kita Regenbogen Thale',city:'Thale',area:'150',counts:{children:'20',staff:'5'}}]}));localStorage.setItem('tnc-setup-metrics',JSON.stringify({industry:'Kindergarten / Kita',groups:{strom:true,wasser:true,betriebsmittel:true,zusatz:true},items:[{id:'betriebsmittel-papierhandtücher',group:'betriebsmittel',name:'Papierhandtücher',unit:'Großrollen',active:true},{id:'betriebsmittel-reinigungsmittel',group:'betriebsmittel',name:'Reinigungsmittel',unit:'Flaschen',active:true},{id:'zusatz-windeln',group:'zusatz',name:'Windeln',unit:'Pakete',active:true}]}));})()");
  await cmd("Page.navigate",{url:(previewUrl + "regenbogen-thale/")});
  await waitFor(async()=>await evaluate("!!document.querySelector('[data-open=\"materials\"]')"),6000);
  await evaluate("document.querySelector('[data-open=\"materials\"]').click()");
  await evaluate("document.querySelector('#newReading').click()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.materials input').length===3"),4000);
  const configured=await evaluate("Array.from(document.querySelectorAll('.materials .field')).map(el=>el.textContent)");
  check(configured.some(x=>x.includes("Papierhandtücher (Großrollen)")),"Paper towels should be recorded in chief-selected Großrollen");
  check(configured.some(x=>x.includes("Reinigungsmittel (Flaschen)")),"Cleaner should be recorded in chief-selected Flaschen");
  check(configured.some(x=>x.includes("Windeln (Pakete)")),"Diapers should be recorded in chief-selected Pakete");
  check(!configured.some(x=>x.includes("Müllsäcke")),"Disabled/not configured materials must not appear");
  await evaluate("Array.from(document.querySelectorAll('.materials input')).forEach(input=>input.value='2')");
  await evaluate("document.querySelector('#readingFormElement').requestSubmit()");
  await waitFor(async()=>await evaluate("document.querySelectorAll('.reading-row').length===2"),5000);
  const storedUnits=await evaluate("JSON.parse(localStorage.getItem('tnc-regenbogen-thale-readings-v2')||'[]').filter(r=>r.section==='materials').map(r=>r.itemUnits||null)");
  check(storedUnits.some(x=>x?.["betriebsmittel-papierhandtücher"]==="Großrollen"&&x?.["betriebsmittel-reinigungsmittel"]==="Flaschen"),"Saved readings must retain the chief-selected units");
  const unitHistory=await evaluate("Array.from(document.querySelectorAll('.reading-sub')).map(el=>el.textContent)");
  check(unitHistory.some(x=>x.includes("Windeln: 3 Kartons")) && unitHistory.some(x=>x.includes("Papierhandtücher: 2 Großrollen")),
    "Old recorded units must remain unchanged after chef alters future units");
  console.log("PASS: Chef's configurable units reach Regenbogen Thale, store per-reading units and preserve historical units");

  console.log("PASS: Separate 3-tile reader, plus button, 1–2–3, date/time, photo, OCR suggestions, material validation, persistence");
  if (exceptions.length) console.warn("Browser JS exceptions:",exceptions.slice(0,5).join(" | "));
  ok=true;
} finally {
  try { socket?.close(); } catch {}
  try { chromeProc?.kill("SIGKILL"); } catch {}
  try { server.kill("SIGKILL"); } catch {}
  try { await rm(directory,{force:true,recursive:true}); } catch {}
}
process.exit(ok ? 0 : 1);