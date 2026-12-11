# ChapChap app icon assets

The app icon variants in this directory are ChapChap-owned exports derived from the canonical transparent mark at `assets/chapchap/splash-icon.png`, the same source used by `src/view/icons/Logo.tsx`. Backgrounds may vary for the light, dark, and theme choices, but the mark itself always comes from that source.

The default icon is an opaque 1024×1024 export. The iOS `.icon` sets use transparent mark layers over the ChapChap near-black fill, and the PNG variants feed the dynamic app-icon settings and web build. Do not restore upstream Bluesky artwork here.
