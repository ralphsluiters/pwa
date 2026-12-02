# Requirements: Square Eyes PWA

## 1. Overview
Square Eyes is a mobile-first Progressive Web App (PWA) for keeping a personal watch history of films and TV episodes. It is inspired by tracking apps such as Trakt and TV Time. Users can maintain a local library, record who watched a title and when, rate individual episodes, and quickly mark recent or entire-season watch activity.

## 2. Goals
- Make recording a watched film or episode fast and convenient on a phone.
- Keep a dated, searchable history per person and per title.
- Keep a separate, searchable wishlist for films and series the user wants to watch.
- Find and import title metadata from IMDb/OMDb, with a manual local-entry fallback.
- Work offline for the locally stored library and watch history.
- Support reliable, portable backups and external watch-history imports where the source format/API permits.

## 3. Non-Goals (v1)
- No user accounts, server-side storage, cloud sync, or social network.
- No video streaming or playback inside Square Eyes.
- No automatic access to private streaming-service watch history.
- No IMDb website scraping. Metadata lookup must use a supported API or other permitted data source.
- No guarantee that a third-party app is installed or can be launched on every device.

## 4. Users
One or more locally maintained viewer profiles on a device. Profiles are labels for recording who watched something; they are not authenticated accounts and are not synced between devices.

## 5. Terminology
- **Title:** A film or a series, including its metadata and local watch-provider selection.
- **Episode:** One episode belonging to a season of a series.
- **Watch event:** A dated record that a profile watched a film or episode. Multiple events for the same title are allowed.
- **Viewer profile:** A locally stored name and optional profile image representing a person who watched a title.
- **Watch provider:** A user-maintained service or location such as Netflix, Amazon, Disney+, TV, a hard drive, or Other.
- **External match:** A proposed IMDb/OMDb record that may be linked to a manually created title after user confirmation.

## 6. Functional Requirements

### 6.1 Library and title management
- FR-1: The home screen shows the user's films and series, with search and filters for title type and watch status.
- FR-2: The user can add a film or series by searching IMDb/OMDb by title or IMDb ID.
- FR-3: Search results show enough identifying information (title, year, type, and poster when available) to distinguish similarly named titles.
- FR-4: Selecting a search result creates a local title record linked to its IMDb ID when available. The IMDb ID is retained as a stable external identifier.
- FR-5: The user can create a title manually when no suitable search result exists. Manually entered titles work fully without an IMDb ID.
- FR-6: The user can edit local fields, including title, German display-title override, year, season/episode count, poster, IMDb ID, and IMDb link. Local values take precedence over fetched values and are not silently overwritten by metadata refreshes.
- FR-6a: A title with an IMDb ID has an explicit action to load or refresh its OMDb metadata from the detail view. Refreshing preserves fields marked as local overrides and does not replace existing episode data or watch history.
- FR-7: Preserve provider-supplied original-title metadata where available. A manually entered German display title takes precedence over the provider title in library and detail views.
- FR-8: A title detail screen provides a link to its IMDb page when an IMDb ID or valid IMDb URL is known.
- FR-9: Missing metadata, unavailable images, API errors, and network loss are presented clearly; users can still save and edit titles locally.
- FR-9a: A missing, invalid, or unrecognized OMDb API key is distinguished from a valid search with no matching title. Only a key error navigates to settings and explains the problem; a no-match or other API/network error offers manual title creation, prefilled with the searched title or IMDb ID where available.
- FR-10: The user can edit and delete local titles. Deleting a title requires confirmation and explains whether its watch history will also be deleted.

