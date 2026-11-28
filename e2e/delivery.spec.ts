import { expect, test, type Browser, type Page } from "@playwright/test";
import { cleanup } from "./db";

const stamp = String(Date.now()).slice(-6);
const CUSTOMER = `E2E ${stamp}`;

test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup();
});

const login = async (page: Page, who: string, landing: RegExp) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@deliverydesk.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(landing);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();
let trackUrl = "";
let adminUrl = "";

test("public site: languages and SEO files", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Vraag een levering aan");
  await page.goto("/fr");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Demander une livraison");
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /*/track/");
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/track/");
  expect((await request.get("/en/track/not-a-real-token-123")).status()).toBe(404);
});

test("private pages need a login; drivers cannot open the dispatcher pages", async ({ page }) => {
  await page.goto("/en/admin");
  await expect(page).toHaveURL(/\/en\/login/);
  await login(page, "driver1", /\/en\/driver$/);
  await page.goto("/en/admin");
  await expect(page).toHaveURL(/\/en\/driver/);
});

test("a customer requests a delivery and gets a private tracking page with an estimate", async ({ page }) => {
  await page.goto("/en");
  await page.getByLabel("Your name").fill(CUSTOMER);
  await page.getByLabel("Email").fill("e2e.customer@example.com");
  await page.getByLabel("Pickup address").fill("Rue Neuve 10, Brussels");
  await page.getByLabel("Delivery address").fill("Avenue Louise 200, Brussels");
  await page.getByTestId("request-submit").click();
  await expect(page).toHaveURL(/\/en\/track\//);
  trackUrl = page.url().split("?")[0];
  await expect(page.getByTestId("track-status")).toContainText("Request received");
  await expect(page.getByTestId("track-window")).toBeVisible();
  await expect(page.getByTestId("map-note")).toBeVisible();
});

test("a dispatcher assigns a driver", async ({ page }) => {
  await login(page, "dispatch", /\/en\/admin$/);
  await page.goto("/en/admin/deliveries");
  const row = page.getByTestId("delivery-row").filter({ hasText: CUSTOMER });
  await expect(row).toBeVisible();
  await row.getByRole("link", { name: "Open" }).click();
  await expect(page).toHaveURL(/\/admin\/deliveries\/[a-z0-9]+$/);
  adminUrl = page.url();
  const sam = await page.locator("#driver option", { hasText: "Sam" }).getAttribute("value");
  await page.getByLabel("Assign to").selectOption(sam!);
  await page.getByTestId("assign").click();
  await expect(page.getByTestId("delivery-status")).toContainText("Driver assigned");
  await page.goto(trackUrl);
  await expect(page.getByTestId("track-status")).toContainText("Driver assigned");
});

test("the driver runs the whole job on a phone; delivery needs the simulated arrival", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 } });
  const page = await ctx.newPage();
  await login(page, "driver1", /\/en\/driver$/);
  const job = page.getByTestId("job").filter({ hasText: "Avenue Louise 200" });
  await expect(job).toBeVisible();
  await job.getByTestId("accept").click();
  await job.getByTestId("pickup").click();
  await job.getByTestId("start").click();
  await job.getByLabel("Received by").fill("Neighbour");
  await job.getByTestId("deliver").click();
  await expect(page.getByTestId("flash-error")).toBeVisible(); // not arrived yet
  for (let i = 0; i < 5; i++) await job.getByTestId("simulate").click();
  await expect(job.getByTestId("arrived")).toBeVisible();
  await job.getByLabel("Received by").fill("Neighbour");
  await job.getByTestId("deliver").click();
  await expect(page.getByTestId("job").filter({ hasText: "Avenue Louise 200" })).toHaveCount(0);
  await ctx.close();
});

test("the customer and the dispatcher see the same final state", async ({ page, browser }) => {
  await page.goto(trackUrl);
  await expect(page.getByTestId("track-status")).toContainText("Delivered");
  await expect(page.getByTestId("track-recipient")).toContainText("Neighbour");
  const staff = await newPage(browser);
  await login(staff, "dispatch", /\/en\/admin$/);
  await staff.goto(adminUrl);
  await expect(staff.getByTestId("delivery-status")).toContainText("Delivered");
  await expect(staff.getByTestId("history")).toContainText("Delivered");
});

test("map shows the vehicle of a delivery in transit (seeded)", async ({ page }) => {
  await login(page, "dispatch", /\/en\/admin$/);
  await page.goto("/en/admin/map");
  await expect(page.locator(".leaflet-container")).toBeVisible();
  expect(await page.locator("[data-testid=map-row][data-vehicle='1']").count()).toBeGreaterThanOrEqual(1);
  await expect(page.locator(".dd-V").first()).toBeVisible();
});

test("only the owner can change zones; dispatcher is sent back", async ({ page }) => {
  await login(page, "dispatch", /\/en\/admin$/);
  await page.goto("/en/admin/zones");
  await expect(page).toHaveURL(/forbidden=1/);
  const owner = await (await page.context().browser()!.newContext()).newPage();
  await login(owner, "owner", /\/en\/admin$/);
  await owner.goto("/en/admin/zones");
  await owner.getByLabel("Name", { exact: true }).fill(`E2E Zone ${stamp}`);
  await owner.getByTestId("btn-create-zone").click();
  await expect(owner.getByTestId("zone-row").filter({ hasText: `E2E Zone ${stamp}` })).toBeVisible();
});
