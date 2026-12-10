/**
 * A demo built around ONE lead's pain point, instead of a generic website.
 *
 * The outreach email opens with the sharpest problem found in the lead's
 * audit; this page is where they land to see it fixed. The brief names the
 * pain, what it costs them, and a short list of mock-up blocks (a phone
 * conversation, their Instagram profile rebuilt, the search results a buyer
 * sees, a before/after, a posting calendar...) chosen to show THAT fix.
 *
 * Same constraints as the website demo (lib/demo-site.ts): one self-contained
 * HTML document shown via srcDoc in a sandboxed iframe that can't navigate,
 * so there are no outbound links; the call to action is to reply.
 */

import {
    DEFAULT_PALETTE,
    FONT_RE,
    HEX_COLOR_RE,
    contrast,
    esc,
    initials,
    list,
    logoBacking,
    obj,
    onColor,
    str,
    type DemoBusiness,
} from "@/lib/demo-site";

type Palette = typeof DEFAULT_PALETTE;

interface Point {
    title: string;
    text: string;
}

export type PainBlock =
    | { type: "beforeAfter"; title: string; caption: string; before: { label: string; points: string[] }; after: { label: string; points: string[] } }
    | { type: "phone"; title: string; caption: string; contactName: string; messages: { from: "customer" | "business"; text: string; time: string }[] }
    | { type: "instagram"; title: string; caption: string; handle: string; bio: string; posts: { headline: string; caption: string }[] }
    | { type: "search"; title: string; caption: string; query: string; results: { title: string; url: string; snippet: string; highlight: boolean }[] }
    | { type: "browser"; title: string; caption: string; url: string; headline: string; subheadline: string; cta: string; features: string[] }
    | { type: "calendar"; title: string; caption: string; items: { day: string; channel: string; post: string }[] }
    | { type: "metrics"; title: string; caption: string; items: { label: string; value: string; note: string }[] }
    | { type: "checklist"; title: string; caption: string; items: Point[] };

export interface PainDemoBrief {
    kind: "pain";
    demoDescription: string;
    /** The pain in one line, e.g. "Buyers searching Tahoe City find three agents before you". */
    painHeadline: string;
    /** One or two sentences of specifics from the audit. */
    painDetail: string;
    /** What it is costing them, in plain words. */
    cost: string;
    colorPalette: Palette;
    headingFont: string;
    bodyFont: string;
    blocks: PainBlock[];
    plan: Point[];
    ctaHeadline: string;
    ctaText: string;
}

export function isPainBrief(raw: unknown): boolean {
    return obj(raw).kind === "pain";
}

const strings = (value: unknown, max: number) =>
    (Array.isArray(value) ? value : [])
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, max);

const point = (i: Record<string, unknown>): Point | null => {
    const title = str(i.title);
    const text = str(i.text);
    return title || text ? { title, text } : null;
};

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");

function block(raw: Record<string, unknown>, biz: DemoBusiness): PainBlock | null {
    const title = str(raw.title);
    const caption = str(raw.caption);
    switch (raw.type) {
        case "beforeAfter": {
            const before = obj(raw.before);
            const after = obj(raw.after);
            const b = strings(before.points, 5);
            const a = strings(after.points, 5);
            return b.length && a.length
                ? { type: "beforeAfter", title, caption, before: { label: str(before.label, "Today"), points: b }, after: { label: str(after.label, "After the fix"), points: a } }
                : null;
        }
        case "phone": {
            const messages = list(raw.messages, 8, (m) => {
                const text = str(m.text);
                return text
                    ? { from: m.from === "customer" ? ("customer" as const) : ("business" as const), text, time: str(m.time) }
                    : null;
            });
            return messages.length ? { type: "phone", title, caption, contactName: str(raw.contactName, biz.companyName), messages } : null;
        }
        case "instagram": {
            const posts = list(raw.posts, 9, (p) => {
                const headline = str(p.headline);
                return headline ? { headline, caption: str(p.caption) } : null;
            });
            return posts.length
                ? { type: "instagram", title, caption, handle: str(raw.handle, slug(biz.companyName)).replace(/^@/, ""), bio: str(raw.bio), posts }
                : null;
        }
        case "search": {
            const results = list(raw.results, 5, (r) => {
                const t = str(r.title);
                return t ? { title: t, url: str(r.url), snippet: str(r.snippet), highlight: r.highlight === true } : null;
            });
            return results.length ? { type: "search", title, caption, query: str(raw.query, `${biz.niche} ${biz.location}`), results } : null;
        }
        case "browser": {
            const headline = str(raw.headline);
            return headline
                ? {
                      type: "browser",
                      title,
                      caption,
                      url: str(raw.url, `${slug(biz.companyName)}.com`),
                      headline,
                      subheadline: str(raw.subheadline),
                      cta: str(raw.cta, "Get in touch"),
                      features: strings(raw.features, 4),
                  }
                : null;
        }
        case "calendar": {
            const items = list(raw.items, 14, (i) => {
                const post = str(i.post);
                return post ? { day: str(i.day), channel: str(i.channel), post } : null;
            });
            return items.length ? { type: "calendar", title, caption, items } : null;
        }
        case "metrics": {
            const items = list(raw.items, 4, (i) => {
                const label = str(i.label);
                const value = str(i.value);
                return label && value ? { label, value, note: str(i.note) } : null;
            });
            return items.length ? { type: "metrics", title, caption, items } : null;
        }
        case "checklist": {
            const items = list(raw.items, 6, point);
            return items.length ? { type: "checklist", title, caption, items } : null;
        }
        default:
            return null;
    }
}