### 6.2 Series, seasons, and episodes
- FR-11: A series stores seasons and episodes, with season number, episode number, title, and optional metadata. Users can add or edit seasons and episodes locally if external data is incomplete.
- FR-11a: When creating a series manually, users can add multiple seasons and specify the known episode count for each season independently; an unknown count can be left blank.
- FR-11b: When importing a series from IMDb/OMDb, retrieve each season's episode list from OMDb where available and create the episode records locally, including episode title and OMDb episode rating when provided. Derive each season's episode count from the returned list; preserve existing local episode data during later refreshes and report incomplete results if requests fail or the provider has no data.
- FR-12: The series detail screen shows each season and its watched/unwatched progress.
- FR-13: The user can mark a whole season watched in one action. The confirmation shows how many episodes will be recorded. By default, this records only episodes that have not yet been watched; a separate explicit action is required to record a rewatch of already watched episodes.
- FR-14: The user can mark individual episodes watched, including a watch date, one or more viewer profiles, and an optional 1–5 star rating.
- FR-15: A film can be marked watched in one action, including a watch date, one or more viewer profiles, and an optional 1–5 star rating.
- FR-16: The user can record multiple watch events for a film or episode. Each event remains separately visible in history; recording a rewatch never replaces an earlier event.
- FR-17: The user can mark an in-progress film or series as **Started** and can explicitly mark it **Abandoned**. These statuses are distinct from watched status and can be changed later.
- FR-18: For series, progress (started, complete, or abandoned) is derived from episode watch events where possible. An explicit abandoned status is retained until the user resumes or changes it.
- FR-19: The user can edit or delete an individual watch event, including its date, viewers, and rating. Changes are reflected in all history and rating summaries.

### 6.3 Watchers and watch providers
- FR-20: The user can create, rename, and delete viewer profiles. Each profile has a name and an optional uploaded image.
- FR-21: Viewer selection is available when marking a film or episode watched. The user can select multiple profiles for a shared viewing.
- FR-22: Profile images are stored locally, resized or compressed as needed, and included in a full backup.
- FR-23: The user can create and edit a list of watch providers/locations, with a display name and optional app/web link. Example entries include Netflix, Amazon, Disney+, TV, hard drive, and Other.
- FR-24: A film or series can be assigned a watch provider, which is shown on its detail screen and in relevant library lists.
- FR-25: Where a provider supplies a supported Universal Link, Android App Link, or other platform-recognized link, the user can tap the provider link to try to open its app. If that is unavailable, the configured web link is used. The app must not claim that launching succeeded unless the browser confirms it.
- FR-26: Provider links are user-editable and are not assumed to be universal; an app-specific URI scheme may be offered only when it is documented and tested for the target platform.

### 6.4 Watch history and quick actions
- FR-27: The history screen lists watch events in descending date/time order, with title, episode/season where applicable, viewers, and rating.
- FR-28: The user can filter history by viewer, title, film/series, and date range.
- FR-29: A title detail screen shows its complete watch history in date order, including all rewatch events and who watched each one.
- FR-30: The home screen includes a **Recently added / quick mark** list of recent titles and recently watched items so the user can mark another episode or rewatch with minimal navigation.
- FR-31: The user can mark an episode or film watched directly from a list without opening the full detail screen; a compact dialog allows date, viewers, and rating to be entered or confirmed.
- FR-32: When the date is not specified, the current local date and time are used. Users can enter or adjust a past watch date.

### 6.5 Watch status lists and ratings
- FR-33: The app provides separate lists for completed series seasons, incomplete seasons, started films, and abandoned films/titles.
- FR-34: A season with one or more recorded episodes is automatically complete when every currently recorded episode has at least one watch event, even if the total episode count is unknown. Adding an unwatched episode removes this completion state until it is watched. An empty season can still be explicitly confirmed as complete.
- FR-35: A series or film can be removed from a status list by correcting its watch events or changing its explicit status.
- FR-36: Episode ratings use a 1–5 star scale and are optional. A user can change or clear a rating later.
- FR-37: Show the episode ratings in season and series views. Season/series summaries use the average of rated episodes only and show the number of ratings so the average is interpretable.
- FR-38: Show the IMDb rating separately from the user's rating summary when available; do not combine or overwrite the two.
- FR-39: Ratings and summaries are recalculated when an event or rating is edited or deleted.

