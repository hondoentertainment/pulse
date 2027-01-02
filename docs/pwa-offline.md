# PWA & Offline

How Pulse works as a Progressive Web App — installability, service worker, and offline write queue.

---

## PWA features

| Feature            | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installable        | `public/manifest.json` + `beforeinstallprompt` handler                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| App shell caching  | Service worker (`public/sw.js`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Offline writes     | `src/lib/offline-queue.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Push notifications | Native + PWA both persist on `push_tokens` (web = `platform='web'`, `token` = endpoint). Client: `src/lib/web-push-client.ts` + `use-push-registration`. Fan-out: `api/_lib/web-push-live.ts` (Electric `venue_surge`) and `api/_lib/web-push-im-here.ts` (`im_here`). Service worker honors `kind` / `tag`. Glasses setup: [Meta glasses companion](runbooks/meta-glasses-companion.md). Requires `VITE_VAPID_PUBLIC_KEY` + server `VAPID_*`. Missing keys = honest no-op. Do not add `web_push_subscriptions`. |
| Native wrapper     | Capacitor (iOS/Android) — see [Native Setup](native/setup.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Vite PWA plugin configured in `vite.config.ts` (`vite-plugin-pwa`).

---

## Service worker

Registered from `src/lib/pwa.ts`:

```typescript
await navigator.serviceWorker.register('/sw.js', { scope: '/' });
```

The service worker precaches:

- App shell (HTML, JS, CSS chunks)
- Static assets from `public/`
- PWA manifest and icons
- Catalog chunks up to 3 MiB so the expanded national directory can install offline

**Update strategy:** New deployments activate on next visit (standard cache-bust via hashed filenames).

---

## Install prompt

`listenForInstallPrompt()` captures the `beforeinstallprompt` event for custom install UI.

The map tab also shows `InstallAffordance` (`src/lib/install-affordance.ts`) so guests can add Pulse to the home screen without opening Settings. Eligible browsers get the native prompt; iOS gets Share → Add to Home Screen; other guests get a non-blocking browser-menu path. `OfflineBanner` stays independent.

| Platform       | Behavior                                               |
| -------------- | ------------------------------------------------------ |
| Android Chrome | Native install banner or custom prompt                 |
| Desktop Chrome | Install icon in address bar                            |
| iOS Safari     | Manual "Add to Home Screen" (no `beforeinstallprompt`) |

`getInstallPromptState()` returns `canInstall`, `isInstalled`, `platform`.

---

## Offline queue

`src/lib/offline-queue.ts` queues pulse submissions when offline.

### Queued actions

- Pulse creation (energy, caption, photos, hashtags)
- Retries with exponential backoff
- Max retry count per item

### Storage

Currently `localStorage` (`pulse_offline_queue` key). Production target: IndexedDB for larger media payloads.

### Sync flow

```
User creates pulse offline
        │
        ▼
enqueuePulse() → localStorage
        │
        ▼
useOfflineMode detects reconnect
        │
        ▼
processQueue() → POST /api/pulses/create (or legacy endpoint)
        │
        ▼
onBatchComplete → toast + state refresh
```

Video pulses use a separate queue: `src/lib/video-offline-queue.ts`.

### UI indicators

- `OfflineBanner.tsx` — network status + draft snippet + Keep browsing
- `MapHomeSkeleton` / `PageSkeleton` — hairline placeholders so map/venue shells do not flash a broken empty
- `queuedPulseCount` in app state — badge on create button
- Toast on sync success/failure

---

## Offline detection

`use-offline-mode.ts`:

- Listens to `online` / `offline` events
- Triggers queue processing on reconnect
- Exposes `isOffline` to components

---

## Push notifications

### Web (limited)

Service worker push requires VAPID keys and user permission. Both native and Web Push rows live on `push_tokens`. Leftover `signal_push_subscriptions` is unused.

### Native (Capacitor)

`use-push-registration.ts`:

1. Request permission via `@capacitor/push-notifications`
2. Register token with `POST /api/push/register`
3. Store in `push_tokens` table

Unregister on sign-out: `POST /api/push/unregister`.

---

## Manifest

`public/manifest.json`:

- App name, short name, theme color
- Icons (192, 512, maskable)
- `display: standalone`
- `start_url: /`
- Dark theme background

---

## Permissions

Configured in `vercel.json` Permissions-Policy:

```
geolocation=(self)
camera=()
microphone=()
```

Geolocation is required for check-in verification. Camera/mic used only in native Capacitor context for media capture.

---

## Testing offline behavior

1. Open DevTools → Network → Offline
2. Create a pulse — should queue locally
3. Re-enable network — queue should sync
4. Verify `pulse_offline_queue` in Application → Local Storage

E2E does not currently test offline queue — manual verification required.

---

## Production considerations

| Gap                    | Target                                |
| ---------------------- | ------------------------------------- |
| localStorage queue     | IndexedDB with size limits            |
| Client-only sync       | Background Sync API where supported   |
| No conflict resolution | Server wins on duplicate IDs          |
| SW update UX           | Prompt user to refresh on new version |

---

## Related docs

- [ARCHITECTURE.md](../ARCHITECTURE.md) — PWA architecture section
- [Data Layer](data-layer.md) — persistence split
- [Native Setup](native/setup.md) — Capacitor install path
- [API Reference](api-reference.md) — pulse create endpoint
