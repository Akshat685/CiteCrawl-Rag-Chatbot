import assert from "node:assert/strict";
import { chromium, firefox, webkit } from "playwright";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const base = process.env.BASE_URL || "http://127.0.0.1:3210";
const site = {rootUrl:"https://example.org",siteId:"example",pagesCrawled:2,chunksCreated:5,errors:["Unavailable page"],warnings:[]};
const engines = {chromium,firefox,webkit};

async function run(name) {
  const browser = name === "edge"
    ? await chromium.launch({channel:"msedge"})
    : await engines[name].launch();
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:"reduce"});
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror",error=>errors.push(error.name));
    page.on("console",message=>{
      if (["warning","error"].includes(message.type()) && !/Failed to load resource.*(404|400|403)/.test(message.text())) errors.push(message.text().slice(0,120));
    });
    const byName = name => page.getByRole("button",{name,exact:true});
    async function audit(state) {
      if (name !== "chromium") return;
      // Not addScriptTag: the site's security policy blocks injected scripts.
      await page.evaluate(readFileSync(require.resolve("axe-core/axe.min.js"),"utf8"));
      const violations = await page.evaluate(async ()=>(await window.axe.run()).violations.map(v=>[v.id,v.nodes.map(n=>n.target)]));
      assert.deepEqual(violations,[],state + " " + JSON.stringify(violations));
      console.log("axe passed",state);
    }

    await page.goto(base,{waitUntil:"networkidle"});
    assert.match(await page.title(), /CiteCrawl/);
    await audit("home");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator(":focus").innerText(),"How it works");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog").waitFor();
    await audit("guide");
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(":focus").innerText(),"How it works");
    await byName("Use dark mode").click();
    await page.reload({waitUntil:"networkidle"});
    await byName("Use light mode").waitFor();
    await audit("dark");
    await byName("Use light mode").click();
    await page.context().setOffline(true);
    await page.getByText(/You’re offline/).waitFor();
    await page.context().setOffline(false);
    await page.getByText(/You’re offline/).waitFor({state:"hidden"});
    let crawls = 0;
    await page.route("**/api/crawl",async route=>{
      crawls++;
      assert.equal(route.request().postDataJSON().url,site.rootUrl);
      await new Promise(resolve=>setTimeout(resolve,350));
      if (crawls === 2) return route.fulfill({status:403,json:{error:"denied"}});
      return route.fulfill({json:{...site,siteId:"example-"+crawls}});
    });
    const url = page.getByLabel("Website URL to crawl");
    await url.fill("ftp://example.org");
    await url.press("Enter");
    await page.locator("main").getByRole("alert").waitFor();
    assert.equal(crawls,0);
    await url.fill(site.rootUrl);
    await url.press("Enter");
    await url.press("Enter");
    const question = page.getByLabel("Your question");
    await question.waitFor();
    assert.equal(crawls,1);
    await page.getByText(/Crawl warnings/).click();
    await page.getByText("Unavailable page").waitFor();
    await audit("indexed");
    let chats = 0;
    await page.route("**/api/chat",async route=>{
      chats++;
      assert.deepEqual(route.request().postDataJSON(),{question:"Where?",siteId:"example-1"});
      if(chats === 2) return route.fulfill({json:{answer:"No matches", sources:[]}});
      if(chats === 3) return route.fulfill({status:404,json:{error:"Index expired"}});
      const events = [{type:"token",content:"Here <b>only</b>."},{type:"done",sources:[{title:"Guide",url:"https://example.org/guide",excerpt:"This passage"},{url:"javascript:void(0)"}]}];
      await new Promise(resolve=>setTimeout(resolve,300));
      return route.fulfill({contentType:"text/event-stream",body:events.map(v=>"data: "+JSON.stringify(v)+"\n\n").join("")});
    });
    await question.fill("Where?");
    await question.press("Enter");
    await question.press("Enter");
    await page.getByText("Excerpt",{exact:true}).click();
    await page.getByText("This passage").waitFor();
    assert.equal(chats,1);
    assert.equal(await page.locator("article a").count(),1);
    assert.equal(await page.locator("article b").count(),0);
    await audit("answer and sources");
    await page.context().route("https://example.org/guide",r=>r.fulfill({body:"Guide"}));
    const tab = page.waitForEvent("popup");
    await page.getByRole("link",{name:"Guide"}).click();
    const source = await tab;
    await source.waitForLoadState();
    assert.equal(source.url(),"https://example.org/guide");
    await source.close();
    if (name === "chromium") {
      await page.context().grantPermissions(["clipboard-write","clipboard-read"]);
      await byName("Copy answer").click();
      await byName("Copied").waitFor();
    }
    for (const answer of ["No matches","Index expired"]) {
      await question.fill("Where?");
      await question.press("Enter");
      await page.getByText(answer,{exact:true}).first().waitFor();
    }
    assert.equal(await question.inputValue(),"Where?");
    await byName("New crawl").click();
    await audit("replacement dialog");
    await byName("Replace site").click();
    await page.getByText(/Access denied/).waitFor();
    await byName("Cancel new crawl").click();
    assert.equal(await page.locator("article").count(),3);
    await byName("New crawl").click();
    await byName("Replace site").click();
    await page.getByText("What would you like to know?").waitFor();
    await page.goto(base+"/missing");
    await page.getByRole("link",{name:"Return to CiteCrawl"}).click();
    await url.waitFor();
    await page.waitForLoadState("networkidle");
    await page.goBack();
    await page.getByText("Page not found").waitFor();
    await page.waitForLoadState("networkidle");
    await page.goForward();
    await url.waitFor();
    assert.deepEqual(errors,[]);
    if (name === "chromium") {
      const fallback = await browser.newPage();
      await fallback.route("**/valley-*.webp", route=>route.abort());
      await fallback.goto(base,{waitUntil:"networkidle"});
      assert.equal(await fallback.locator(".landscape img").evaluate(img=>img.naturalWidth),0);
      assert.equal(await fallback.getByRole("button",{name:"Crawl site"}).isEnabled(),true);
      await fallback.close();
    }
    console.log(name,"journey passed");
  } finally { await browser.close(); }
}

for(const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(engines)) {
  try { await run(name); }
  catch (error) { console.error(name,error); process.exitCode = 1; }
}
