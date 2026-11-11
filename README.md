# Legends Explorer

Explore a Dwarf Fortress legends export: biome world map, family trees,
civilizations, regions, sites, monsters, artifacts and the full event record —
in a clean, modern browser UI.

## Quick start

```sh
node --experimental-sqlite server.js 8788        # start server
open http://localhost:8788
```

The first launch shows a **world launcher**: pick an imported world or upload
a new one (drag-and-drop or file picker, with import progress). Each upload is
imported into its own SQLite database under `worlds/<id>.db`; the choice is
remembered, and "⇄ Worlds" in the top bar returns to the launcher at any time.
