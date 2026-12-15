import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bootApp,waitFor} from './helpers/boot.mjs';
// BL-107 (S4 journal days): one view, the calendar card and the month's days under it. A set opens
// the edit sheet over the page; the tab bar stays on יומן.
test('the days view lists the month under the calendar, and a set opens the edit sheet on יומן', async()=>{
 const w=await bootApp();await w.addMovement('Mode test squat','Squat');w.applyFieldValue('step','weight',60);w.applyFieldValue('step','reps',5);w.applyFieldValue('step','sets',3);await w.saveSet();w.closeCelebration();
 w.document.getElementById('tabCalendarBtn').click();
 const selected=w.document.querySelector('.cal-cell.selected').dataset.date;
 const month=w.document.getElementById('calMonthLabel').textContent;
 assert.equal(w.document.querySelector('[data-action="cal-toggle-view"]'),null,'no list toggle');
 assert.ok(w.document.getElementById('calDetail').textContent.includes('Mode test squat'));
 assert.match(w.document.querySelector('.cal-legend').textContent,/אימון[\s\S]*מנוחה/);
 assert.equal(w.document.getElementById('calMonthStats'),null,'no month stat tiles');
 assert.ok(!/נפח ותדירות/.test(w.document.getElementById('content').textContent),'no category panel');
 w.document.querySelector('[data-action="cal-prev"]').click();
 assert.notEqual(w.document.getElementById('calMonthLabel').textContent,month);
 w.document.querySelector('[data-action="cal-next"]').click();
 assert.equal(w.document.getElementById('calMonthLabel').textContent,month);
 assert.equal(w.document.querySelector('.cal-cell.selected').dataset.date,selected);
 w.document.querySelector('#calDetail [data-action="edit-entry"]').click();
 assert.ok(w.document.getElementById('editSheetOverlay'),'the edit sheet opens');
 assert.ok(w.document.getElementById('tabJournalBtn').classList.contains('active'),'the tab bar stays on יומן');
 assert.equal(w.document.querySelector('#editSheetOverlay input[type="date"]'),null,'no native date field');
 w.document.querySelector('#editSheetOverlay [data-action="edit-inc"][data-k="w"][data-d="1"]').click();
 w.document.querySelector('#editSheetOverlay [data-action="save-edit-sheet"]').click();
 // BL-131: wait for the save, not 50ms: under a full parallel run the save took longer and this failed.
 await waitFor(()=>!w.document.getElementById('editSheetOverlay'),2000,5,'the edit sheet closes').catch(()=>{});
 assert.equal(w.document.getElementById('editSheetOverlay'),null,'saving closes the sheet');
 assert.ok(w.document.getElementById('calDetail').textContent.includes('62.5 ק״ג · 3×5'),'the change is saved');
 assert.ok(w.document.getElementById('tabJournalBtn').classList.contains('active'),'still on יומן');
});
