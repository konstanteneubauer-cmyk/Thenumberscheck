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
const directory = await mkdtemp(join(tmpdir(), "tnc-browser-"));
const server = spawn("bunx", ["vite","preview","--config","vite.pages.config.ts","--host","127.0.0.1","--port","4173","--strictPort"], { stdio: "pipe" });
let chromeProc;
let socket;
let messages = new Map(), serial = 1, exceptions = [];
let ok = false;
try {
  await waitFor(async () => { const r = await fetch("http://127.0.0.1:4173/Thenumberscheck/"); return r.ok; });
  const port = 9222;
  console.log("Starting browser smoke test with", chrome);
  chromeProc = spawn(chrome, [
    "--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage",
    "--no-first-run","--remote-debugging-port=" + port,"--user-data-dir=" + directory,"about:blank",
  ], { stdio: ["ignore","ignore","pipe"] });
  chromeProc.on("error", err => console.error("Chrome start error:", String(err)));
  chromeProc.stderr?.on("data", data => console.error("Chrome stderr:", String(data).slice(0,1000)));
  await waitFor(async () => {
    const response = await fetch("http://127.0.0.1:" + port + "/json");
    return response.ok;
  },20000);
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
  await cmd("Page.navigate",{url:"http://127.0.0.1:4173/Thenumberscheck/?utm_source=chatgpt.com"});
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
  await cmd("Page.navigate",{url:"http://127.0.0.1:4173/Thenumberscheck/monatsmeldung"});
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
  await cmd("Page.navigate",{url:"http://127.0.0.1:4173/Thenumberscheck/verlauf"});
  await waitFor(async()=>await evaluate("!!document.querySelector('.report-history-item')"),15000);
  const history=await evaluate("document.querySelector('.report-history-item')?.textContent");
  check(history?.includes("Abgesendet"),"Report was not listed in history");
  console.log("PASS: Monthly reporting history displays saved local submission");

  // The simplified reader is intentionally plain HTML/JS to avoid the React input freeze.
  await cmd("Page.navigate",{url:"http://127.0.0.1:4173/Thenumberscheck/regenbogen-thale/"});
  await waitFor(async()=>await evaluate("!!document.querySelector('[data-open=\"water\"]')"),15000);
  const numberOfTiles=await evaluate("document.querySelectorAll('.tile').length");
  check(numberOfTiles===3,"Reader must have exactly three overview tiles, got "+numberOfTiles);
  const readerHasChefMenu=await evaluate("!!document.querySelector('.sidebar')");
  check(!readerHasChefMenu,"Reader must not display the chief/administration menu");
  await evaluate("document.querySelector('[data-open=\"water\"]').click()");
  await waitFor(async()=>await evaluate("!!document.querySelector('#editorFields input#water')"),5000);
  await evaluate("document.querySelector('#water').focus()");
  await cmd("Input.insertText",{text:"1000"});
  await evaluate("document.querySelector('#sectionSave').click()");
  await waitFor(async()=>await evaluate("document.querySelector('[data-state=\"water\"]').textContent==='Erfasst'"),5000);
  await evaluate("document.querySelector('[data-open=\"electricity\"]').click()");
  await evaluate("document.querySelector('#electricity').focus()");
  await cmd("Input.insertText",{text:"2450"});
  await evaluate("document.querySelector('#sectionSave').click()");
  await waitFor(async()=>await evaluate("document.querySelector('[data-state=\"electricity\"]').textContent==='Erfasst'"),5000);
  await evaluate("document.querySelector('[data-open=\"materials\"]').click()");
  await evaluate("Array.from(document.querySelectorAll('#editorFields input')).forEach(input=>{input.value='2';})");
  await evaluate("document.querySelector('#sectionSave').click()");
  await waitFor(async()=>await evaluate("document.querySelector('[data-state=\"materials\"]').textContent==='Erfasst'"),5000);
  await evaluate("document.querySelector('#finishBtn').click()");
  const readerReport=await waitFor(async()=>await evaluate("JSON.parse(localStorage.getItem('tnc-monthly-reports-v1')||'[]').find(r=>r.branchId==='regenbogen-thale-prototyp')?.status"),5000);
  check(readerReport==="submitted","Reader's report was not saved locally as submitted");
  const readerMessage=await evaluate("document.querySelector('#message').textContent");
  check(readerMessage.includes('noch nicht eingerichtet'),"Reader falsely claims actual chef delivery");
  await cmd("Page.navigate",{url:"http://127.0.0.1:4173/Thenumberscheck/regenbogen-thale/"});
  await waitFor(async()=>await evaluate("document.querySelector('#finishBtn')?.textContent?.includes('Lokal abgeschlossen')"),5000);
  console.log("PASS: Separate 3-tile branch reader accepts values, saves full report and survives reload");


  if (exceptions.length) console.warn("Browser JS exceptions:",exceptions.slice(0,5).join(" | "));
  ok=true;
} finally {
  try { socket?.close(); } catch {}
  try { chromeProc?.kill("SIGKILL"); } catch {}
  try { server.kill("SIGKILL"); } catch {}
  try { await rm(directory,{force:true,recursive:true}); } catch {}
}
process.exit(ok ? 0 : 1);