### 6.6 Metadata lookup and manual-title matching
- FR-40: Search is online and uses a supported IMDb/OMDb API or another permitted metadata provider. The provider and its configuration (including any API key requirement) are documented.
- FR-41: Search and metadata lookup failures do not prevent manual entry, library browsing, or watch-history recording.
- FR-42: A dedicated **Match manually added titles** screen lists local titles with no external match and can propose IMDb/OMDb candidates by title and, when available, year and type.
- FR-42a: The matching screen lists every film and series without an IMDb ID. Selecting a title opens its edit form, where the title can be edited, assigned an IMDb ID, or deleted.
- FR-43: The user reviews each proposal and can explicitly accept it, reject it, or skip it. Accepting links the external ID and fills only local fields that the user has not overridden.
- FR-44: Rejecting a proposal keeps the local title unchanged and prevents that same candidate from being repeatedly suggested unless the user requests another search.
- FR-45: Matching never automatically merges titles or changes a local IMDb ID without confirmation.
- FR-45a: When creating or editing a library or wishlist entry, the IMDb field accepts either a bare IMDb ID or an IMDb title-page URL. A valid IMDb title URL is normalized to its `tt` ID before saving; unrelated or invalid URLs are rejected with a clear message.
- FR-45b: The manual-title matching view provides a direct IMDb title search link for each title, after any OMDb suggestions, and still provides the link when OMDb returns no results or cannot be reached. The link opens IMDb's `/de/find/` search in a new browser tab using the local title.
- FR-45c: IMDb/OMDb search results for series identify an existing library series when either its normalized name or IMDb ID matches. The result remains selectable.

### 6.7 Import
- FR-46: The app supports importing a versioned Square Eyes JSON backup to restore the complete local state.
- FR-47: Import from supported TV Time XML and CSV exports is supported when a representative, legally available export format can be parsed. The app previews the detected titles and watch events before applying the import.
- FR-47a: The TV Time CSV importer supports both `tracking-prod-records.csv` and `tracking-prod-records-v2.csv` column layouts. It imports movie watch rows and individual series-episode watch/rewatch rows, creates the necessary local titles, seasons, episodes, and dated watch events, and ignores follow/summary records. Since these exports do not contain the complete episode count for each season, imported seasons remain incomplete unless the user explicitly marks them complete or later supplies complete season metadata.
- FR-48: Import from Trakt is supported through an official/supported export or API authorization flow, subject to API availability, terms, credentials, and rate limits. The app must not request or store a user's Trakt password.
- FR-49: External imports show a preview with counts for new titles, matched titles, watch events, duplicates, and unsupported records. The user confirms before any data is changed.
- FR-50: The user chooses whether imported watch events are added to the existing history or whether a full backup restore replaces the current data. External imports never silently replace the local library.
- FR-51: Duplicate detection uses external IDs where available, then a cautious title/year/type comparison. Ambiguous matches are presented for user review rather than merged automatically.
- FR-52: Invalid or unsupported imports show a clear error and leave existing data unchanged.

### 6.8 Export and backup
- FR-53: The user can export a complete, versioned JSON backup containing titles, seasons, episodes, external IDs, locally overridden metadata, posters/profile images where practical, viewer profiles, providers, statuses, ratings, and all watch events.
- FR-54: Restoring a full backup replaces the local dataset only after a confirmation that summarizes its contents. Invalid or incompatible files are rejected without changing existing data.
- FR-55: Export uses the Web Share API where supported and offers a file download fallback. The result or failure is reported clearly.
- FR-56: Backup format includes a schema version. Unknown optional fields are ignored where safe; unsupported major versions are rejected with an actionable message.
- FR-56a: Whenever the backup structure changes, increment its independent format version and provide a migration from every previously supported version. Do not equate the backup-format version with the app release version or silently discard data.
- FR-56b: Restoring any supported older backup migrates all prior data into the current schema before replacing local data; if a safe migration is unavailable, reject the backup without changing local data.

### 6.9 Settings and app information
- FR-57: The app has an About view reachable from the main menu.
- FR-58: On first launch, show a brief splash/title screen with the app icon, **Square Eyes**, the text **Vibe-Coded by Ralph Sluiters**, and the version number. It is shown for about one second and can be closed by tapping. The About view can reopen it from the menu.
- FR-59: A single version source is displayed in the app and increased with every code change, following the existing project convention (for example `version.js`).

