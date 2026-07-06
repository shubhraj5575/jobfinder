import { chromium, type Browser, type Page } from "playwright";

export type FieldType = "text" | "textarea" | "select" | "checkbox" | "radio" | "file";

export interface FormField {
  selector: string;
  label: string;
  type: FieldType;
  required: boolean;
  options?: string[];
}

export interface FormModel {
  url: string;
  fields: FormField[];
}

export interface FillPlan {
  values: Array<{ selector: string; value: string | boolean }>;
  uploads: Array<{ selector: string; filePath: string }>;
}

export interface FormDriver {
  open(url: string): Promise<void>;
  readForm(): Promise<FormModel>;
  fill(plan: FillPlan): Promise<void>;
  screenshot(path: string): Promise<void>;
  uploadFile(selector: string, path: string): Promise<void>;
  submit(): Promise<void>;
  detectCaptcha(): Promise<boolean>;
  close(): Promise<void>;
}

function labelFrom(selector: string, label: string | null, name: string | null): string {
  return (label || name || selector).replace(/\s+/g, " ").trim();
}

export class PlaywrightFormDriver implements FormDriver {
  private browser: Browser | null = null;
  private page: Page | null = null;
  private currentUrl = "";

  constructor(private readonly opts: { headless?: boolean } = {}) {}

  async open(url: string): Promise<void> {
    this.currentUrl = url;
    this.browser = await chromium.launch({
      headless: this.opts.headless ?? process.env.APPLY_HEADLESS !== "0",
    });
    this.page = await this.browser.newPage();
    await this.page.goto(url, { waitUntil: "domcontentloaded" });
  }

  async readForm(): Promise<FormModel> {
    if (!this.page) throw new Error("FormDriver is not open");
    const fields = await this.page.$$eval("input, textarea, select", (els: any[]) =>
      els.map((input: any, i) => {
        const doc = (globalThis as any).document;
        const css = (globalThis as any).CSS;
        const id = input.id;
        const label =
          (id && doc.querySelector(`label[for="${css.escape(id)}"]`)?.textContent) ||
          input.closest("label")?.textContent ||
          input.getAttribute("aria-label") ||
          "";
        const tag = input.tagName.toLowerCase();
        const rawType = tag === "textarea" || tag === "select" ? tag : input.type || "text";
        const type = rawType === "email" || rawType === "tel" || rawType === "url" ? "text" : rawType;
        const selector = id ? `#${css.escape(id)}` : `${tag}:nth-of-type(${i + 1})`;
        const options =
          tag === "select"
            ? Array.from(input.options).map((o: any) => o.textContent || o.value)
            : undefined;
        return {
          selector,
          label: (label || input.getAttribute("name") || selector).replace(/\s+/g, " ").trim(),
          type,
          required: input.hasAttribute("required"),
          options,
        };
      })
    );
    return { url: this.currentUrl, fields: fields as FormField[] };
  }

  async fill(plan: FillPlan): Promise<void> {
    if (!this.page) throw new Error("FormDriver is not open");
    for (const item of plan.values) {
      if (typeof item.value === "boolean") {
        await this.page.locator(item.selector).setChecked(item.value);
      } else {
        await this.page.locator(item.selector).fill(item.value);
      }
    }
    for (const item of plan.uploads) await this.uploadFile(item.selector, item.filePath);
  }

  async screenshot(path: string): Promise<void> {
    if (!this.page) throw new Error("FormDriver is not open");
    await this.page.screenshot({ path, fullPage: true });
  }

  async uploadFile(selector: string, path: string): Promise<void> {
    if (!this.page) throw new Error("FormDriver is not open");
    await this.page.setInputFiles(selector, path);
  }

  async submit(): Promise<void> {
    if (!this.page) throw new Error("FormDriver is not open");
    await this.page.locator('button[type="submit"], input[type="submit"]').first().click();
  }

  async detectCaptcha(): Promise<boolean> {
    if (!this.page) throw new Error("FormDriver is not open");
    return this.page.evaluate(() =>
      Boolean(
        (globalThis as any).document.querySelector(
          'iframe[src*="captcha"], iframe[src*="recaptcha"], .g-recaptcha'
        )
      )
    );
  }

  async close(): Promise<void> {
    await this.browser?.close();
    this.browser = null;
    this.page = null;
  }
}

export { labelFrom };
