# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Overview

One-page site for TechnoWizard LLC, built with Astro 5, TypeScript and Tailwind CSS 4. No JavaScript frameworks. Pushing to `main` deploys to GitHub Pages.

## Content rules

The site deliberately carries no personal name, bio, work history, email, social links, product claims or structured data (JSON-LD). Scrapers used them for spam. Do not add any back unless asked.

## Commands

```bash
npm run dev      # localhost:4321
npm run build    # output in ./dist
npm run preview
```

## Structure

- `src/components/Stage.astro`: full-screen scene with a wordmark and a row beneath it. Used by both pages.
- `src/pages/index.astro`: home page and the four spell buttons
- `src/pages/404.astro`: same scene with only his eyes showing
- `src/scripts/wizard/`: raw WebGL2, no libraries
  - `mesh.ts` builds the wizard from parametric surfaces, `shaders.ts` holds all GLSL, `scene.ts` handles layout, state and the frame loop, `main.ts` connects it to the page
- `src/layouts/Layout.astro`: document head, font preloads, share tags
- `src/styles/global.css`: fonts and color tokens
- `public/logo.svg`, `favicon.svg`, `apple-touch-icon.png`, `card.jpg` (share image, captured from the home page at 1200x630)

The scene draws the `h1` text itself, reading font and position from the DOM; the real `h1` goes transparent. `measure` on `Stage` is the heading's width in em, so update it if the words or font change.

## Behavior to preserve

- `html.lit` means the scene is running, `html.unlit` means WebGL is unavailable: the page falls back to the logo and plain text.
- `prefers-reduced-motion` renders still frames only, with no shockwaves, flashes or particles.
- Resolution drops automatically if frames run long, and the frame rate halves when nothing is happening.

## Design

A heat camera pointed at a wizard, engraved in light. Cold violet, infrared `#FF2961`, orange, gold `#FFD975`, on void `#0A0320`; lettering in bone `#FFECDB`. Frost swaps the whole scale for ice blues. Grenze Gotisch for the wordmark, Grenze for text, both self-hosted.
