# VoiceOver: the owner's check on the iPhone

BL-144. Real VoiceOver cannot run in CI or in a cloud session. What a browser can check runs on every PR:
`scripts/browser-check/voiceover.mjs` (reading order, names, headings, sheet focus, announcements, in all
three styles, at 320 with 200% text and at 1440) and lab persona U in WebKit. This list is the part only a
phone can show. About 10 minutes. Note any step that fails, with the screen, in the feedback inbox.

Turn VoiceOver on: Settings > Accessibility > VoiceOver, or triple-click the side button if the shortcut is set.
Swipe right moves to the next item, double-tap activates, two-finger swipe up reads the whole screen.

1. Add BOX-LOG to the Home Screen from Safari (Share > Add to Home Screen). The name reads BOX-LOG, the icon is
   the white tile on blue, and on first open the launch screen has the colors of the style you use, then the app.
2. Open BOX-LOG. VoiceOver says "BOX-LOG" and then the first item of היום. Nothing is read twice.
3. On היום, swipe right through the whole screen. The order is the order you see: right to left, top to bottom.
   The tab bar comes last.
4. Turn the rotor to Headings and swipe down. Each screen (היום, יומן, מעגלים, אני) has one main heading, and
   each card's title is a heading.
5. Swipe to every round icon button (back, the avatar, the date, the plus and minus). Each one says what it does
   in Hebrew, never only "button".
6. Pick a lift (תרגיל אחר). Focus lands inside the sheet, on its search field or title. Swipe right: nothing from
   the screen behind is read.
7. Scrub with two fingers (a Z shape) to close the sheet. Focus is back on "תרגיל אחר".
8. Save a set. VoiceOver says "נשמר" with the lift and the numbers, without moving focus.
9. Tap "בטלו" in the banner at the top. VoiceOver says what was undone (נמחק, or בוטל).
10. Raise the weight above your best and save. VoiceOver says "שיא חדש" with the new number, once.
11. Open the date (היום) in the lift card. Focus lands on today in the sheet. Pick אתמול: the sheet closes and
    focus is back on the date, which now says אתמול.
12. Open יומן, then a day with a workout, then a set. The edit sheet reads its title first. Close it: focus is
    back on the set's row.
13. In אני, change the style and the theme. Each choice says whether it is selected.
14. Turn the phone sideways on היום and repeat step 3 quickly: the order still follows the screen.