### 6.10 Wishlist
- FR-60: The main screen provides a clearly visible entry to a wishlist of films and series the user plans to watch.
- FR-61: The user can add wishlist entries by searching IMDb/OMDb or by entering a title manually. A wishlist entry does not have to be added to the watched library.
- FR-62: Wishlist entries show title, type, year, and poster when available and can be searched and filtered by film/series.
- FR-63: The user can remove an entry from the wishlist or move it into the library when starting to watch it. Moving an entry preserves its external ID and metadata and must not create duplicate library titles.
- FR-64: Wishlist entries are included in full backups and restored during backup import.
- FR-65: Opening a wishlist entry shows its details, editable free-text notes, and actions to save the notes, move the entry into the library, or remove it.
- FR-70: The first wishlist entry is a persistent free-text quick note. Opening it allows the user to collect multiple movie or series ideas without creating separate title records.

### 6.11 Library overview
- FR-66: The library can be filtered by title type, completion state, and watch year 2023, 2024, 2025, or 2026.
- FR-67: The library can be sorted by name, latest watched episode position, or date of the latest watch event.
- FR-68: Series cards show the first recorded episode without a watch event as the next episode to watch.
- FR-69: Series seasons can be collapsed, and season and episode rows visually distinguish watched from unwatched progress.

## 7. Data Model (local, versioned JSON)
The following is a conceptual shape; implementation may normalize records in IndexedDB. Watch history is event-based so repeat viewings are preserved. Backup `version` is the backup-format version, independent of the app release version.

```json
{
  "type": "square-eyes-backup",
  "version": 4,
  "profiles": [
    { "id": "uuid", "name": "Alex", "image": "optional-local-image-data" }
  ],
  "providers": [
    { "id": "uuid", "name": "Netflix", "appUrl": "optional", "webUrl": "optional" }
  ],
  "titles": [
    {
      "id": "uuid",
      "kind": "series",
      "title": "Example Show",
      "originalTitle": "Optional original title",
      "germanTitle": "Optional local display title",
      "notes": "Optional local notes",
      "year": 2024,
      "imdbId": "tt0000000",
      "imdbUrl": "https://www.imdb.com/title/tt0000000/",
      "poster": "optional-local-or-remote-reference",
      "localOverrides": ["title"],
      "providerId": "uuid",
      "status": "active",
      "seasons": [
        {
          "number": 1,
          "episodes": [
            { "number": 1, "title": "Pilot", "imdbRating": 7.5 }
          ]
        }
      ]
    }
  ],
  "wishlist": [
    {
      "id": "uuid",
      "title": "Example Film",
      "germanTitle": "Optional local display title",
      "notes": "Optional wishlist notes",
      "kind": "movie",
      "year": 2025,
      "imdbId": "tt0000001",
      "poster": "optional-local-or-remote-reference",
      "addedAt": "2026-11-30T12:00:00Z"
    }
  ],
  "wishlistInbox": "Ideas to add to the wishlist later",
  "watchEvents": [
    {
      "id": "uuid",
      "titleId": "uuid",
      "seasonNumber": 1,
      "episodeNumber": 1,
      "watchedAt": "2026-11-30T19:30:00+01:00",
      "profileIds": ["uuid"],
      "rating": 4
    }
  ]
}
```
- Films use `kind: "movie"` and omit season/episode fields from watch events.
- `status` distinguishes active, started, and abandoned state where it cannot be derived from watch events alone.
- External metadata and user-entered values remain distinguishable so refreshes do not overwrite local edits.
- Backup import validates required fields, IDs, event references, dates, and rating range before changing stored data.
- Every backup declares a format version that is independent of the app version. The current backup version is 4; migrations from versions 1, 2, and 3 preserve all prior fields and initialize the German-title, notes, and wishlist quick-note fields.
- Backup restore migrates older supported versions to the current in-memory schema before validation and restore. Unsupported future versions are rejected without changing local data.
- App updates preserve locally stored data through explicit IndexedDB schema migrations; the app version must not be used as a substitute for the backup-format version.

