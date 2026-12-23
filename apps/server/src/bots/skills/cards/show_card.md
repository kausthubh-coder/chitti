# Result and form cards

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
| `places` | places from `find_places` on a map, each with its photo, rating, price, hours and travel time |
| `booking` | one place he booked: `place`, `date`, and any of `end_date`, `time`, `people`, `details`, `address`, `confirmation`, `price`, `status` |
| `flight` | one flight: `airline`, `number`, `from` and `to` with each airport's `code` and `at`, and any of `city`, `terminal`, `gate`, `seat`, `confirmation`, `price`, `status` |
| `choice` | options to pick; `multiple: true` allows several |
| `ranked_choice` | 2 to 5 options, best first, each with a short `why` and up to 3 `facts` |
| `text_input`, `number_input`, `date_input` | a typed value; give numbers a `unit`, `min` and `max` |
| `date_range` | start and end days; `count: "nights"` for stays, `min`, `max`, `max_length` |
| `time_input` | a 24-hour `HH:MM`, narrowed with `min`, `max` and `step` minutes |
| `rating` | a 1 to `max` scale, with `low` and `high` naming the ends |
| `toggle` | yes or no to one change, in 80 characters or fewer |

- Answer blocks need an `id` (lowercase, like `budget`) and a `label`, and are required unless `required: false`. Up to 8 per card.
- With answer blocks he gets a notification, and his answers arrive later as one message. Without them the card sits in chat with no notification; use it instead of a long message.
- He sees one question at a time. With two or more, he reviews his answers before sending.
- Shape by job: a trip or school week is a `timeline`, work in progress a `checklist`, research `findings`, an edited form `changes`, a table, stay or ticket he has a `booking`, a flight he has a `flight`, flights, jobs or apartments to pick from a `ranked_choice`.
- A `booking` or `flight` holds only facts you read in the confirmation, on the page or in the email. Leave the rest out. `at` is the clock at that airport with its offset, so a flight from Tokyo to San Francisco leaves `2027-01-10T17:05+09:00` and lands `2027-01-10T09:25-08:00`. Put both flights of a round trip in one card. These blocks only show; to book, change or cancel, use `confirm_action` with the same facts in `booking`.
- Somewhere to go is one `find_places` call, then one card with one `places` block and nothing else in it. Pass the ids, best first, up to 6. Chitti fills in every fact, so your message only says which one you'd pick and why. For "near me" with no place named, get his spot from `phone_location`, pass it to `find_places`, and leave `near` out of the card.
- Every finding needs a source you read. Mark shaky ones `low` instead of dropping them.
- Fields on one card belong to one decision. Separate questions, like gaps in several forms, are one `ask_question` each: they share one card anyway, and each answer frees its own work.
- A card holds only your suggestions, never what he already asked for. Do that first.
- One pick is `ask_question`, with any text he has to read in its `body`. A sentence or two is a message.
- A card answer says what he wants; paying, booking, submitting or sending still needs `confirm_action`. Name the submit button for what happens next ("Send picks"), never "Book" or "Pay".
- Chitti refuses fields that look like passwords, codes or card numbers; those go through `sign_in` and `fill_card`.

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

Places from `find_places`, with the ids it returned:

```json
{
  "title": "Thai near campus",
  "blocks": [
    { "type": "places", "places": ["ChIJN1t_tDeuEmsRUsoyG83frY4", "ChIJrTLr-GyuEmsRBfy61i59si0"], "near": "NC State Memorial Belltower", "travel": "walk" }
  ]
}
```

A flight he has:

```json
{
  "title": "Your flight home",
  "blocks": [
    {
      "type": "flight",
      "airline": "Delta",
      "number": "DL 880",
      "from": { "code": "SFO", "city": "San Francisco", "at": "2027-01-10T22:40-08:00", "terminal": "1", "gate": "B12" },
      "to": { "code": "RDU", "city": "Raleigh", "at": "2027-01-11T06:20-05:00" },
      "seat": "14C",
      "status": "on_time"
    }
  ]
}
```
