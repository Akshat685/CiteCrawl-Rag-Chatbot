import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch();
try {
  const sources = [
    {title:"Contact Us", url:"https://www.youtube.com/t/contact_us", excerpt:"Help and community resources."},
    {title:"YouTube Policies", url:"https://www.youtube.com/howyoutubeworks/our-policies", excerpt:"Community policies."},
    {title:"YouTube for Creators", url:"https://www.youtube.com/creators/", excerpt:"Creator resources."},
    {title:"Copyright tools", url:"https://www.youtube.com/howyoutubeworks/copyright", excerpt:"Copyright management tools."}
  ];
  const descriptions = ["Find help resources, community support, and contact information.", "Read about safety, creator tools, and community policies.", "Learn how to create content, grow an audience, and earn money.", "Explore copyright protection and content management tools."];
  const answer = "The pages cover four different topics.\n\n" + sources.map((s,i)=>
    "* **"+s.title+"** (`"+s.url+"`): "+descriptions[i]+" [Source "+(i+1)+"]"
  ).join("\n");
  for (const width of [375, 1280]) {
    const page = await browser.newPage({viewport:{width,height:width===375 ? 812 : 1000}});
    await page.route("**/api/crawl", r=>r.fulfill({json:{siteId:"example",rootUrl:"https://www.youtube.com",pagesCrawled:4,chunksCreated:12}}));
    await page.route("**/api/chat", r=>r.fulfill({
      contentType:"text/event-stream",
      body:[{type:"token",content:answer},{type:"done",sources}].map(e=>"data: "+JSON.stringify(e)+"\n\n").join("")
    }));
    await page.goto(process.env.BASE_URL || "http://127.0.0.1:3210/",{waitUntil:"networkidle"});
    await page.locator("input[type=url]").fill("https://www.youtube.com");
    await page.getByRole("button",{name:"Crawl site"}).click();
    await page.getByLabel("Your question").fill("What is this page?");
    await page.getByLabel("Your question").press("Enter");
    await page.locator(".answer strong").first().waitFor();
    await page.waitForTimeout(600);
    const links = page.locator(".answer a");
    assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.href)),sources.map(s=>s.url));
    assert.equal(await page.locator(".answer li").count(),4);
    assert.doesNotMatch(await page.locator(".answer").innerText(),/https:|\*\*|\[Source/);
    assert.equal(await page.locator(".thread").evaluate(el=>el.scrollWidth===el.clientWidth && el.scrollTop===0),true);
    await page.screenshot({path:"docs/redesign/screenshots/answer-"+width+".jpg",quality:92});
    console.log(width,"formatted response passed");
    await page.close();
  }
} finally { await browser.close(); }