## 8. Non-Functional Requirements
- NFR-1 **Platform:** Works in current mobile Safari (iOS) and Chrome (Android); desktop browsers are supported.
- NFR-2 **PWA:** Provides a web app manifest, service worker, installable home-screen experience, app icons, and standalone display mode.
- NFR-3 **Offline:** Existing titles, posters already cached, history, status changes, and backups remain usable offline. External search and remote image retrieval require a network connection.
- NFR-4 **Storage:** Local records are stored in IndexedDB; larger images are resized/compressed and stored efficiently. Request persistent storage where supported and explain that browser storage can still be cleared.
- NFR-5 **Privacy:** No account or analytics is required. External search sends only the search query to the configured metadata provider. The app explains this and does not transmit local profiles or watch history to that provider.
- NFR-6 **Usability:** Mobile-first layout, portrait friendly, large touch targets, usable with one hand, light/dark mode.
- NFR-7 **Performance:** Library and history interactions feel immediate for at least 10,000 watch events and 5,000 titles on a mid-range phone.
- NFR-8 **Accessibility:** Sufficient contrast, accessible names for controls and star ratings, keyboard navigation, and scalable text.
- NFR-9 **Hosting:** Static files served via HTTPS (for example GitHub Pages); any API key limitations are documented and secrets are never embedded as if they were private.
- NFR-10 **External dependencies:** API outages, quotas, missing posters, provider-link behavior, and import format changes must not corrupt local data or block core tracking.
- NFR-11 **Backup compatibility:** Every format change is versioned and accompanied by backward migrations and tests; backups from earlier supported versions remain restorable after app updates.

## 9. UI Screens
1. **Home / Library:** Search, filters, quick-mark/recent list, prominent wishlist entry, status summaries, main menu.
2. **Film detail:** Poster, title/original title, IMDb link/rating, provider link, status, rating, and dated watch history.
3. **Series detail:** Poster, metadata, IMDb link/rating, provider link, progress, season list, series rating summary, and history.
4. **Season detail:** Episode checklist, per-episode rating and watched status, season progress, bulk mark-season action, and season rating summary.
5. **Mark watched dialog:** Date/time, one or more viewer profiles, optional 1–5 star rating, and confirmation.
6. **Watch history:** Reverse-chronological event list with filters.
7. **Status lists:** Completed seasons, incomplete seasons, started films, and abandoned titles.
8. **Manual title matching:** Local unmatched titles, proposed external matches, and accept/reject/skip actions.
9. **Import / backup:** TV Time/Trakt import preview, JSON restore, and export actions.
10. **Profiles and providers:** Manage viewer profiles and watch-provider entries/links.
11. **Settings / About:** API configuration guidance where applicable, app version, and title-screen replay.
12. **Wishlist:** Searchable/filterable watch-later list with add, remove, and move-to-library actions.

