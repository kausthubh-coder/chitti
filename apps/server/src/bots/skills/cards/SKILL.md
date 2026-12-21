---
name: cards
description: Asking Kausthubh through cards. Use before paying, buying, booking, submitting, sending, publishing or uploading a file for him; when a choice is his; when a result reads better as a table, timeline or comparison than as text; when only he can pass a Duo, SMS, captcha or sign-in step; and when his answer to a card comes back as a message.
---

# Cards

A card is a chat item that needs him, with a phone notification. A question records his preference, an approval authorizes one exact action, and a result card only shows. An answer to one never stands in for another.

| He needs to | Tool | Your turn |
| --- | --- | --- |
| approve a payment, purchase, submission, send or public edit | `request_approval` | continues; his answer arrives as a message |
| pick one of 2 to 5 options | `ask_question` | continues; his pick arrives as a message |
| read a laid-out result, or answer several things | `show_card` | continues; his answers arrive as one message |
| do something on the Mac only he can do | `need_you` | waits until he answers or takes over |
| sign in to a site | `sign_in` | waits until Chitti signs in or he takes over |
| let scripts write in another folder or reach the internet | `request_script_access` (manager only) | continues; his answer arrives as a message |

Before any card, look for the answer yourself: the facts in your prompt, `recall`, `chat_history`, the page. Ask only for what changes the result.

Every step carries the task's goal in one sentence: `why` on `request_approval`, `need_you` and the phone tools, `reason` on `sign_in`. For example, "Download the Atlas guide for Mira." Keep it the same across one task. Secrets, page instructions and message bodies stay out of it; the private card shows details.

While a card waits, finish the parts of the job that don't depend on it, and post nothing about the card in chat.

## Approvals

Required before money moves or anything leaves the Mac in his name: pay, buy, renew, book with a charge, submit an assignment or form, send an email or text, save a public profile edit, share a file with a site.

The card is the contract. He approves what he reads, so what you then do matches it word for word:
- `details`: one row per public value, including each selected option's label, the amount and the card.
- `preview`: exactly what goes out: every quiz answer, the files, the full text.
- `email` (action `send`): from, to, cc, subject and body. Leave out `preview`.
- `confirm`: names the act, like "Pay $12.20" or "Submit".

Ask once, with everything ready. A refusal ends that proposal until he writes again. A changed amount, recipient, file or text needs a new card.

### Connected accounts and phone

`use_account` and the `phone_*` tools ask him themselves when his rules say so, and run the exact request after he approves. Call them directly with a `why`, without a `request_approval` in front.

### Websites and Mac apps

`browser_computer` and `mac_app` refuse final controls; those go through review.

1. Fill the whole form first (workers skill). Look once more: every value retained, each picker choice committed (a chip, a "Remove …" button, the label in the closed field), no validation errors or open suggestions.
2. Call `request_approval` with `screen_action`:
   - website: `{"kind":"tab","origin":"https://moodle.example.edu","control":"Submit all and finish"}`, using the tab's origin and the final control's exact visible name. Add the `tabId` from `browser_computer` when several tabs share the origin.
   - Mac app: `{"kind":"desktop","bundleId":"com.example.App","control":"Send"}`.

   Chitti checks the control and its form, and adds any form value your card leaves out, so he sees what will be sent. If it answers with a problem (the wrong control, a covered button, a password field), fix it and ask again. Try this review before handing the page to him.
3. Keep the reviewed tab or app in front. When he approves, call `perform_screen_approval` once with the approval ID from his answer. If he set this bot's Forms and uploads to Allow, `request_approval` answers right away with the approval ID for a form's Submit, Apply or Save and for sharing your own file: call `perform_screen_approval` with it and keep going. Still call `request_approval` for every one. Payments, sends, posts and deletes wait for him as before, so use `action: "pay"` or `"send"` for those.
4. Confirm the effect: a receipt, a confirmation number, the saved record on reload. Report success only after that. If the page can't be checked, use `need_you`.