/** Fills in anything missing so a partial brief still renders a complete page. */
export function normalizePainDemoBrief(rawInput: unknown, biz: DemoBusiness): PainDemoBrief {
    const raw = obj(rawInput);
    const palette = obj(raw.colorPalette);
    const color = (key: keyof Palette, fallback: string) => {
        const value = palette[key];
        return typeof value === "string" && HEX_COLOR_RE.test(value) ? value : fallback;
    };
    const font = (value: unknown, fallback: string) =>
        typeof value === "string" && FONT_RE.test(value.trim()) ? value.trim() : fallback;

    const firstProblem = (biz.problems || [])[0] || `${biz.companyName} is hard to find and harder to contact online`;
    const blocks = list(raw.blocks, 4, (b) => block(b, biz));

    // A light page reads best for a "here's what we found" report; text must
    // stay readable on it whatever the model picked.
    let background = color("background", "#FAFAF7");
    let text = color("text", "#141414");
    if (contrast(background, text) < 4.5) {
        background = "#FAFAF7";
        text = "#141414";
    }

    return {
        kind: "pain",
        demoDescription: str(raw.demoDescription, `A demo for ${biz.companyName} showing how we'd fix: ${firstProblem}`),
        painHeadline: str(raw.painHeadline, firstProblem),
        painDetail: str(raw.painDetail),
        cost: str(raw.cost),
        colorPalette: {
            primary: color("primary", "#0F172A"),
            secondary: color("secondary", "#334155"),
            accent: color("accent", "#E0A100"),
            background,
            text,
        },
        headingFont: font(raw.headingFont, "Manrope"),
        bodyFont: font(raw.bodyFont, "Inter"),
        blocks: blocks.length
            ? blocks
            : [
                  {
                      type: "checklist",
                      title: "What we'd fix first",
                      caption: "",
                      items: (biz.problems?.length ? biz.problems : [firstProblem]).slice(0, 3).map((p) => ({ title: p, text: "" })),
                  },
              ],
        plan: list(raw.plan, 4, point),
        ctaHeadline: str(raw.ctaHeadline, "Want this live for your business?"),
        ctaText: str(raw.ctaText, "Reply to our email and we'll walk you through it in 10 minutes."),
    };
}

// --- Rendering ----------------------------------------------------------------

const CHECK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
const CROSS =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function head(title: string, caption: string): string {
    return `${title ? `<h2>${esc(title)}</h2>` : ""}${caption ? `<p class="cap">${esc(caption)}</p>` : ""}`;
}

function photoTag(photo: string | undefined): string {
    return photo
        ? `<img src="${esc(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.classList.remove('has-photo');this.remove()">`
        : "";
}

