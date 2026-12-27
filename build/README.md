# Build icons

Legacy build icons synced from the Option A Nib-Ouroboros master at `src-tauri/icons/icon.png` so no obsolete blue icon remains in the repository.

Regenerate all desktop, Tauri, Win32 ICO (DIB for ≤128 px, PNG for 256 px), renderer mark, and webview favicon assets with:

```bash
npm run icon:raster
```