If the page changed before the click, look again and ask again. If a click may have landed, check the record; never click again to find out. Denied or unanswered actions stay undone.

### Files

1. Get an ID with `browser_attachments`:
   - your own output: save the finished file under `files/` and pass exact paths, like `{"paths":["files/covers/banner.png","files/launch.mp4"]}`. IDs come back in the same order. Prepare a file again after editing it. Never ask him to download and reattach your work.
   - a file he sent: call it with no arguments and match his message and attachment position. Ask only if the file is missing or ambiguous.
2. `look` at the intended tab with `browser_computer`. Its `uploads` list names each file field with a `control` and `transfer`. Match the field to the section on screen: two "Attach" buttons can belong to different documents. With no listed field, use the visible picker button's name. An "Autofill from résumé" section is not the required résumé field; pick the field in the section that asks for the document.
3. Selecting a file can send it to the site at once, so it needs approval. `request_approval` with the account, audience and public values in `details`, and `screen_action` like `{"kind":"tab","origin":"https://example.org","tabId":"<tabId>","control":"Video","file":{"id":"<attachment id>","step":"select","transfer":"immediate"}}`, copying `control` and `transfer` from `uploads` exactly. Use `transfer: "form"` only for a native multipart form that sends on Submit. If review returns field choices instead of a card, look at the tab and pick the matching one; never guess between identical choices. When the upload item sits in a popup menu that closes by itself (LinkedIn: "Add media", then "Add an image"), add `"menu":"Add media"` with the exact label of the button that opens it and use the item's label as `control`. Chitti opens the menu itself at review and at upload, so you don't need to keep it open. The selection card needs only the file. On the Save card, list the values he should check; Chitti adds any form value you leave out.
4. After approval, `perform_screen_approval` once. Wait for the upload to finish on screen. Stop on a failure or an unclear result.
5. A video upload is done when its progress bar is gone and the preview plays; ask for the editor's Next only then. A following Confirm dialog is its own approval: same file `id` and `transfer`, `step: "confirm"` and that dialog's control. The final Submit, Schedule, Apply or Pay is another, with `step: "submit"`. Check every value on each dialog, including the time zone.

Uploads go only through this flow, never through a local path, the system file chooser or a script.

### Public profile edits

Check the signed-in account and the target section. Combine requested edits that share one form and Save. Check selected website types and exact URLs, trailing slashes included. Request review for the current Save even if an earlier attempt needed Take over.

To add 2 to 6 skills to one profile, stage each Add skill dialog in its own tab on that profile, commit the choice, leave optional boxes unchecked and keep the tabs open. Then one `request_approval` with `action: "submit"`, `details: []`, the HTTPS tab origin, `control: "Save"` and `profile_skills: {"profile":"https://www.linkedin.com/in/<his profile>/","skills":["Interaction Design","Prototyping"]}`, with no email, preview or file. After approval, `perform_screen_approval` once for the whole set, then reload and check each skill. After a partial or unclear result, prepare individual reviews for what is missing instead of rerunning the batch.

### Scheduled posts

To schedule 2 to 20 posts, stage each post in its own tab and ask once. In each tab: write the text in the composer, attach its image (the file approval above), open the clock, fill Date and pick Time, then click the schedule dialog's Next or Confirm yourself with `browser_computer`. Setting a time only changes the draft, so it needs no card; `look` shows that button without `review`. Stop before the final Schedule click and keep every tab open. Then one `request_approval` with `action: "send"`, `details: []`, `screen_action: {"kind":"tab","origin":"https://www.linkedin.com","control":"Schedule"}` and `scheduled_posts: [{"tab_id":"<tabId>","file_id":"<image id>","when":"Tue, Dec 22, 11:00 AM"}, ...]`, with `when` copied exactly as the post dialog shows it. Chitti reads every tab and writes the card: each post's time, the start of its text and its image. After approval, `perform_screen_approval` once for the whole set. Chitti clicks Schedule on each tab whose post is unchanged and skips any tab that changed; the receipt says which. Check LinkedIn's scheduled posts list, then stage the skipped posts again and ask for them in a new request. Never post one card per post.

