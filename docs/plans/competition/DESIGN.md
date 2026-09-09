# Rankings, seasons and Settings — design

The user's September 5 instruction is to continue with Rankings and Season progress while matching the supplied screenshots' placement of Settings and secondary navigation. The existing dark/coral visual direction remains authoritative.

## Reference and navigation decisions

`df18ee85-6b03-491a-8035-36893c14bfa9.png` (R15) and `enhanced_screenshot_2.png` (R05) place the settings gear at the left of the coral header. Home and My Profile now use that placement. Topic search is on the right; Home retains the working notification entry. Public player detail keeps Back at the left because it is a drill-down destination.

The supplied folder has no complete Rankings, Season or Settings interior screenshot. Their interiors are designed from the same typography, circular portraits, coral chrome, dark surfaces and strong action hierarchy, using the project's actual capabilities. They are not claimed as exact replicas of unseen screens.

Rankings has Everyone/Friends/By topic scopes and All time/Today/This week/This month periods. The first three real records get prominent portraits and position numerals; one/two-player boards adapt without fabricated vacant players. Readable rows expose the complete loaded standings and open the existing public profile route. The user's position is specific to the selected board. No rank movement, country, XP or score is invented.

Season uses an editorial season number, configured name and date interval, remaining days and elapsed progress, the player's actual season rating, rank guide and paginated standings. Rank names, optional icons and thresholds come from the rank configuration. A missing season is an explicit state. Fixed reward/finale promises have been removed; the UI does not infer reward entitlement from a placement.

Settings uses labelled switch controls and volume sliders, language choices and grouped sound/gameplay/display/notification/account preferences. The profile row leads to My Profile, which owns name/photo editing. Reset and sign-out have confirmations. A notification value becomes confirmed only after successful persistence; failed saves retain the previous preference and offer retry through the same control.

## Route contracts

- `#/rankings?scope=topic&time=all&topic=tenses` serializes the current ranking selection.
- `#/season` and `#/settings` survive reload. Back returns to the entry destination; direct links have useful fallbacks.
- Opening a player from standings and returning restores the query and list scroll position. Settings restores its reading position after reload.
- Play ranked explicitly selects ranked mode; topic ranking entry also preserves the selected topic.

## Scope boundaries

This is the next P4 slice, covering supported Rankings/Season/Settings behavior and header placement. There is no new season reward system, historical season browser, player search across unloaded ranking pages, direct messaging or social following.

The user agreed to build chat, one-way following and other missing social features after the current core screens and flows are complete. Header space and profile actions can accommodate those features when their delivery/history, unread counts, relationship model and blocking/reporting behavior exist. Placeholder chat/follow buttons are not published in the current UI.