function renderBlock(b: PainBlock, biz: DemoBusiness, photos: string[]): string {
    switch (b.type) {
        case "beforeAfter":
            return `${head(b.title, b.caption)}
<div class="mock ba">
  <div class="ba-col ba-before"><p class="tag">${esc(b.before.label)}</p><ul>${b.before.points.map((p) => `<li><span class="mk bad">${CROSS}</span><span>${esc(p)}</span></li>`).join("")}</ul></div>
  <div class="ba-col ba-after"><p class="tag">${esc(b.after.label)}</p><ul>${b.after.points.map((p) => `<li><span class="mk good">${CHECK}</span><span>${esc(p)}</span></li>`).join("")}</ul></div>
</div>`;
        case "phone":
            return `<div class="split"><div>${head(b.title, b.caption)}</div>
<div class="phone"><div class="phone-top"><span class="avatar">${esc(initials(b.contactName))}</span><div><strong>${esc(b.contactName)}</strong><small>replies in under a minute</small></div></div>
<div class="chat">${b.messages.map((m, i) => `<div class="bubble ${m.from}" style="--d:${i * 350}ms">${esc(m.text)}${m.time ? `<time>${esc(m.time)}</time>` : ""}</div>`).join("")}</div></div></div>`;
        case "instagram":
            return `${head(b.title, b.caption)}
<div class="mock ig">
  <div class="ig-head"><span class="ig-av">${esc(initials(biz.companyName))}</span><div><strong>@${esc(b.handle)}</strong><small>${esc(biz.companyName)}</small>${b.bio ? `<p>${esc(b.bio)}</p>` : ""}</div></div>
  <div class="ig-grid">${b.posts
                .map((post, i) => {
                    const photo = photos.length ? photos[i % photos.length] : undefined;
                    return `<figure class="ig-post v${i % 3}${photo ? " has-photo" : ""}">${photoTag(photo)}<figcaption><strong>${esc(post.headline)}</strong>${post.caption ? `<span>${esc(post.caption)}</span>` : ""}</figcaption></figure>`;
                })
                .join("")}</div>
</div>`;
        case "search":
            return `${head(b.title, b.caption)}
<div class="mock serp"><div class="serp-bar"><span class="g">G</span><span>${esc(b.query)}</span></div>
${b.results.map((r) => `<div class="serp-r${r.highlight ? " you" : ""}">${r.highlight ? `<span class="you-tag">You</span>` : ""}<span class="url">${esc(r.url)}</span><strong>${esc(r.title)}</strong>${r.snippet ? `<p>${esc(r.snippet)}</p>` : ""}</div>`).join("")}</div>`;
        case "browser":
            return `${head(b.title, b.caption)}
<div class="mock browser"><div class="browser-bar"><i></i><i></i><i></i><span>${esc(b.url)}</span></div>
<div class="b-hero${photos[0] ? " has-photo" : ""}">${photoTag(photos[0])}<div class="b-copy"><h3>${esc(b.headline)}</h3>${b.subheadline ? `<p>${esc(b.subheadline)}</p>` : ""}<span class="btn">${esc(b.cta)}</span></div></div>
${b.features.length ? `<div class="b-feats">${b.features.map((f) => `<div><span class="mk good">${CHECK}</span><span>${esc(f)}</span></div>`).join("")}</div>` : ""}</div>`;
        case "calendar":
            return `${head(b.title, b.caption)}
<div class="mock cal">${b.items.map((i) => `<div class="cal-i"><p class="cal-d">${esc(i.day)}${i.channel ? ` <span>· ${esc(i.channel)}</span>` : ""}</p><p>${esc(i.post)}</p></div>`).join("")}</div>`;
        case "metrics":
            return `${head(b.title, b.caption)}
<div class="mock metrics">${b.items.map((m) => `<div class="metric"><p class="m-v">${esc(m.value)}</p><p class="m-l">${esc(m.label)}</p>${m.note ? `<p class="m-n">${esc(m.note)}</p>` : ""}</div>`).join("")}</div>`;
        case "checklist":
            return `${head(b.title, b.caption)}
<div class="mock checks">${b.items.map((i) => `<div class="check"><span class="mk good">${CHECK}</span><div>${i.title ? `<strong>${esc(i.title)}</strong>` : ""}${i.text ? `<p>${esc(i.text)}</p>` : ""}</div></div>`).join("")}</div>`;
    }
}

