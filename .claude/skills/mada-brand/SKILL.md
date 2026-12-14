---
name: mada-brand
description: MADA / MADA Lessons / MPR Studios brand rules for any page, screen, email, graphic or field drawing for mada.mprstudios.com. Use before designing or restyling anything MADA.
---

# MADA brand

The source of truth is the live CSS in `docs/lessons/field-reading/index.html`, `docs/coach/index.html` and `docs/coach/dashboard/index.html`. If this file and that CSS disagree, the CSS wins: say so and suggest updating this skill.

Use this together with a general design skill (such as frontend-design) for layout quality. When the two conflict, this file wins on color, type, field geometry, voice and build rules.

## 1. Brand architecture

- **MPR Studios** is the company (the exhibitor, sender name and footer). **MADA Lessons** is the product students and coaches use. **MADA** (Marching Arts Design App) is the Unity drill app at `/app/`.
- Audience: serious marchers (high school and up), their coaches and directors. Directors and school staff judge trust, privacy and clarity before style.
- The look is "a precise tool made by someone who marched": a calm, legible interface plus one signature visual, the field.

## 2. Color tokens (copy exactly)

Light is the default. Dark follows the system setting, and `data-theme` lets the user override it. Use this exact pattern on every page:

```css
:root{
  --paper:#EEF2F5; --surface:#FFFFFF; --ink:#132139; --muted:#566275; --line:#D2D9E1;
  --turf:#2D6B40; --turf-2:#29633B; --apron:#1D3828; --signal:#F2C230;
  --good:#1D7448; --bad:#B3372B; --good-bg:#E2F2E9; --bad-bg:#F8E5E2; --focus:#2F6FDB;
  --start-ink:#1A73B0; --end-ink:#7A3FC4;
  --display:'Barlow Condensed','Arial Narrow','Helvetica Neue',Arial,sans-serif;
  --body:'Atkinson Hyperlegible','Segoe UI',Roboto,Helvetica,Arial,sans-serif;
}
@media (prefers-color-scheme: dark){
  :root:not([data-theme="light"]){
    --paper:#0E1522; --surface:#162034; --ink:#E7ECF4; --muted:#9DA9BB; --line:#2B3955;
    --good:#62CC96; --bad:#F2897C; --good-bg:#15362A; --bad-bg:#3B201C; --focus:#7FB0FF;
    --start-ink:#6EC8FF; --end-ink:#C77DFF;
  }
}
:root[data-theme="dark"]{ /* same values as the dark block above */ }
```

The field's own colors are fixed in both themes:
- start dot / path start: `#6EC8FF` (light blue)
- end dot / path end: `#C77DFF` (purple)
- checkpoints, current state, highlights: `--signal` `#F2C230`
- correct `#62D99A` on the field; wrong `#FF3B3B` on the field
- dot outline / dark stroke: `#0B1526`

### What the gradient means

The `#6EC8FF → #C77DFF` gradient means **travel from a start dot to an end dot**. Use it where something moves or progresses: the field path, a progress bar, a thin accent stripe, a single CTA. Never use it as a large background wash, a hero blob or a purple-on-white glow. That is the generic "AI-made" look, and it dilutes the meaning. Large surfaces stay `--paper`, `--surface` or `--turf`.

Text in the brand colors uses the deepened tokens on light paper (`--start-ink`, `--end-ink`), never raw `#6EC8FF`/`#C77DFF` on white.

## 3. Type

