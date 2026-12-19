import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";

const phase = process.argv[2] === "before" ? "before" : "after";
const dir = "docs/redesign/screenshots/" + phase;
await mkdir(dir, {recursive:true});
const browser = await chromium.launch({channel:"chrome"});
try {
  await Promise.all((process.env.WIDTH ? [Number(process.env.WIDTH)] : [375,768,1440]).map(async width => {
    const page = await browser.newPage({viewport:{width,height:width === 768 ? 1024 : width === 375 ? 812 : 900}});
    page.setDefaultTimeout(12000);
    page.on("pageerror", e => console.error(e.name));
    page.on("console", m => { if (["error","warning"].includes(m.type())) console.log(width,m.type(),m.text().slice(0,100)) });
    page.on("requestfailed", r => console.log(width,new URL(r.url()).hostname,r.failure().errorText));
    const shot = async name => {
      await page.waitForTimeout(850);
      await page.screenshot({path:dir+"/"+width+"-"+name+".jpg",quality:90, fullPage:true});
    };
    await page.goto(process.env.BASE_URL || "http://127.0.0.1:3210/",{waitUntil:"domcontentloaded"});
    await shot("home");
    console.log(width,await page.evaluate(()=>performance.getEntriesByType("resource").filter(r=>r.name.includes("/_next/static/")).reduce((a,r)=>a+r.encodedBodySize,0)));
    // Deterministic test data only. No crawler or model calls in screenshot runs.
    let release, finish;
    const crawl = new Promise(r=>release=r), chat = new Promise(r=>finish=r);
    await page.route("**/api/crawl",async route=>{
      await crawl;
      await route.fulfill({json:{rootUrl:"https://example.org/",siteId:"example",pagesCrawled:3,chunksCreated:12,errors:[],warnings:["Skipped a page with too little text."]}});
    });
    await page.route("**/api/chat",async route=>{
      await chat;
      const sources=[{url:"https://example.org/guide",title:"Field guide",excerpt:"The trail follows the river to the valley floor."}];
      await route.fulfill({contentType:"text/event-stream",body:[{type:"token",content:"The trail follows the river down to the valley floor."},{type:"done",sources}].map(v=>"data: "+JSON.stringify(v)+"\n\n").join("")});
    });
    const input = page.locator('input[type=url]');
    await input.fill("https://example.org/");
    await input.press("Enter");
    await shot("crawl");
    release();
    const question = page.getByLabel("Your question",{exact:true});
    await question.waitFor();
    await shot("ready");
    await question.fill("Where does the trail lead?");
    await question.press("Enter");
    await shot("waiting");
    finish();
    await page.getByText("Field guide",{exact:true}).waitFor();
    await page.getByText(/excerpt/i).first().click();
    await shot("sources");
    await page.reload({waitUntil:"networkidle"});
    await page.route("**/api/crawl",route=>route.fulfill({status:400,json:{error:"Crawl completed, but no useful text chunks were found."}}));
    await input.fill("https://example.org/");
    await input.press("Enter");
    await page.getByText(/no useful text/).first().waitFor();
    await shot("error");
    await page.goto(new URL("/missing",page.url()).href,{waitUntil:"domcontentloaded"});
    await shot("404");
  }));
} finally { await browser.close(); }

