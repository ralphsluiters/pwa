# Requirements: Flashcard PWA (Karteikarten)

## 1. Overview
A Progressive Web App (PWA) for learning with flashcards, used primarily on a mobile phone. Cards are organised in sets. The user trains a set in sessions of 10 cards, self-assesses each answer, and is motivated by a daily reminder and a streak counter.

## 2. Goals
- Quick, distraction-free training on mobile.
- Installable on the home screen and usable offline.
- Simple data portability via JSON import/export.
- Daily learning habit support (reminder + streak).

## 3. Non-Goals (v1)
- No user accounts, no server-side storage or cloud sync.
- No sharing/social features.
- No rich media (images/audio) on cards.
- No automatic answer checking (self-assessment only).

## 4. Users
Single user per device (e.g. language or vocabulary learner).

## 5. Terminology
- **Set (Deck):** named collection of cards.
- **Card:** has two sides, A and B (text).
- **Session:** one training run of up to 10 cards.
- **Direction:** A→B or B→A; each has its own learning status.
- **Box:** Leitner level (0–7) that determines the repetition interval.
- **Due:** a direction whose next review date is today or earlier.
- **Streak:** number of consecutive days with at least one completed session.

## 6. Functional Requirements

### 6.1 Sets
- FR-1: The app shows a list of all sets with name, number of cards, and learned progress (e.g. % learned).
- FR-2: The user can open a set to start training.
- FR-3: The user can create, rename and delete sets (delete requires confirmation).
- FR-4: The user can add, edit and delete individual cards in a set.

### 6.2 Training session
- FR-5: A session contains up to 10 cards from the selected set, chosen per the spaced repetition rules (FR-34–FR-41); fewer if fewer are due.
- FR-6: Each card is shown in the direction that is due (A→B or B→A): that side is the question; the user guesses the other side mentally.
- FR-7: The user taps the card/a button to reveal the other side.
- FR-8: After reveal, the user confirms with two buttons: "Knew it" / "Didn't know".
- FR-9: A progress indicator (e.g. 3/10) is visible during the session.
- FR-9a: Layout of a card: the hint "Antwort im Kopf überlegen, dann tippen" is shown above the card (not inside it); the direction (A → B / B → A) is shown small in the top corner of the card.
- FR-9b: After revealing the answer, a small statistic is shown below the card: per direction times known / not known, current box, when it is due next, and the due date that results from "Gewusst" and "Nicht gewusst".
- FR-10: At the end a summary is shown (correct/incorrect count, option to start another session or return to the set list).
- FR-11: The user can abort a session; answers given so far are kept.
- FR-12: Card selection follows the spaced repetition scheduling in 6.3a.
- FR-13: Optional setting per set: train only A→B, only B→A, or both (default). Disabled directions are not scheduled.

### 6.3 Learning status
- FR-14: Each card has two independent learning states: **A→B** (side A shown, guess B) and **B→A** (side B shown, guess A). Each state stores: box, number of correct answers, number of wrong answers, last answered date, and due date. Answering one direction never changes the other.
- FR-15: A direction counts as "learned" when it reaches the highest-but-one box or higher (default: box ≥ 5, configurable). A card is fully learned when both directions are learned. Set progress is shown per direction and overall.
- FR-16: The user can reset the learning status of a set (both directions, or one direction only).

### 6.3a Spaced repetition (Leitner system)
- FR-34: Each direction of a card is in a box 0–7. New/unseen directions are in box 0 and are due immediately.
- FR-35: Each box has a review interval (default): box 0 = same session/today, 1 = 1 day, 2 = 2 days, 3 = 4 days, 4 = 7 days, 5 = 14 days, 6 = 30 days, 7 = 90 days. Intervals are configurable in code/settings.
- FR-36: "Knew it" moves the direction up one box; its due date = answer date + interval of the new box.
- FR-37: "Didn't know" moves the direction back: to box 1 (due next day; default) or one box down (setting). The mistake is also re-queued once at the end of the current session.
- FR-38: A direction is due when its due date ≤ today (local time). Due dates are compared by calendar day, not by hour.
- FR-39: Session selection order: (1) due directions, best-learned first (highest box first), random order within the same box, (2) new directions (box 0) in random order (box 0) up to a daily limit (default 10), after the due ones, (3) if nothing is due, the user may optionally "train ahead" with the soonest-due cards (no effect on penalising lapses).
- FR-40: The set list and home screen show the number of cards due today per set.
- FR-42: Several sessions per day are possible. After a session the summary offers "Noch eine Runde" while due cards or new cards within the daily limit remain.
- FR-43: When the daily new-card limit is reached but unseen cards remain, the set screen and the summary offer "Zusätzlich neue Karten lernen", which ignores the daily limit for that session. If nothing is due at all, "Vorab üben" practises not-yet-due cards; correct answers there do not promote the card, wrong answers do.
- FR-41: Each card in a session is presented in the specific direction that is due; if both directions of a card are due, they are not shown back-to-back.