- Load: `https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400;700&family=Barlow+Condensed:wght@600;700&display=swap` (with preconnect).
- Headings h1–h3 and big numbers: `var(--display)`, weight 700 (h3 and table headers 600), line-height 1.05.
- Body: `var(--body)`, 17px, line-height 1.55. Atkinson Hyperlegible was chosen for legibility; never swap it for a trendier face.
- Lesson scale: h1 `clamp(2.3rem,7vw,3.6rem)`, h2 `1.9rem`, h3 `1.4rem`. Marketing pages may push h1 bigger (up to about `clamp(2.8rem,8vw,5.5rem)`) but keep Barlow Condensed.
- Marketing section titles (the h2 that opens each page section on the hub, `/directors/` and any future marketing page): `font-size:clamp(2.25rem,5vw,3rem)` (36px on phones, 48px from about 960px wide). Use this one size for every section title; small in-component headings (like the hub's "Try a Level 4 question") stay smaller.
- Prose width: 58–66ch.
- Numbers that matter (step sizes, counts, scores) are set in the display face, bold.

## 4. Components

- **Buttons:** radius 8px, 1.5px border, weight 700, padding 10px 16px, at least 44px tap height. Primary = filled `--ink` with `--paper` text. Secondary = transparent with an `--ink` border.
- **The one gradient button:** marketing pages and emails may use one gradient CTA per page. On light: `#1A73B0 → #7A3FC4` with white text. On dark: `#6EC8FF → #C77DFF` with `#0E1522` text. Check contrast. Every other button is ink or outline.
- **Radius scale:** 6px inputs and field figures · 8px buttons and segmented controls · 10px cards and answer options · 12px panels and reports · 999px chips.
- **Cards:** `--surface` background, 1px `--line` border, no heavy shadows. Depth comes from borders and contrast, not blur.
- **Accents:** active tab = 3px `--signal` underline; notes = 3px `--signal` left border; feedback = 4px `--good`/`--bad` left border.
- **Focus:** `outline:3px solid var(--focus); outline-offset:2px` on `:focus-visible`. Never remove it.
- **Layout width:** lesson and app pages max 880px; marketing pages may go to about 1120px. Mobile-first: everything works at 375px.
- **Motion:** short and purposeful (the marcher moving, a path drawing in, a checkpoint pulsing once). Respect `prefers-reduced-motion`. No parallax, scroll-jacking or fade-in-on-every-section.

## 5. The field (signature visual)

Draw it accurately. Coaches will notice any error. Port the lesson's `fieldSVG()` instead of inventing a new one when possible.

Coordinates: **1 SVG unit = one 8-to-5 step.** x runs goal line to goal line; y is depth from the front sideline (up = toward the back). SVG y is negated (`-y`).

- Goal lines at x = 0 and x = 160; yard lines every 8 steps (5 yards); the 50 at x = 80.
- Yard labels at the front: `G`, `S1 5` … `S1 45`, `50`, `S2 45` … `S2 5`, `G` (the side prefix smaller, about 75% opacity), white, display face.
- Front sideline at y = 0. Front hash at **32 steps (college)** or **28 steps (high school)**. Back hash at **53 steps (college)** or **57 steps (high school)**. Back sideline at **85 steps** on both: the field is 53⅓ yards (85⅓ steps) deep, cut at the last whole step.
- Midpoints between the depth lines (never used for a spot in Level 1): high school 14, 42.5, 71; college 16, 42.5, 69.
- Hash ticks every yard (1.6 steps) at both hashes and both sidelines; the hash lines are dashed white at about 22% opacity, labelled "Front hash" and "Back hash". Behind the back sideline: an apron band, no markings, labelled "Back sideline". A yard line never runs through a field label: a turf-coloured pad goes behind any label a line would cross.
- Turf `--turf` with alternating 8-step stripes in `--turf-2`; an apron band (`--apron`, 5 units deep) in front of the sideline holds the yard numbers.
- Grid on: 1-step lines white at 9% opacity and 0.06 width; every 4th step at 20% and 0.08. Yard lines white 0.32 (goal lines 0.6); sideline 0.6.
- **Dots are thin X's**, not circles: arms 0.6 steps, a `#0B1526` stroke (0.46) underneath, the colored stroke (0.22) on top, round caps.
- **Path:** stroke width 0.45, round joins and caps, gradient `#6EC8FF → #C77DFF` laid along the real direction of travel (`gradientUnits="userSpaceOnUse"` from start to end point).
- Checkpoints: X's or marks in `--signal`. The marcher: a `--signal` disc with a `#0B1526` outline.
- Labels on the field: white, display face, with a `paint-order:stroke` outline in `#132139` so they read on turf.
- Moves are believable: real step sizes (for example 8-to-5, 6-to-5, 16 counts over 10 steps), whole or half steps, measured from the front hash.
- Lateral names: "On the S1 30", "3 steps inside the S1 30", "3 steps toward Side 2 off the 50", "On the S1 goal line", "2 steps inside the S1 goal line" (no end-zone spots).
- Every field SVG has `role="img"` and a real `aria-label` describing the move.

## 6. Voice and copy

- Plain, coach-to-student, encouraging, exact. Short sentences. Second person.
- Key words: **checkpoint**, step size, "Where's my dot on count ___?", front hash, 8-to-5.
- Answers to one decimal at most; no per-count rates. Depth: Level 1 names it from the closest of the four depth lines ("4 steps behind the back hash", "2 steps in front of the back sideline", "5 steps behind the front sideline"; never "off"); Levels 2–4 use the front sideline and the front hash only.
- **Never name specific drum corps, bands or groups.**
- Never invent testimonials, quotes, customer names, logos, statistics or prices. Leave a clearly marked TODO instead.
- The privacy promise is a feature; state it plainly: first name + last initial only, no student emails or accounts, results never sold, coaches see only their own class.
- Headings name a thing; buttons are a verb plus an object ("Join the free pilot", "Try the lesson").
- Real contact: `contact@mprstudios.com`. Sender name "MPR Studios".

## 7. Imagery

- The product itself leads: field figures, the lesson UI, the coach dashboard (real screens or faithful HTML recreations with sample, clearly fictional student names).
- No generic stock photos of "a marching band", no recognizable uniforms or corps, no images of minors.
- Link-preview image: 1200×630; when it changes, save under a new filename (`-v4`, `-v5`…) because platforms cache by URL.

## 8. Build rules (mada.mprstudios.com)

- GitHub Pages serves `docs/` on branch `Unity6_Dev`. Never move or delete `docs/CNAME`.
- Each page is **one self-contained HTML file**: inline CSS and vanilla JS. No React, Tailwind, npm packages or build step. The only external resource is Google Fonts.
- Every page includes: the token block above, the dark-mode pattern, favicon links (`/favicon/...`), title, description, Open Graph and Twitter tags.
- Edit existing pages in small, targeted changes; never rewrite a large file in one pass.
- After edits, scan for a `//` comment sitting before code on the same line (it once disabled code silently).
- Never put keys, coach links, the coach word or secrets in a page or commit.
- Test with `npx http-server docs -p 8000 -c-1` at 375px, 768px and desktop, in light and dark.

## 9. Before handing anything back

- Uses the tokens, both themes work, and nothing is hard-coded off-palette.
- The gradient appears only where something travels or progresses, plus at most one CTA.
- Any field drawn passes section 5 (spacing, hashes, labels, X dots, path direction).
- The copy passes section 6: no named groups, nothing invented.
- Phone layout at 375px, 44px tap targets, visible focus ring, reduced motion respected.
- Note anything that drifted from the brand on the page you touched (for example, the hub `docs/index.html` still uses system-ui on #111 and is off-brand).
