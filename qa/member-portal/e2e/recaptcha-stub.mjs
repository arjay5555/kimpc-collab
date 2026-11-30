// Replaces Google's reCAPTCHA widget with a deterministic stub that "solves" itself
// with the backend's test token. Real Google traffic is blocked so tests are offline-safe.
import { RECAPTCHA_TEST_TOKEN } from "../lib/config.mjs";

export async function stubRecaptcha(page) {
  await page.route(/https:\/\/www\.(google|gstatic)\.com\/recaptcha\/.*/, (route) =>
    route.fulfill({ status: 200, contentType: "application/javascript", body: "/* recaptcha blocked by QA stub */" })
  );
  await page.addInitScript((token) => {
    let nextId = 0;
    const widgets = {};
    window.grecaptcha = {
      ready: (cb) => setTimeout(cb, 0),
      render: (el, opts) => {
        const id = nextId++;
        widgets[id] = opts;
        const box = document.createElement("div");
        box.setAttribute("data-testid", "recaptcha-stub");
        box.textContent = "reCAPTCHA (QA stub)";
        (typeof el === "string" ? document.getElementById(el) : el)?.appendChild(box);
        setTimeout(() => opts.callback && opts.callback(token), 50);
        return id;
      },
      reset: (id) => {
        const opts = widgets[id ?? 0];
        if (opts && opts.callback) setTimeout(() => opts.callback(token), 50);
      },
      getResponse: () => token,
      execute: () => Promise.resolve(token),
    };
  }, RECAPTCHA_TEST_TOKEN);
}
