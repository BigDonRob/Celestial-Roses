# Orbital Rose Generator

Draws the geometric "roses" traced by connecting two orbiting bodies with a straight line at many moments in time. Planets, Pluto, and the four Galilean moons of Jupiter are included. Everything runs in the browser; there is no build step and no server.

## Run it

- **Locally:** double-click `index.html`, or run `python3 -m http.server` in this folder and open http://localhost:8000.
- **GitHub Pages:** push this folder to a repository, then Settings > Pages > deploy from the main branch (root). The site is plain static files.

## What you can do

- **Pick any two bodies** in a system (Solar system, or Jovian moons). Click bodies on the map, use the selectors, swap, or press *Random pair*.
- **Cycles.** Each pair gets preset durations after which both bodies are back near where they started. Each preset shows its **deviation**: the angle, in degrees, between a body's start and end position, for whichever body ends up further off. For Venus and Saturn the presets are about 29.5, 236, and 501 years. Switch to **Custom** to type any duration in days or years; the app tells you how far from closed that duration is.
- **Live line density.** One slider, four linked ways to read it: total lines, days per line, lines per synodic cycle, and degrees of motion per line. Edit any of them and the others follow. The slider drives whichever one you touched last.
- **Appearance.** Colour by time (several palettes, or blend from body A's colour to body B's), single colour, glow, thickness, auto or manual opacity, orbit tracks, markers, framing.
- **Zoom and pan** the rose with the mouse wheel and drag. Double-click resets.
- **Export PNG** at several sizes, with optional transparent background and title.
- **Copy link** produces a URL that reproduces the exact design.

## How cycles are found

1. The ratio of the two orbital periods gives candidate pairs of revolutions (for example 48 Venus orbits to 1 Saturn orbit).
2. Each candidate duration is balanced so the two bodies' angular errors are equal.
3. Each candidate is refined using **real positions** at your start date: the end date is searched nearby for the best match between start and end positions.
4. Candidates within the tolerance (default 6 degrees, adjustable) become presets. If none qualifies, the best one is shown and labelled approximate.

The number of lobes in a rose is about the difference between the two revolution counts (13 and 8 give the five lobes of Earth and Venus).

## Models

- **Real orbits:** Astronomy Engine (vendored in `vendor/`). Accurate to about one arcminute, far below a pixel at normal export sizes.
- **Ideal circles:** circular, flat, constant-speed orbits using the real periods. The textbook version of each rose.

## Known limits

- **Date range.** Positions outside about 1700-2200 are treated as extrapolated and flagged. That window is an assumption in `js/catalog.js`; confirm it against the library's documentation, especially for Pluto. Several long cycles (for example Venus and Saturn at 236 years) end past 2200 from a 2026 start.
- Asteroids, dwarf planets beyond Pluto, and other moon systems are not in yet. They need a Keplerian position engine and bundled orbital elements.
- Not yet built: pair gallery, animation, SVG export.

## Files

| Path | Purpose |
|---|---|
| `index.html`, `css/style.css` | Page and styling |
| `js/catalog.js` | Systems, bodies, periods, colours, date windows |
| `js/positions.js` | Real and ideal positions, cached tracks, interpolation |
| `js/closure.js` | Cycle candidates, real-position refinement, deviation |
| `js/render.js` | Canvas drawing, palettes, auto exposure |
| `js/app.js` | Interface, state, update pipeline, export, shareable links |
| `vendor/astronomy.browser.min.js` | Astronomy Engine 2.1.19 (MIT licence, Don Cross) |
| `tests/closure-check.js` | `node tests/closure-check.js` prints cycle presets for sample pairs |

## Adding a body

Add an entry to `js/catalog.js` with its system, period, semi-major axis, colour, and engine. Bodies the Astronomy Engine already supports need nothing else.