## 10. Acceptance Criteria (examples)
- AC-1: A title can be found through metadata search and added with its external ID; when search is unavailable or no result is suitable, a local title can still be created and tracked.
- AC-2: Editing a local title field prevents a later metadata lookup from silently replacing that field.
- AC-3: Marking an episode watched records the selected date, all selected profiles, and optional rating. The event appears in global history and the title's history.
- AC-4: Marking an entire season watched records all currently unwatched known episodes, reports the count, and does not erase earlier watch events. Rewatch requires a separate explicit action.
- AC-5: Marking the same film or episode watched twice produces two separate history events.
- AC-6: Incomplete seasons, completed seasons, started films, and abandoned titles appear in their corresponding lists; a season with recorded episodes is completed when all currently recorded episodes have a watch event, regardless of whether its total episode count is known.
- AC-7: Episode ratings are shown on episode, season, and series views. The displayed average excludes unrated episodes, shows the rated count, and remains separate from the IMDb rating.
- AC-8: A manually created title can be proposed as an IMDb/OMDb match; accepting links it only after confirmation, while rejecting leaves the local record unchanged.
- AC-9: Importing supported TV Time XML or Trakt data shows a preview and requires confirmation. Invalid imports leave the existing dataset unchanged.
- AC-10: Exporting and restoring a full backup recovers profiles, provider entries, titles, local overrides, statuses, ratings, and watch events.
- AC-11: When a provider link is tapped, the browser attempts the configured app/deep link when supported and otherwise opens the configured web destination; unavailable apps do not cause data loss.
- AC-12: After the first visit, title browsing, watch-event recording, and history access work without a network connection.
- AC-13: The splash screen shows the icon, app name, attribution, and current version briefly on launch and can be reopened from About.
- AC-14: The main screen provides a wishlist entry; a manually entered or IMDb/OMDb-selected film or series appears there without being marked watched, and can be moved to the library or removed.
- AC-15: Version-1, version-2, and version-3 backups import successfully and preserve all prior data. A version-4 backup round-trip restores wishlist quick notes, wishlist notes, and German display-title overrides. Invalid or unsupported backup versions leave current data unchanged.
- AC-16: Searching OMDb by title or IMDb ID returns matching results; when the API responds successfully with no match, the manual form opens with the query prefilled and the app does not navigate to settings.
- AC-17: An absent or invalid OMDb key opens settings and clearly explains that the key was not recognized; network, quota, and no-match responses do not misreport a key error.
- AC-18: Manually creating a series supports separate episode counts per entered season. Refreshing metadata for a saved IMDb ID adds missing metadata and episode information without replacing local overrides, existing episode values, or watch events.
- AC-19: Adding a series from OMDb creates the reported seasons and, for each season successfully returned by OMDb, creates its listed episodes with available titles and ratings. Failed or unavailable season responses are reported without losing the title or any successfully imported season data.
- AC-20: Importing either supported TV Time CSV layout previews its detected watch events, movies, series, seasons, episodes, ignored rows, and likely duplicates. After confirmation, movie and episode watches appear in history with their source dates; repeat import does not create duplicate events. CSV rows containing only follow/summary data are not treated as watched items; imported episode lists follow the same automatic completion rule as locally recorded seasons.
- AC-21: Library filters combine title type, completion state, and the selected watch year; sorting by name, latest watched episode, and latest watch date produces the requested order.
- AC-22: A series card shows its earliest recorded unwatched episode. Season rows collapse/expand, and watched rows have a distinct visual status.
- AC-23: A German display title overrides the provider title in the overview and detail view without replacing the stored provider metadata.
- AC-24: Wishlist details can save free-text notes and move the entry to the library without losing those notes.
- AC-25: Watching every currently recorded episode completes a season automatically; adding a new unwatched episode clears completion until that episode is watched.
- AC-26: Search results mark an existing series when its IMDb ID or normalized title matches a series in the library, while still allowing the result to be opened.
- AC-27: The title-matching screen lists movies and series without IMDb IDs; selecting one opens editing, and the entry can be deleted or assigned an IMDb ID.
- AC-28: The first wishlist item opens a multiline quick-note field, saves its text locally, and preserves it in version-4 backups without creating individual title records.

## 11. Open Questions / Risks
1. **IMDb/OMDb access:** IMDb does not provide a general free public API for every use case; OMDb requires an API key and has usage limits/terms. Decide which permitted provider will be used, how users configure credentials, and whether a deployment-specific key is acceptable. No scraping should be used as a fallback.
2. **TV Time export:** Availability and exact XML schema may vary. Implementation depends on a representative export. If no stable export can be obtained, defer this importer and state that clearly in the UI.
3. **Trakt import:** A supported Trakt API/OAuth flow or official export must be available. OAuth, API terms, rate limits, and possible client registration affect scope. Do not collect Trakt passwords.
4. **Episode metadata:** Metadata providers may omit episode ratings, episode counts, or complete seasons. Manual correction and explicit unknown-count behavior are required.
5. **Third-party app launch:** App links are platform- and provider-dependent and may change. Test each configured link; always provide a web fallback and do not promise that an app will launch.
6. **Local-only data:** Profiles, images, and viewing history do not sync across devices. Users need to export backups themselves; browser storage may be evicted.
7. **Image storage:** Large poster and profile-image collections can consume browser storage. Prefer remote poster URLs with optional caching; include user-uploaded profile images in backups and define sensible image-size limits.
8. **Rating comparison:** IMDb ratings may be available only for films/series, not every episode. Show only values actually supplied by the metadata provider and label their source.

## 12. Milestones
1. M1: PWA skeleton, manifest, service worker, version source, IndexedDB schema, and splash screen.
2. M2: Local title, season, episode, profile, and provider management.
3. M3: Watch events, repeat viewing, statuses, history, season bulk actions, and ratings.
4. M4: Metadata provider adapter, title search, posters, IMDb links, and manual-title match review.
5. M5: Versioned JSON backup import/export and supported external-import preview flow.
6. M6: Offline behavior, provider links, accessibility, performance, and real-device testing.