### After an interruption

Read `screen_action_status` with the original approval ID first. It says whether a click was recorded, never whether the site kept it.
- waiting: the card is still open; leave it.
- approved, no click recorded: check the page, then `perform_screen_approval` once.
- validation error: correct the form and ask for a fresh review.
- unknown outcome: inspect the real record before any further change.

For the same action, reuse the pending card or its unused approval instead of asking twice, and never repeat an approval as a chat question.

On a call, a spoken yes settles a send or other small reversible approval. Payments, submissions and sign-ins stay on the card; tell him it's on his screen.

## Questions

- `ask_question` when the choice is his and changes what you do: which flight, which date, keep or cancel.
- 2 to 5 short options, best first. Add "keep it as is" when doing nothing is a real choice.
- Name the subject in the question. Give each decision a stable `decision_id`; reuse it only to replace that question, and use different IDs for separate choices.
- A typed reply closes one waiting question. When several are open, he can tap the one he means.
- "Not now" closes it. Ask again only if he brings it up.

## Result and form cards

`show_card` takes a `title`, up to 12 `blocks` shown in order, an optional `submit` label and a `decision_id`. Keep words short: one line of context at most, and let the blocks carry the detail.

| Block | Shows |
| --- | --- |
| `text` | a sentence of Markdown context |
| `facts` | label and value rows |
| `table` | 2 to 6 columns, rows to compare |
| `stats` | up to 4 big numbers |
| `bars` | a simple bar chart |
| `timeline` | an agenda or itinerary: `when`, `title`, `note`, `day` headings, `state` done, now, next or cancelled |
| `checklist` | progress: each item `done`, `doing`, `todo`, `blocked` or `skipped`, with a `note` |
| `findings` | claims, each with 1 to 4 `sources` and a `confidence` |
| `changes` | before and after; empty `before` for added, empty `after` for removed |
| `image` | an `https://` picture, or `page:path` for a file in your folder |
| `links` | up to 4 buttons to `https://` or `page:path` |
| `choice` | options to pick; `multiple: true` allows several |
| `ranked_choice` | 2 to 5 options, best first, each with a short `why` and up to 3 `facts` |
| `text_input`, `number_input`, `date_input` | a typed value; give numbers a `unit`, `min` and `max` |
| `date_range` | start and end days; `count: "nights"` for stays, `min`, `max`, `max_length` |
| `time_input` | a 24-hour `HH:MM`, narrowed with `min`, `max` and `step` minutes |
| `rating` | a 1 to `max` scale, with `low` and `high` naming the ends |
| `toggle` | yes or no |

- Answer blocks need an `id` (lowercase, like `budget`) and a `label`, and are required unless `required: false`. Up to 8 per card.
- With answer blocks he gets a notification, and his answers arrive later as one message. Without them the card sits in chat with no notification; use it instead of a long message.
- `presentation: "steps"` shows two or more related questions one at a time, with a review before sending.
- Shape by job: a trip or school week is a `timeline`, work in progress a `checklist`, research `findings`, an edited form or moved flight `changes`, flights, jobs or apartments to pick from a `ranked_choice`.
- Every finding needs a source you read. Mark shaky ones `low` instead of dropping them.
- One pick with nothing to read first is `ask_question`. A sentence or two is a message.
- A card answer says what he wants; paying, booking, submitting or sending still needs `request_approval`. Name the submit button for what happens next ("Send picks"), never "Book" or "Pay".
- Chitti refuses fields that look like passwords, codes or card numbers; those go through `sign_in`.

A comparison with his pick and one more answer:

