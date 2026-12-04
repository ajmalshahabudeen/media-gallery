# mobile/src/store/

Mobile client Zustand state management.

## Files

- `useMobileStore.ts` — Auth/server state, folders/files/favorites, layout/filter settings, virtual Save Folders (`saveFolders`, `savedMedia`, etc.), strict Adult Control policy state (`adultPolicy`, `adultContentEnabled`, `enabledAdultProviders`, `activeReelSource`, `redgifsSession`), and policy-filtered favorites/saved hydration (`?includeAdult=1` + `filterVisibleMediaByAdultPolicy`).
