# mobile/src/store/

Mobile client Zustand state management.

## Files

- `useMobileStore.ts` — Auth/server state, folders/files/favorites, layout/filter settings, virtual Save Folders (`saveFolders`, `savedMedia`, etc.), strict Adult Control policy state (`adultPolicy` cached via `adult-settings.ts`, `adultContentEnabled`, `enabledAdultProviders`, `activeReelSource`, `redgifsSession` persisted via `redgifs-auth.ts` across restarts/re-logins), and policy-filtered favorites/saved hydration (`?includeAdult=1` + `filterVisibleMediaByAdultPolicy`).