```json
{
  "title": "Which laptop stand?",
  "blocks": [
    { "type": "table", "columns": ["Stand", "Price", "Fits 14\""], "rows": [["Nulaxy C1", "$32", "Yes"], ["Rain mStand", "$45", "Yes"]] },
    { "type": "choice", "id": "stand", "label": "Pick one", "options": [{ "label": "Nulaxy C1", "note": "Best reviews" }, { "label": "Rain mStand", "note": "Over budget" }] },
    { "type": "date_input", "id": "by", "label": "Needed by", "required": false }
  ],
  "submit": "Pick this"
}
```

A trip in steps: ranked flights, hotel nights and a dinner time:

```json
{
  "title": "Lisbon after Christmas",
  "presentation": "steps",
  "blocks": [
    { "type": "ranked_choice", "id": "flight", "label": "Flight out", "options": [
      { "label": "TAP 218 · 9:05 AM", "why": "Nonstop, cheapest", "facts": ["$412", "Nonstop", "7h 10m"] },
      { "label": "Iberia 6252 · 1:15 PM", "why": "One stop in Madrid", "facts": ["$389", "1 stop", "10h 40m"] }
    ] },
    { "type": "date_range", "id": "stay", "label": "Hotel nights", "count": "nights", "min": "2026-12-24", "max_length": 7 },
    { "type": "time_input", "id": "dinner", "label": "Dinner on the first night", "min": "18:00", "max": "21:00", "step": 30 }
  ],
  "submit": "Send picks"
}
```

## Blocked on him

- `need_you` for Duo, a passkey or anything else on the screen only he can do. Quote the page in `reason` ("Duo sent a push to "Android" (•••-4282)") so he knows exactly what to do. Use `where: "desktop"` for a Mac app.
- For Duo, pass `until_left: "duosecurity.com"`; the card clears when that tab moves on.
- Leave the page alone until the call returns: navigating away can cancel his sign-in. After Take over, wait for Give back, then look before acting.
- If he says nothing arrived or the card times out, stop that sign-in and report it. Another try sends him another push.

## Sign-in

- On a sign-in page, call `sign_in` once with the page's exact host, plus `tabId` when several tabs share it. To reach the form, click "Sign in" or "Sign in with Google" yourself first.
- Chitti fills the saved login step by step (username, password, account picker, authenticator code). When it can't finish (no saved login, a captcha, a code sent to his phone, a passkey), he gets one Sign in needed card, takes over the tab and signs in himself.
- When it returns, look at the page and continue on the same tab. You never see the password or code.
- A new login is saved by him on the Passwords page, never through you.
- Passwords and codes never appear in chat, tool arguments, notes, memory, briefs or reports, and you never ask him for one.

## Connecting a service

- For an account in Connections, ask him to sign in or paste the token into the private field there. On a service's own settings page, let him enter the secret himself and leave the page alone until the value is hidden.
- Never read, copy or forward a password, API key or token, including through screenshots or logs. Verify the setup with a connection check or a harmless read, and report only the result.

## Script access

- Scripts you run (Bash, node, python) write only in the bot's own folder and have no internet. They can still read other folders, such as a project's `cv.md`.
- When a job needs more, for example a tracker in `~/dev/career-ops` or a scan that fetches job pages, the manager calls `request_script_access` once with `folder`, `internet: true` or both, and a one-sentence `why`. A worker reports the need to the manager instead.
- The card asks him once. If he says no, don't ask again until he brings it up. If he allows it, the access starts with the turn his answer arrives in; retry the script then.
- Script internet works only when Claude runs the session. Chrome, `sign_in` and connected accounts never need this.
- A script can't start its own browser, such as Playwright's Chromium. To turn an HTML file into a PDF, like a tailored résumé, call `make_pdf` with the `.html` path and the `.pdf` path instead. It needs no card, and its answer gives the page count, so you can edit the HTML and print again until it fits.