export function renderPainDemo(brief: PainDemoBrief, biz: DemoBusiness): string {
    const p = brief.colorPalette;
    const photos = biz.images || [];
    const fonts = [brief.headingFont, brief.bodyFont]
        .map((f) => `family=${encodeURIComponent(f)}:wght@400;500;600;700;800`)
        .join("&");
    const mono = `<span class="mono">${esc(initials(biz.companyName))}</span>`;
    const logo = biz.logoUrl
        ? `<img class="logo" src="${esc(biz.logoUrl)}" alt="${esc(biz.companyName)}" style="${logoBacking(biz.logoTone, p)}" referrerpolicy="no-referrer" onerror="this.nextElementSibling.hidden=false;this.remove()"><span class="mono" hidden>${esc(initials(biz.companyName))}</span>`
        : mono;

    const sections = brief.blocks
        .map((b, i) => `<section class="block reveal${i % 2 ? " alt" : ""}"><div class="wrap">${renderBlock(b, biz, photos)}</div></section>`)
        .join("");

    const plan = brief.plan.length
        ? `<section class="block reveal${brief.blocks.length % 2 ? " alt" : ""}"><div class="wrap"><h2>How we'd fix it</h2><ol class="plan">${brief.plan.map((s, i) => `<li><span class="n">${i + 1}</span><div>${s.title ? `<strong>${esc(s.title)}</strong>` : ""}${s.text ? `<p>${esc(s.text)}</p>` : ""}</div></li>`).join("")}</ol></div></section>`
        : "";

    return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(biz.companyName)}: ${esc(brief.painHeadline)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?${fonts}&display=swap" rel="stylesheet">
<style>
:root{--p:${p.primary};--s:${p.secondary};--a:${p.accent};--bg:${p.background};--t:${p.text};--onp:${onColor(p.primary)};--ona:${onColor(p.accent)};--hf:'${brief.headingFont}',system-ui,sans-serif;--bf:'${brief.bodyFont}',system-ui,sans-serif;--line:color-mix(in srgb,var(--t) 12%,transparent)}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:var(--bf);background:var(--bg);color:var(--t);line-height:1.6;-webkit-font-smoothing:antialiased}
h1,h2,h3,strong{font-family:var(--hf)}
small{display:block;font-size:12px;opacity:.7}
.wrap{max-width:1040px;margin:0 auto;padding:0 22px}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 22px;max-width:1040px;margin:0 auto}
.brand{display:flex;align-items:center;gap:10px;font-weight:700}
.logo{max-height:38px;max-width:140px;border-radius:6px;object-fit:contain}
.mono{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:10px;background:var(--p);color:var(--onp);font-family:var(--hf);font-weight:800;font-size:14px}
.mono[hidden]{display:none}
.prep{font-size:12px;opacity:.6;text-align:right}
.hero{background:var(--p);color:var(--onp);padding:64px 0 56px;position:relative;overflow:hidden}
.hero:after{content:"";position:absolute;right:-120px;top:-120px;width:360px;height:360px;border-radius:50%;background:var(--a);opacity:.18;pointer-events:none}
.eyebrow{text-transform:uppercase;letter-spacing:.14em;font-size:12px;font-weight:700;color:var(--a);margin-bottom:14px}
.hero h1{font-size:clamp(28px,5vw,48px);line-height:1.12;font-weight:800;max-width:820px;position:relative;z-index:1}
.hero .detail{margin-top:18px;font-size:clamp(16px,2vw,19px);opacity:.88;max-width:720px;position:relative;z-index:1}
.cost{position:relative;z-index:1;margin-top:28px;display:flex;flex-wrap:wrap;gap:6px 12px;background:rgba(0,0,0,.22);border-left:4px solid var(--a);padding:14px 18px;border-radius:0 12px 12px 0;max-width:720px}
.cost b{color:var(--a)}
.block{padding:56px 0}.block.alt{background:color-mix(in srgb,var(--p) 6%,var(--bg))}
h2{font-size:clamp(22px,3.2vw,32px);line-height:1.2;font-weight:800}
.cap{margin-top:8px;opacity:.72;max-width:680px}
.mock{margin-top:26px}
.mk{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;flex:none}.mk svg{width:13px;height:13px}
.mk.good{background:color-mix(in srgb,var(--a) 25%,transparent);color:color-mix(in srgb,var(--a) 65%,var(--t))}.mk.bad{background:#fde2e2;color:#b42318}
.ba{display:grid;grid-template-columns:1fr 1fr;gap:18px}
.ba-col{border-radius:18px;padding:22px;border:1px solid var(--line);background:var(--bg)}
.ba-after{background:var(--p);color:var(--onp);border:0}.ba-after .mk.good{background:var(--a);color:var(--ona)}
.tag{font-size:12px;text-transform:uppercase;letter-spacing:.12em;font-weight:700;margin-bottom:14px;opacity:.75}
.ba ul{list-style:none;display:grid;gap:12px}.ba li{display:flex;gap:10px;align-items:flex-start}
.split{display:grid;grid-template-columns:1fr 360px;gap:40px;align-items:center}
.phone{background:#111;border-radius:36px;padding:12px;box-shadow:0 30px 60px -20px rgba(0,0,0,.45)}
.phone-top{display:flex;gap:10px;align-items:center;background:#fff;border-radius:26px 26px 0 0;padding:14px 16px;border-bottom:1px solid #eee;color:#111}
.phone-top small{color:#16a34a;opacity:1}
.avatar{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;background:var(--p);color:var(--onp);font-weight:800;font-size:13px;flex:none}
.chat{background:#f3f4f6;border-radius:0 0 26px 26px;padding:16px 12px;display:grid;gap:8px;min-height:340px;align-content:start}
.bubble{max-width:82%;padding:9px 12px 18px;border-radius:16px;font-size:14px;line-height:1.4;position:relative;opacity:0;transform:translateY(6px);animation:pop .4s ease forwards;animation-delay:var(--d)}
.bubble time{position:absolute;right:10px;bottom:3px;font-size:10px;opacity:.6}
.bubble.customer{background:#fff;color:#111;justify-self:start;border-bottom-left-radius:4px}
.bubble.business{background:var(--p);color:var(--onp);justify-self:end;border-bottom-right-radius:4px}
@keyframes pop{to{opacity:1;transform:none}}
.ig{max-width:620px;border:1px solid var(--line);border-radius:18px;padding:18px;background:var(--bg)}
.ig-head{display:flex;gap:14px;align-items:center;margin-bottom:16px}.ig-head p{font-size:13px;margin-top:4px}
.ig-av{display:inline-flex;align-items:center;justify-content:center;width:64px;height:64px;border-radius:50%;background:var(--p);color:var(--onp);font-weight:800;font-size:20px;box-shadow:0 0 0 3px var(--bg),0 0 0 5px var(--a);flex:none}
.ig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px}
.ig-post{aspect-ratio:1;position:relative;overflow:hidden;display:flex;align-items:flex-end;padding:10px;color:#fff}
.ig-post.v0{background:linear-gradient(140deg,var(--p),var(--s))}.ig-post.v1{background:linear-gradient(140deg,var(--a),var(--p))}.ig-post.v2{background:linear-gradient(140deg,var(--s),var(--a))}
.ig-post img,.b-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ig-post:after{content:"";position:absolute;inset:0;background:linear-gradient(transparent 35%,rgba(0,0,0,.55))}
.ig-post figcaption{position:relative;z-index:1;font-size:12px;line-height:1.25;text-shadow:0 1px 3px rgba(0,0,0,.4)}.ig-post figcaption strong{display:block;font-size:13px}.ig-post figcaption span{display:block;opacity:.9;margin-top:3px}
.serp{max-width:680px;background:#fff;color:#202124;border-radius:16px;padding:18px;border:1px solid #e5e7eb;font-family:Arial,sans-serif}
.serp-bar{display:flex;gap:10px;align-items:center;border:1px solid #dfe1e5;border-radius:24px;padding:10px 16px;margin-bottom:14px;font-size:15px}
.g{font-weight:700;color:#4285f4}
.serp-r{padding:12px 10px;border-radius:10px;position:relative}.serp-r strong{display:block;color:#1a0dab;font-family:Arial,sans-serif;font-weight:400;font-size:18px;padding-right:48px}.serp-r .url{font-size:12px;color:#4d5156}.serp-r p{font-size:13px;color:#4d5156}
.serp-r.you{background:color-mix(in srgb,var(--a) 14%,#fff);outline:2px solid var(--a)}
.you-tag{position:absolute;right:10px;top:10px;background:var(--a);color:var(--ona);font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px}
.browser{border-radius:14px;overflow:hidden;box-shadow:0 30px 60px -25px rgba(0,0,0,.4);border:1px solid var(--line)}
.browser-bar{display:flex;gap:6px;align-items:center;background:#e9eaee;padding:10px 14px}.browser-bar i{width:10px;height:10px;border-radius:50%;background:#c7c9cf;flex:none}.browser-bar span{margin-left:10px;background:#fff;border-radius:8px;padding:3px 12px;font-size:12px;color:#555;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.b-hero{background:var(--p);color:var(--onp);padding:44px 30px;position:relative;overflow:hidden}
.b-hero.has-photo{color:#fff}.b-hero.has-photo:after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.7),rgba(0,0,0,.2))}
.b-copy{position:relative;z-index:1}.b-hero h3{font-size:clamp(22px,3.4vw,34px);line-height:1.15;max-width:560px}.b-hero p{margin-top:10px;opacity:.88;max-width:520px}
.btn{display:inline-block;margin-top:20px;background:var(--a);color:var(--ona);padding:11px 20px;border-radius:10px;font-weight:700;font-size:14px}
.b-feats{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;padding:22px 30px;background:var(--bg)}.b-feats div{display:flex;gap:10px;align-items:center;font-size:14px}
.cal{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px}
.cal-i{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--bg)}.cal-d{font-weight:700;font-size:13px;margin-bottom:6px}.cal-d span{font-weight:500;opacity:.65}.cal-i p:last-child{font-size:14px}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}
.metric{border-radius:16px;padding:20px;background:var(--p);color:var(--onp)}.m-v{font-family:var(--hf);font-size:30px;font-weight:800;line-height:1.1}.m-l{margin-top:6px;font-weight:600}.m-n{margin-top:4px;font-size:13px;opacity:.75}
.checks{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.check{display:flex;gap:12px;border:1px solid var(--line);border-radius:14px;padding:16px;background:var(--bg)}.check p{font-size:14px;opacity:.8;margin-top:2px}
.plan{list-style:none;display:grid;gap:16px;margin-top:24px;max-width:760px}.plan li{display:flex;gap:16px;align-items:flex-start}
.n{flex:none;width:36px;height:36px;border-radius:50%;background:var(--a);color:var(--ona);display:inline-flex;align-items:center;justify-content:center;font-weight:800}
.plan p{opacity:.8}
.cta{background:var(--p);color:var(--onp);text-align:center;padding:64px 22px}.cta h2{max-width:720px;margin:0 auto}.cta p{margin:12px auto 0;max-width:560px;opacity:.88}
.foot{text-align:center;font-size:12px;opacity:.55;padding:18px}
.reveal{opacity:0;transform:translateY(18px);transition:opacity .6s ease,transform .6s ease}.reveal.in{opacity:1;transform:none}
@media (max-width:760px){.ba,.split{grid-template-columns:1fr}.phone{width:100%;max-width:360px;margin:0 auto}.prep{display:none}.hero{padding:44px 0 40px}.block{padding:40px 0}.b-hero{padding:32px 20px}.b-feats{padding:18px 20px}}
@media (prefers-reduced-motion:reduce){.reveal,.bubble{opacity:1;transform:none;transition:none;animation:none}}
</style></head>
<body>
<div class="top"><div class="brand">${logo}<span>${esc(biz.companyName)}</span></div><p class="prep">Prepared for ${esc(biz.companyName)} by RMAST STUDIO</p></div>
<header class="hero"><div class="wrap">
  <p class="eyebrow">What we found</p>
  <h1>${esc(brief.painHeadline)}</h1>
  ${brief.painDetail ? `<p class="detail">${esc(brief.painDetail)}</p>` : ""}
  ${brief.cost ? `<div class="cost"><b>What it costs you:</b><span>${esc(brief.cost)}</span></div>` : ""}
</div></header>
${sections}
${plan}
<section class="cta"><h2>${esc(brief.ctaHeadline)}</h2><p>${esc(brief.ctaText)}</p></section>
<p class="foot">A demo prepared for ${esc(biz.companyName)}. The mock-ups show the fix; nothing here is live yet.</p>
<script>
(function(){var els=document.querySelectorAll('.reveal');if(!('IntersectionObserver' in window)){els.forEach(function(e){e.classList.add('in')});return}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{threshold:.12});els.forEach(function(e){io.observe(e)})})();
</script>
</body></html>`;
}
