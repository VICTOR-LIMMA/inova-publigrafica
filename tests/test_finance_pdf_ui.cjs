/* Inicia automaticamente servidor e banco temporários. Requer Playwright, pypdf e ReportLab. */
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {spawnSync}=require('node:child_process');
const {spawn}=require('node:child_process');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const server=spawn(process.env.PYTHON_BIN||'python',['-u','-c',`
import sys
from pathlib import Path
from types import SimpleNamespace
from wsgiref.simple_server import make_server
sys.path.insert(0,'tests')
from test_finance_pdf import FinancePDFTest
from backend.wsgi import WsgiApplication
case=FinancePDFTest();case.setUp()
app=WsgiApplication(SimpleNamespace(routes=case.routes,settings=SimpleNamespace(static_dir=Path.cwd(),max_request_bytes=6291456)))
server=make_server('127.0.0.1',0,app)
print(server.server_port,flush=True)
try: server.serve_forever()
finally: case.tearDown()
`],{cwd:root,stdio:['ignore','pipe','pipe']});
let base;
const ready=new Promise((resolve,reject)=>{
 server.stdout.once('data',d=>{base='http://127.0.0.1:'+d.toString().trim();resolve()});
 server.once('error',reject);server.once('exit',code=>reject(Error('Servidor de teste terminou: '+code)));
});
process.on('exit',()=>server.kill());
(async()=>{
 await ready;
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/tmp/inova-browser/chrome-headless-shell-linux64/chrome-headless-shell',args:['--no-sandbox']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});
 await context.route('**/*',route=>new URL(route.request().url()).hostname===new URL(base).hostname?route.continue():route.abort());
 const login=await context.request.post(base+'/api/auth/login',{data:{login:'admin',senha:'senha-local'}});assert.equal(login.status(),200);
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/financeiro');await page.locator('#financePDF').waitFor();
 await page.locator('#financeFilters [name="inicio"]').fill('2026-10-01');
 await page.locator('#financeFilters [name="fim"]').fill('2026-10-31');
 await page.locator('#financeFilters [name="tipo"]').selectOption('saidas');
 await page.locator('#financeFilters button[type="submit"]').click();
 await page.locator('.finance-expense-table').waitFor();
 const download=async()=>{
  const waiting=page.waitForEvent('download');await page.locator('#financePDF').click();const d=await waiting;
  assert.match(d.suggestedFilename(),/relatorio-financeiro-2026-10-01-a-2026-10-31\.pdf/);
  const downloadedPath=await d.path();
  const pages=spawnSync(process.env.PYTHON_BIN||'python',['-c','from pypdf import PdfReader; import sys; print(len(PdfReader(sys.argv[1]).pages))',downloadedPath],{encoding:'utf8'});assert.equal(pages.stdout.trim(),'3');
  const buffer=fs.readFileSync(downloadedPath);assert.equal(buffer.subarray(0,5).toString(),'%PDF-');assert(buffer.length>2000);
  await page.waitForFunction(()=>!document.getElementById('financePDF').disabled);
 };
 await download();
 await page.locator('#themeToggle').click();assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 assert.equal(await page.locator('.finance-report-action').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(27, 34, 48)');
 await page.waitForFunction(()=>getComputedStyle(document.getElementById('financePDF')).backgroundColor==='rgb(36, 46, 62)');
 await page.screenshot({path:'/tmp/inova-finance-report-ui-desktop.png'});
 await page.setViewportSize({width:390,height:844});await page.locator('#financePDF').scrollIntoViewIfNeeded();
 const b=await page.locator('#financePDF').boundingBox();assert(b.x>=0&&b.x+b.width<=390);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await download();await page.screenshot({path:'/tmp/inova-finance-report-ui-mobile.png'});
 await page.locator('#financeFilters [name="inicio"]').fill('2026-11-01');await page.locator('#financePDF').click();
 await page.waitForFunction(()=>document.getElementById('financeExportError').textContent.includes('posterior'));
 assert(await page.locator('#financePDF').isEnabled());
 await page.locator('#financeFilters [name="inicio"]').fill('2026-10-01');
 await page.route('**/api/financeiro/relatorio.pdf?*',r=>r.fulfill({status:500,json:{error:{message:'Erro de teste'}}}));
 await page.locator('#financePDF').click();await page.waitForFunction(()=>document.getElementById('financeExportError').textContent==='Erro de teste');assert(await page.locator('#financePDF').isEnabled());
 await page.unroute('**/api/financeiro/relatorio.pdf?*');
 const csvWaiting=page.waitForEvent('download');await page.locator('#financeExport').click();assert.match((await csvWaiting).suggestedFilename(),/\.csv$/);
 await page.setViewportSize({width:1440,height:1000});await page.locator('.sidebar-nav [data-tab="dashboard"]').click();await page.locator('#dashContent').waitFor();
 assert.equal(await page.locator('#financePDF').count(),0);
 await page.locator('#financeMenu').click();await page.locator('#financePDF').waitFor();
 assert.deepEqual(errors,[]);
 const vendor=await browser.newContext();await vendor.route('**/*',route=>new URL(route.request().url()).hostname===new URL(base).hostname?route.continue():route.abort());
 await vendor.request.post(base+'/api/auth/login',{data:{login:'vendor',senha:'senha-local'}});
 assert.equal((await vendor.request.get(base+'/api/financeiro/relatorio.pdf')).status(),403);
 const vpage=await vendor.newPage();await vpage.goto(base+'/financeiro');await vpage.locator('#dashContent').waitFor();assert.equal(await vpage.locator('#financePDF').count(),0);
 await browser.close();server.kill();console.log('OK: download PDF real, filtros, CSV preservado, temas, celular, navegação, erros e permissões.');
})().catch(e=>{console.error(e);process.exit(1)});
