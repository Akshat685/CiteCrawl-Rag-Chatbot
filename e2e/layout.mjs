import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch({channel: "chrome"});
const page = await browser.newPage({ hasTouch: true, reducedMotion: "reduce" });
const sizes = [[320,568],[360,800],[375,812],[390,844],[430,932],[768,1024],[820,1180],
  [1024,768],[1280,720],[1366,768],[1440,900],[1536,864],[1920,1080],[2560,1440],[844,390],[1180,820]];
const problems = [];
async function inspect(state) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({width, height});
    const errors = await page.evaluate(async () => {
      await document.fonts.ready;
      const issues = [];
      if (document.documentElement.scrollWidth > innerWidth) issues.push("page overflow");
      for (const el of document.querySelectorAll("button, summary, a, input, .thread, dialog[open]")) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || el.closest("nextjs-portal")) continue;
        if (rect.left < -1 || rect.right > innerWidth + 1 || (el.matches(".thread,dialog") && el.scrollWidth > el.clientWidth + 1)) issues.push("overflow " + el.tagName);
        if (rect.height < 44 || rect.width < 44) issues.push("target " + el.tagName);
      }
      const entry = document.querySelector(".entry");
      const description = document.querySelector(".intro > p");
      if (description && description.getBoundingClientRect().bottom > entry.getBoundingClientRect().top) issues.push("overlap");
      return issues;
    });
    if (errors.length) problems.push({width,state,errors});
  }
}
try {
  await page.goto(process.env.BASE_URL ?? "http://127.0.0.1:3210", {waitUntil:"networkidle"});
  await page.getByText("CiteCrawl",{exact:true}).waitFor();
  await inspect("home");
  await page.getByRole("button",{name:"How it works"}).tap();
  await page.getByRole("dialog").waitFor();
  await inspect("guide");
  await page.keyboard.press("Escape");
  await page.route("**/api/crawl",route=>route.fulfill({json:{siteId:"layout", rootUrl:"https://"+"x".repeat(60)+".example.org",pagesCrawled:1,chunksCreated:2,warnings:["W".repeat(500)]}}));
  await page.route("**/api/chat",route=>route.fulfill({json:{answer:"A".repeat(1000), sources:[{url:"https://example.org/"+"x".repeat(500),excerpt:"E".repeat(500)}]}}));
  await page.locator("input[type=url]").fill("https://example.org");
  await page.getByRole("button",{name:"Crawl site"}).tap();
  await page.getByText(/Crawl warnings/).tap();
  await page.getByLabel("Your question").fill("Q".repeat(500));
  await page.getByRole("button",{name:"Ask",exact:true}).tap();
  await page.getByText("Excerpt",{exact:true}).tap();
  await inspect("chat");
  await page.getByRole("button",{name:"New crawl"}).tap();
  await page.getByRole("dialog").waitFor();
  await inspect("replace");
  assert.deepEqual(problems, []);
  console.log("Passed", sizes.length, "viewport pairs x 4 states");
} finally { await browser.close(); }
