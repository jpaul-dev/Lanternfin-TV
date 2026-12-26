import { test, expect } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.addInitScript(() => localStorage.setItem("xt_force_tv", "1"))
})

test("a fresh TV opens setup and can go back from manual playlist setup", async ({ page }) => {
  await page.goto("/tv")
  const signin = page.getByRole("button", { name: "Sign in with Home" })
  await expect(signin).toBeFocused()
  await expect(page.locator("#tv-nav")).toBeHidden()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("link", { name: "Add a playlist instead" })).toBeFocused()
  await page.keyboard.press("Enter")
  const cancel = page.locator('[data-role="cancel"]')
  await expect(cancel).toBeEnabled()
  await expect(page.locator("#tv-nav")).toBeHidden()
  await cancel.click()
  await expect(signin).toBeFocused()
  await page.goto("/tv/live")
  await expect(page.getByRole("heading", { name: "Sign in on your TV" })).toBeVisible()
})

test("Up can focus a control above the visible part of a scrolling TV menu", async ({ page }) => {
  await page.goto("/tv/login")
  await expect(page.locator('[data-role="phone-setup"]')).toBeFocused()
  // A full-height setting between rows puts the previous control wholly above the screen.
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("[data-tv-view-root]")!
    root.innerHTML = '<div style="height:100%;overflow-y:auto"><button id="upper">First</button><div style="height:110vh"></div><button id="lower">Last</button></div>'
    document.getElementById("lower")!.focus()
  })
  expect(await page.locator("#upper").evaluate(el => el.getBoundingClientRect().bottom)).toBeLessThan(0)
  await page.keyboard.press("ArrowUp")
  await expect(page.locator("#upper")).toBeFocused()
  await expect(page.locator("#upper")).toBeInViewport()
})

test("TV discovers Home and turns phone approval into a saved TV session", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { AndroidHomeDiscovery: {
      start() {}, drain: () => '[{"host":"192.168.1.9","port":47820}]', stop() {},
    } })
  })
  const id = "i".repeat(43), key = "k".repeat(43)
  const local = "http://192.168.1.9:47820"
  let finished = false
  await page.route(local + "/_home/**", async route => {
    const path = new URL(route.request().url()).pathname
    const reply = path.endsWith("/start") ? { id, key, local: local + "/_home/tv/" + id, url: local + "/_home/tv/" + id, expires: Date.now() + 300000 }
      : path.endsWith("/poll") ? { state: "approved", token: "test-device", homeId: "test-home" }
      : { rows: [], homeId: "test-home", version: 0 }
    if (path.endsWith("/finish")) finished = true
    await route.fulfill({ json: reply })
  })
  await page.goto("/tv")
  await page.getByRole("button", { name: "Sign in with Home" }).click()
  await expect(page.locator("[data-qr] svg")).toBeVisible()
  await expect(page.locator("#tv-nav")).toBeVisible()
  expect(finished).toBe(true)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("lf_home_connection_v1")!).url)).toBe(local)
})
