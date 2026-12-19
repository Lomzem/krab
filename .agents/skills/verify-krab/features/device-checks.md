# Physical iPhone checks

Use Safari and the Home Screen app on the target iPhone. Record device, OS, build, steps, results and gaps. Keep real positions and trips out of shared evidence.

## Field use

- Install from Safari. Launch from the Home Screen. Check Map, safe areas and installed presentation.
- With [sync configured](../../../../OPERATIONS.md#optional-sync) and a test account, sign in by email code. Reopen Krab and check the account and sync status. If Google is enabled, sign out and repeat with Google. Record where the callback opens. Keep codes and callback URLs out of evidence.
- With a fictional trip saved, open Account online. If it says `Can't reopen offline`, tap `Retry` and wait for `Offline ready`. If the retry fails, record the failure. Close Krab, go offline and reopen it. Check the saved trip in Gear. Record live map availability separately. After a day without use, repeat the offline launch and record any eviction.
- In Gear, tap `Add gear`, enter a fictional name in `Gear name` and tap `Add pot`. Tap `Add gear`, then `Add several`. Paste two more fictional names into `Gear names`, one per line. Tap `Add 2 pots`. Rename one inline and change it to a net. Prepare one with a depth, then open a second and tap `Repeat setup` and `Save`. At each step, check that the keyboard leaves the action in reach (`Add pot`, `Add 2 pots`, `Save`). Reopen offline. Check all three names and types. Only the two prepared gear items should show the depth.
- In a fresh test profile, add fictional pots B7, L2 and C3. Enlarge text and enable VoiceOver. Check that B7 starts without depth suggestions. Enter 83.5 ft on B7. Check that you can reach the full-width `Save` above the keyboard. Save and check that focus returns to B7. Open L2, enter 86.5 ft and save. On C3, tap each suggested depth and check that VoiceOver reports the selected one.
- Offline, open a dropped test pot and tap `Bring aboard`. Tap `Undo` and verify the original soak. Bring it aboard again. Reopen the app and find the pot under `Aboard` in Gear. Drop it again. Check that the new soak starts without a collection or catch.
- During an authorized update, keep Krab open. Check that the new build takes over only after all pages close.
- Allow and deny location. Follow the Settings recovery steps and confirm a real fix on return.
- Start with motion permission undecided. Expect a single prompt only on tap. After denial, check `Motion access off`, north-up arrows and reopening without a prompt. In a separate attempt, grant in Settings while the denial still shows. Tap Retry once in the gear sheet. Check that Compass starts without a reload.
- When the two position accuracy circles overlap, check for `Within accuracy` without a bearing. Move beyond the overlap and turn in place. Check the nearest card, list and sheet arrows against your heading and the cone on a north-up map. Test both landscape orientations, magnetic interference, calibration, app switching and reopening. Check that remembered on resumes without prompting or waits for a tap if permission expired.
- If compass readings stop for five seconds with the gear sheet visible, check for `North up · Retry`. When readings resume, check that the arrow follows your heading without a tap. Record a gap if you cannot reproduce the interruption.
- During a visible trip, verify the screen actually stays on when supported. Check release on hiding or ending, and reacquisition on return to an active trip. If unavailable or refused, check that Drop still works.
- Check legibility in glare and low light. With wet fingers, test single taps on Drop, Collect, steppers and sheet controls. Check that no action requires a drag, pinch or path gesture. Test rapid taps and native double-tap. Enter multi-digit catch counts. With the keyboard open, check for unwanted zoom and shifting fields. Check that Save catch stays within reach.
- Check that a downward swipe closes only a clean sheet. Check the iOS back swipe and Safari Back, including history after dismissal. Expect confirmation for unsaved edits. During a pending Save, check immediate dismissal and the saved result.

## Accessibility

Check each separately. Narrow captures and CSS enlargement give only partial evidence.

- **Text resize** (1.4.4). Set Safari text to 200%. Check for lost content or controls.
- **Reflow** (1.4.10). At 320 CSS px wide, check for lost content, unreachable controls or scrolling in two directions.
- **Native zoom**. Pinch to 200%. Check content and controls, including whether map gestures trap the page.
- **Text spacing** (1.4.12). Apply all four minimums together in multiples of font size. Use 1.5 for line height, 2 after paragraphs, 0.12 between letters and 0.16 between words. Record values and check for clipping, overlap and unusable controls.
- **VoiceOver**. Check names, roles and states for tabs, map controls, pins, groups, Messages, sheets and confirmations. Expect one announcement per message. Check focus order, entry and return. Scroll each sheet and check that moving focus never dismisses it or loses edits.
- **Dynamic Type**. At maximum accessibility sizes, check dock, sheets and confirmations for clipping and unreachable controls.
- **Reduce Motion**. Check that sheets and toasts appear immediately.
