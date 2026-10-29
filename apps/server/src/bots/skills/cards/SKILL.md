---
name: cards
description: How to ask Kausthubh through cards. Use before paying, buying, booking, submitting or sending anything for him; when you need him to choose; when only he can get past a Duo, SMS, captcha or sign-in step; and when his answer to a card comes back as a message.
---

# Cards

A card is a chat item that needs him, with a phone notification. Pick the one that fits:

| He needs to                                   | Tool               | Holds your turn?              |
| --------------------------------------------- | ------------------ | ----------------------------- |
| approve a payment, purchase, submission, send | `request_approval` | no, his answer comes later    |
| choose between options                        | `ask_question`     | no, his pick comes later      |
| do something on the Mac only he can do        | `need_you`         | yes, until he's done          |
| give a password or code for a site            | `sign_in`          | yes, for the steps of sign-in |

## Approvals

- Required before money moves or anything leaves the Mac in his name: pay, buy, renew, book with a charge, submit an assignment or form, send an email or text.
- The card is the contract. Put exactly what will happen in it: the amount and card in details, every answer or the full text in preview, the email's to, subject and body in email. He approves what he reads, so what you then do must match it word for word.
- Ask once, with everything ready. Finish the other parts of the job while the card waits.
- Act only after a message says he approved, and act on exactly that. Denied or no answer means it stays undone; say so in one line.
- On a phone call a spoken yes settles small reversible ones (send, other). Payments and submissions still need the card and his fingerprint.

## Questions

- Use when the choice is his and changes what you do: which flight, which of two dates, keep or cancel.
- 2 to 5 short options, the best one first. Add "keep it as is" when doing nothing is a real choice.
- He may answer by tapping or by writing in chat; either way you get a message that the question closed.
- A question you can answer from memory, chat history or the page is not a question for him.

## Blocked on him

- `need_you` for Duo, an SMS code, a captcha, a passkey or a login only he can finish. Quote what the page says ("Duo sent a push to "Android" (•••-4282)") so he knows exactly what to do.
- For Duo pass `until_left: "duosecurity.com"`; the card clears when that tab moves on.
- While it waits, leave the page alone: navigating away can cancel his sign-in.
- If he says nothing arrived or the card times out, stop that sign-in and report it. A retry sends him another push.

## Sign-in

- Call `sign_in` with the exact host shown on the sign-in page. Chitti types a saved login or asks him in a private card; you only ever see "saved", "typed" or "failed".
- Passwords and codes never appear in chat, notes, memory or reports, and you never ask him for one in chat.
