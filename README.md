# ASsciigilius

Infinite, self-generating ASCII animation of the asexual reproductive cycle of
*Aspergillus oryzae*, with heritable colours, a shared biomass economy and
real-time sonification.

There are two implementations of the same world:

- **`web/`** — static browser version (JavaScript + WebAudio). No server or build step.
- **`main.blood`** — native terminal version in Blood (10 fps, ANSI colours, audio through `paplay`).

## What it simulates

- **Asexual cycle**: germinating conidia, branching septate mycelium, foot cell,
  aerial conidiophore (stalk), globose vesicle, phialides, basipetal conidial
  chains and dry dispersal. Spores land and start new colonies forever.
- **Mass balance**: `m_dot = rho * A * v` drives every growth velocity
  (`v = m_dot / (rho * A)`). Hyphae, stalks, vesicles, phialides and chains draw
  their flux from one shared biomass pool and compete for it.
- **Hereditary colour**: each structure inherits its parent's colour with a
  small random mutation; the palette evolves with the lineage.
- **Sound**: the same variables drive a WebAudio synth — shared-pool drone,
  biomass-gate tremolo, colour-derived pentatonic notes, vesicle glissando,
  phialide plucks, hyphal grains and airborne-spore noise.

## Run the web version

```sh
cd web
python3 -m http.server 8787
# open http://127.0.0.1:8787/
```

The speaker icon (top right) toggles sound. Sound is requested on load; if the
browser's autoplay policy blocks it, the first click or key press unlocks it.
Add `?seed=12345` to reproduce a specific world.

## Run the terminal version

Requires the Blood toolchain (Clang 16+):

```sh
blood build -o target/aspergillus_ascii
./target/aspergillus_ascii            # animation + sound (paplay)
./target/aspergillus_ascii --mute     # silent
./target/aspergillus_ascii --fast     # no frame delay (no audio)
```

## Layout

```
main.blood          terminal simulation + ANSI renderer + PCM synth
package.blood
web/index.html      page shell
web/style.css
web/sim.js          simulation port (same RNG, constants and tick order)
web/audio.js        WebAudio port of the synth
web/main.js         render loop, speaker toggle, sizing
```
