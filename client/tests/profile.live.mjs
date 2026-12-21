import { URL } from "node:url";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { chromium } from "playwright";
import sharp from "sharp";
import { once } from "node:events";
import { createApp } from "../../server/src/app.ts";
import { avatarRouter } from "../../server/src/modules/uploads/avatar.ts";
import { authenticate } from "../../server/src/middleware/auth.ts";
import { readAuthEnv, readEnv } from "../../server/src/config/env.ts";
import { createDatabase } from "../../server/src/db/database.ts";

// Explicit opt-in against local development services. Use real Atlas and mock the external image provider.
test("profile access, preview, validation, persistence, responsive shell and logout", async (t) => {
  const origin = "http://localhost:3000";
  const pool = createDatabase(readEnv());
  const db = await pool.connect();
  const users = db.collection("user");
  const email = "p07-" + randomUUID() + "@example.invalid";
  assert.equal(await users.countDocuments({ email }), 0);
  t.after(async () => {
    try {
      const fixture = await users.findOne({ email });
      if (fixture) {
        const userId = fixture._id;
        await db.collection("session").deleteMany({ userId });
        await db.collection("account").deleteMany({ userId });
        await users.deleteOne({ _id: userId, email });
        assert.equal(await users.countDocuments({ email }), 0);
      }
    } finally {
      await pool.close();
    }
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(20000);
  const api = page.context().request;
  const url = origin + "/dashboard/profile";
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = (name) => page.locator('[name="' + name + '"]');
  async function responsive() {
    for (const width of [320, 360, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      assert(
        await page.evaluate(
          () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
        ),
        String(width),
      );
    }
  }
  async function profileDetailsStayOnOneLine() {
    for (const width of [320, 375, 768, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const values = await page.locator("main dl dd").evaluateAll((elements) =>
        elements.map((element) => ({
          text: element.textContent?.trim(),
          whiteSpace: globalThis.getComputedStyle(element).whiteSpace,
          width: element.clientWidth,
          scrollWidth: element.scrollWidth,
        })),
      );
      assert.equal(values.length, 4, `profile detail cards at ${width}px`);
      for (const value of values) {
        assert.equal(value.whiteSpace, "nowrap", `${value.text} should stay on one line`);
        assert(
          value.scrollWidth <= value.width,
          `${value.text} overflows its card at ${width}px`,
        );
      }
    }
  }
  await page.goto(url);
  assert.equal(new URL(page.url()).searchParams.get("next"), "/dashboard/profile");
  const signup = await api.post(origin + "/api/auth/sign-up/email", {
    headers: { origin },
    data: {
      name: "Test Member",
      email,
      password: randomUUID(),
      districtId: "1",
      upazilaId: "1",
      bloodGroup: "A+",
    },
  });
  assert.equal(signup.status(), 201);
  const fixture = await users.findOne({ email });
  assert(fixture);
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.locator("header details > summary").click();
  await page.locator('header details[open] a[href="/dashboard"]').waitFor();
  await button("Log out").waitFor();
  assert.equal(
    await page.locator("header a[href='/register'], header a[href='/login']").count(),
    0,
  );
  await page.goto(origin + "/dashboard", { waitUntil: "networkidle" });
  await responsive();
  await page.setViewportSize({ width: 320, height: 820 });
  await button("Open navigation").click();
  await page.getByRole("link", { name: "Profile", exact: true }).click();
  await page.waitForURL(url);
  await page.setViewportSize({ width: 1440, height: 850 });
  const settings = readAuthEnv();
  const token = (await (await api.get(origin + "/api/auth/token")).json()).token;
  const patch = (data, authorized = true) =>
    api.patch(origin + "/api/users/me", {
      headers: { origin, ...(authorized ? { authorization: "Bearer " + token } : {}) },
      data,
    });
  assert.equal((await patch({ name: "Other" }, false)).status(), 401);
  for (const data of [
    { role: "admin" },
    { status: "blocked" },
    { email: "other@example.invalid" },
    { id: randomUUID() },
    { districtId: "2", upazilaId: "1" },
    { image: "https://i.ibb.co/other/file.webp" },
    { phoneNumber: "01712345" },
  ]) {
    assert.equal((await patch(data)).status(), 400);
  }
  for (const role of ["volunteer", "admin", "donor"]) {
    await users.updateOne({ _id: fixture._id, email }, { $set: { role } });
    await page.goto(origin + "/dashboard", { waitUntil: "domcontentloaded" });
    const visual = role === "donor" ? "impact" : role;
    const artwork = page.locator(`svg[data-visual="${visual}"]`);
    await artwork.waitFor();
    if (role === "donor") {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const normalMotion = await page.evaluate(() => {
        const card = globalThis.document.querySelector(
          'section[aria-labelledby="donor-illustration-title"]',
        );
        return {
          glow: globalThis.getComputedStyle(card, "::before").animationName,
          illustration: [...globalThis.document.querySelectorAll('svg[data-visual="impact"] *')]
            .map((element) => globalThis.getComputedStyle(element).animationName)
            .filter((name) => name !== "none"),
        };
      });
      assert.notEqual(normalMotion.glow, "none");
      assert(normalMotion.illustration.length > 0);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const reducedMotion = await page.evaluate(() => {
        const card = globalThis.document.querySelector(
          'section[aria-labelledby="donor-illustration-title"]',
        );
        return {
          glow: globalThis.getComputedStyle(card, "::before").animationName,
          transition: globalThis.getComputedStyle(card).transitionDuration,
          illustration: [...globalThis.document.querySelectorAll('svg[data-visual="impact"] *')]
            .map((element) => globalThis.getComputedStyle(element).animationName)
            .filter((name) => name !== "none"),
        };
      });
      assert.equal(reducedMotion.glow, "none");
      assert.equal(reducedMotion.transition, "0s");
      assert.deepEqual(reducedMotion.illustration, []);
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const viewport = await page.evaluate(() => ({
        width: globalThis.innerWidth,
        scrollWidth: globalThis.document.documentElement.scrollWidth,
      }));
      const box = await artwork.boundingBox();
      assert(viewport.scrollWidth <= viewport.width, `dashboard overflow at ${width}px`);
      assert(box && box.x >= 0 && box.x + box.width <= viewport.width + 1, `artwork clipped at ${width}px`);
    }
    await page.goto(url, { waitUntil: "networkidle" });
    await page.locator("main").getByText(role, { exact: true }).waitFor();
    await page.locator("main").getByText(email).waitFor();
    await page.getByText("Cumilla").waitFor();
    const name = "Test " + role;
    await button("Edit profile").click();
    await field("name").fill(name);
    await button("Save changes").click();
    await page.getByText("Profile saved.").waitFor();
    await page.reload();
    await page.locator("main").getByText(name).waitFor();
  }
  await button("Edit profile").click();
  assert.equal(await field("phoneNumber").inputValue(), "");
  await field("phoneNumber").fill("01712345");
  await button("Save changes").click();
  await page.getByText(/Enter a valid Bangladesh mobile number/).waitFor();
  await field("phoneNumber").fill("+880 1712345678");
  await button("Save changes").click();
  await page.getByText("Profile saved.").waitFor();
  assert.equal((await users.findOne({ _id: fixture._id, email })).phoneNumber, "01712345678");
  await page.reload();
  await page.locator("main").getByText("01712345678", { exact: true }).waitFor();
  await button("Edit profile").click();
  await field("phoneNumber").fill("880 1812345678");
  await button("Save changes").click();
  await page.getByText("Profile saved.").waitFor();
  assert.equal((await users.findOne({ _id: fixture._id, email })).phoneNumber, "01812345678");
  await profileDetailsStayOnOneLine();
  await responsive();
  await button("Edit profile").click();
  await responsive();
  assert.equal(await field("name").inputValue(), "Test donor");
  assert.equal(await field("districtId").inputValue(), "1");
  assert.equal(await field("upazilaId").inputValue(), "1");
  assert(await page.locator('input[value="A+"]').isChecked());
  await field("districtId").selectOption("2");
  assert.equal(await field("upazilaId").inputValue(), "");
  await field("upazilaId").selectOption({ index: 1 });
  const upazilaId = await field("upazilaId").inputValue();
  await page.check('input[value="B-"]');
  await field("name").fill("  ");
  await button("Save changes").click();
  await page.getByText(/Enter a valid full name/).waitFor();
  await field("name").fill("  Updated Member  ");
  const photo = {
    name: "square.png",
    mimeType: "image/png",
    buffer: await sharp({ create: { width: 64, height: 64, channels: 3, background: "#af1642" } })
      .png()
      .toBuffer(),
  };
  const file = page.locator("input[type=file]");
  let uploads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/uploads/avatar")) uploads++;
  });
  await file.setInputFiles(photo);
  await page.getByAltText("Selected photo").waitFor();
  await button("Cancel photo").click();
  assert.equal(await page.getByAltText("Selected photo").count(), 0);
  assert.equal(uploads, 0);
  await page.route("**/api/users/me", (route) => route.fulfill({ status: 503, json: {} }), {
    times: 1,
  });
  await button("Save changes").click();
  await page.getByText(/Could not save/).waitFor();
  assert.equal(await field("name").inputValue(), "  Updated Member  ");
  await file.setInputFiles(photo);
  // Run the actual upload router locally with the provider response stubbed.
  const hosted = "https://i.ibb.co/fixture/photo.webp";
  let offline = false;
  const send = async () => {
    if (offline)
      throw new TypeError("unreachable", {
        cause: Object.assign(new Error(), { code: "UND_ERR_CONNECT_TIMEOUT" }),
      });
    return globalThis.Response.json({ success: true, data: { url: hosted } });
  };
  const guard = authenticate(db, settings);
  const uploadsRouter = avatarRouter(origin, settings.secret, "fixture", send, (req, res, next) => {
    return guard(req, res, () =>
      req.actor?.id === fixture._id.toHexString() ? next() : res.sendStatus(403),
    );
  });
  const server = createApp(origin, async () => {}, undefined, uploadsRouter).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  await page.route(hosted, (route) =>
    route.fulfill({ body: photo.buffer, contentType: "image/png" }),
  );
  await page.route("**/api/uploads/avatar", async (route) => {
    const response = await route.fetch({
      url: "http://127.0.0.1:" + server.address().port + "/api/uploads/avatar",
    });
    await route.fulfill({ response });
  });
  const upload = page.waitForResponse("**/api/uploads/avatar");
  await button("Save changes").click();
  assert.equal((await upload).status(), 201);
  await page.getByText("Profile saved.").waitFor();
  await page.locator("aside").getByText("Updated Member").waitFor();
  const saved = await users.findOne({ _id: fixture._id, email });
  assert.equal(saved.upazilaId, upazilaId);
  assert.equal(saved.bloodGroup, "B-");
  assert.match(saved.image, /^https:\/\/i\.ibb\.co\//);
  assert.equal(
    await page.locator("aside img[alt='Profile photo']").getAttribute("src"),
    saved.image,
  );
  await page.reload();
  await page.getByText("Feni").waitFor();
  await page.locator("main").getByText("Updated Member").waitFor();
  await button("Edit profile").click();
  await file.setInputFiles(photo);
  await button("Cancel photo").click();
  assert.equal(await page.locator("main img").getAttribute("src"), saved.image);
  await button("Save changes").click();
  await page.getByText("Profile saved.").waitFor();
  assert.equal(uploads, 1);
  await page.setViewportSize({ width: 320, height: 720 });
  offline = true;
  await button("Edit profile").click();
  await file.setInputFiles(photo);
  await button("Save changes").click();
  await page.getByText(/photo service connection timed out/).waitFor();
  assert(
    await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
    ),
  );
  assert.equal((await users.findOne({ email })).image, saved.image);
  await button("Cancel").click();
  assert.equal(await page.locator("main img").getAttribute("src"), saved.image);
  await button("Open navigation").click();
  await button("Log out").click();
  await page.locator('input[name="email"]').waitFor();
  assert.equal(new URL(page.url()).pathname, "/login");
  assert.equal((await patch({ name: "Revoked" })).status(), 401);
});