### 6.4 Import
- FR-17: The user can import card lists from a JSON file or CSV (`A;B` per line) via a file picker. Import and export are reachable only through a menu (⋮) on the home screen and the set screen, not as separate buttons.
- FR-18: Import creates a new set or merges into an existing one (user chooses). Duplicates are skipped.
- FR-17a: The import dialog explains the expected data format (CSV/text `A;B` per line, JSON structure) and offers two ways to provide data: pasting text into a text field together with the name of the new set, or choosing a file. When importing into an existing set, the name field is hidden.
- FR-18a: **Status import (restore):** a backup file created by "export all" can be imported via the menu. It replaces all sets, learning status (both directions), learning days (streak history) and settings after a confirmation showing the content (sets/cards/days). Invalid files are rejected without changing data.
- FR-19: Import validates the file and shows a clear error message for invalid data without changing existing data.
- FR-20: Duplicate cards (same side A and side B) during merge are skipped; the number of added/skipped cards is reported.
- FR-21: Optionally support CSV import (A;B per line). (Nice to have.)

### 6.5 Export
- FR-22: The user can export a single set (menu on the set screen) or everything as a backup (menu) as JSON file.
- FR-23: The export contains cards plus their status for both directions (box, counters, last answered, due date) so it can be re-imported to restore progress.
- FR-23a: The full backup (`"type": "backup"`, `"version": 1`) contains all sets with cards and per-direction status, the list of learning days and the settings, so that import restores the complete state including the streak and calendar.
- FR-24a: After choosing an export, a confirmation dialog offers "Teilen / In Dateien speichern" (touch devices with share support) and "Als Datei herunterladen", so that sharing runs directly from a tap, and a message confirms the result.
- FR-24: Export uses the Web Share API / file download, whichever is available (share sheet on touch devices, download on desktop).

### 6.6 Daily reminder
- FR-25: The user can enable a daily reminder and choose the time.
- FR-26: The reminder is a system notification (appears in the notification shade / lock screen, e.g. on Android) that prompts the user to learn; it is not shown if the user already learned that day, and shown at most once per day.
- FR-26a: Delivery while the app is closed uses Periodic Background Sync and notification triggers where the browser supports them (Chrome on Android, installed PWA); the exact time is then up to the browser. Guaranteed on-time delivery needs a Web Push server (see section 11).
- FR-26b: Once the user has trained on a day, a shown reminder is dismissed and the scheduled reminder moves to the next day.
- FR-27: The app requests notification permission only when the user enables the reminder, and explains the result if denied.
- FR-28: Fallback when notifications are unsupported (see section 11): in-app banner when opening the app on a day without a session.

### 6.7 Streak
- FR-29: The app shows the current streak (days) and the longest streak on the home screen.
- FR-30: A day counts when at least one session (or at least 1 answered card) was completed. (Open question.)
- FR-31: The streak resets to 0 if a calendar day is missed. Day boundaries use the device's local time zone.
- FR-32: Today's status (done / not done yet) is visible.
- FR-32a: Tapping the streak opens a calendar view (month navigation, week starts Monday) in which all days with learning activity are marked and today is highlighted; it also shows streak, longest streak and the number of learning days in the month.

### 6.7a Set statistics
- FR-44: Each set has a statistics screen showing per direction: number of cards per box (New, Box 1–7, learned boxes highlighted), times known/not known and hit rate; and the number of cards due on each of the next 7 days.
- FR-45: The screen shows a forecast of when all cards will be learned (reach the "learned" box) if the user keeps going as before: Monte Carlo simulation with the observed hit rate (80 % assumed if fewer than 10 answers), daily learning, due cards reviewed on their date and new cards introduced at the daily limit. It shows an expected date and a 90 % date.

### 6.8 Settings
- FR-33: Reminder on/off and time; "learned" box threshold; box intervals; behaviour on wrong answer (back to box 1 / one box down); new cards per day; session size (default 10); language (German/English, optional).

## 7. Data Model (local, JSON)
```json
{
  "version": 1,
  "sets": [
    {
      "id": "uuid",
      "name": "Spanish Basics",
      "cards": [
        {
          "id": "uuid",
          "a": "casa",
          "b": "house",
          "stats": {
            "aToB": { "box": 3, "correct": 4, "wrong": 1, "lastAnswered": "2026-11-26T16:00:00Z", "due": "2026-12-03" },
            "bToA": { "box": 1, "correct": 1, "wrong": 2, "lastAnswered": "2026-11-25T16:00:00Z", "due": "2026-11-26" }
          }
        }
      ]
    }
  ]
}
```
- Import format (minimum): `{ "name": "...", "cards": [ { "a": "...", "b": "..." } ] }`; `stats` optional.
- Unknown fields are ignored; `version` is checked for compatibility.

## 8. Non-Functional Requirements
- NFR-1 **Platform:** Works in current mobile Safari (iOS) and Chrome (Android); desktop browsers supported.
- NFR-2 **PWA:** Web app manifest, service worker, installable, icons, standalone display mode.
- NFR-3 **Offline:** Fully functional offline after first load.
- NFR-4 **Storage:** All data stored locally (IndexedDB; localStorage only for small settings). Data survives app restarts. App requests persistent storage where available.
- NFR-5 **Privacy:** No data leaves the device; no tracking/analytics.
- NFR-6 **Usability:** Mobile-first, one-hand use, large tap targets, portrait layout, light/dark mode.
- NFR-7 **Performance:** Initial load < 2 s on a mid-range phone; interactions feel instant (< 100 ms).
- NFR-8 **Accessibility:** Sufficient contrast, screen-reader labels, scalable fonts.
- NFR-9 **Hosting:** Static files only, served via HTTPS (e.g. GitHub Pages).
- NFR-10 **Size:** Handles at least 5,000 cards across all sets smoothly.

## 9. UI Screens
1. **Home / Sets:** streak, today's status, list of sets, menu (⋮) with import/export/backup, settings. Tapping the streak opens the calendar.
2. **Set detail:** progress, statistics link, start training, edit cards, reset, menu (⋮) with set export and import.
3. **Training:** question side, reveal, Knew it / Didn't know, progress.
4. **Session summary.**
5. **Settings:** reminder, thresholds.
6. **Set statistics:** box distribution, due forecast, completion forecast.
7. **Calendar:** month view of learning days.
8. **Menu (⋮):** import cards/sets, restore status (backup), export all (backup), export set.

## 10. Acceptance Criteria (examples)
- AC-1: Given a set with ≥10 cards, when I start training, then exactly 10 cards are presented one after another, each showing one side first.
- AC-2: After revealing a card, I can mark it right or wrong, and the stats of that direction only are updated and persisted.
- AC-2a: A new card answered correctly today in A→B is next due tomorrow (box 1); correct again moves it to box 2 (due in 2 days), then 4, 7, 14 days. A wrong answer sends it back to box 1 (due next day).
- AC-2c: With due directions in boxes 4, 4, 3, 2, 1, the session shows them in that order of boxes (random between equal boxes), followed by new cards.
- AC-2b: Answering A→B for a card does not change the box or due date of B→A.
- AC-3: Importing a valid JSON creates a set with all cards; an invalid file shows an error and changes nothing.
- AC-4: Exporting and re-importing restores the learned status identically.
- AC-5: After completing a session on two consecutive days, the streak shows 2; skipping a day resets it to 0 (or 1 after the next session).
- AC-6: With the reminder enabled and no session done today, a notification appears at the chosen time.
- AC-8: Exporting everything and importing that file on an empty install restores sets, status per direction, settings and marked days in the calendar.
- AC-9: Tapping the streak shows a calendar in which each learning day is marked.
- AC-10: On start a splash screen (logo, name, "Vibe-Coded by Ralph Sluiters", version top right) shows for about 1 second; it is reachable again via the menu ("Über die App") and closes on tap.
- AC-11: The app icon shows a stack of cards. The version number (`version.js`) is increased with every code change.
- AC-7: The app opens and trains with no network connection after the first visit.

## 11. Open Questions / Risks
1. **Reminders (status):** Implemented as system notification with Periodic Background Sync (Android/Chrome, installed PWA, timing decided by the browser) plus in-app banner. Reliable on-time delivery with a closed app, and on iOS, requires Web Push with a small backend. Open: is a push server wanted? Background: Web Push requires iOS 16.4+ and the app installed to the home screen, and needs a push server for reliable delivery. Scheduled local notifications (Notification Triggers) are not widely supported. Options: (a) Web Push with a small backend, (b) best-effort local reminders plus in-app banner, (c) calendar (.ics) reminder export. Which is acceptable for v1?
2. **Selection algorithm:** Decided: Leitner box system with growing intervals (see 6.3a). Alternative for later: SM-2/FSRS with per-card ease factor. Are the default intervals (1, 2, 4, 7, 14, 30, 90 days) fine?
3. **Streak rule:** Decided: any answered card counts.
4. **Import format:** Decided: JSON and CSV. Anki export not supported.
5. **Language of the UI:** Decided: German.
6. **Backup:** Browsers (esp. iOS Safari) may evict local data; is manual export enough as backup?
7. **Tech stack:** Decided: vanilla JS (ES modules), IndexedDB, no build step.

## 12. Milestones
1. M1: Project skeleton, manifest, service worker, local storage layer.
2. M2: Sets and cards management, JSON import.
3. M3: Training session and learning status.
4. M4: Streak and export.
5. M5: Reminders and settings.
6. M6: Polish, accessibility, offline testing on real devices.
