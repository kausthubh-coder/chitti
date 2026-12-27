---
name: pages
description: Making and updating a page Kausthubh can open next to the chat and come back to, with save_page. Use when he asks for a page, tracker, dashboard, list or plan that stays current, when he asks to change a page or quotes a part of one, when a routine updates a page, and when he wants to share one.
---

# Pages

A page is one HTML file in your folder that Chitti shows as a card in the chat. He opens it beside the chat, clicks a part and tells you what to change. Good pages: every job application with its status, a trip plan, a budget, a class dashboard. A one-time answer is a message or `show_card`.

## Make one

1. Put the facts in a JSON file and the layout in an HTML file, both under `pages/`: `pages/applications.json` and `pages/applications.html`. Every fact comes from something you read. Leave out what you don't know.
2. Call `save_page` with `title`, `html`, `data`, and `refresh` when it should stay current. The card appears in the chat, so add one short line at most.

The `html` path names the page. Saving the same path again updates it wherever it is open. Read `manage_chitti` with `pages` to list yours. Start a new path only for a new page.

## The HTML

Write only what goes inside `<body>`. Chitti adds the title, the "Updated today, 8:02 AM" line, the font, light and dark colors and spacing. Don't repeat the title or the date.

The page has no internet. Chitti packs pictures, stylesheets and scripts from your folder into it and refuses anything from the web, so save a picture first or draw with SVG. Links to websites work and open in a new tab. Never put passwords, codes, card numbers or tokens on a page.

Ready-made pieces:

| Piece | HTML |
| --- | --- |
| Big numbers | `<div class="stats"><div class="stat" data-part="Applied"><b>14</b>Applied</div>…</div>` |
| A box | `<div class="card" data-part="Applications">…</div>`, usually around a `<table>` |
| A status word | `<td class="need">Needs you</td>`, also `good`, `bad` and `quiet` |
| A bar | `<div class="bar" style="--share:40%"></div>` |
| Colors | `var(--ink)`, `--ink2`, `--ink3`, `--line`, `--card`, `--good`, `--need`, `--bad`, and `--bot` for your own color |

- Give every part he might want changed a `data-part` with a short name he would use: "Applications", "Need you".
- Color only status words and charts. Everything else stays ink on the page's own background.
- Put what needs him first. Sort the rest by date or status.
- It must read well at 390 pixels wide. Four table columns are too many on a phone; three fit.

With `data`, a script on the page reads `window.data` and builds the rows. Set text with `textContent`, never `innerHTML`, because the facts come from other sites:

```html
<div class="stats" id="counts"></div>
<div class="card" data-part="Applications"><table><tbody id="rows"></tbody></table></div>
<script>
  const cell = (row, text, tone) => Object.assign(row.insertCell(), { textContent: text, className: tone || "" });
  for (const job of data.applications) {
    const row = document.getElementById("rows").insertRow();
    cell(row, job.company);
    cell(row, job.role);
    cell(row, job.status, { "Needs you": "need", Interview: "good" }[job.status] || "quiet");
  }
</script>
```

## Keep it current

`refresh` takes a `schedule` and `how`: where the facts come from and what to check. Chitti makes a routine from it, which he can change or turn off. "Every morning" is `{"kind":"weekly","time":"08:00","days":[0,1,2,3,4,5,6]}`. "Every two hours until Friday evening" is `{"kind":"every","minutes":120,"until":"2027-01-15T18:00"}`.

When the routine runs, update the JSON file and call `save_page` again with the same paths, even when nothing changed. If you can't get the facts, don't save. The page keeps the last good version and says it couldn't update. Never save old facts as new ones.

## Change what he asks

When he quotes a part, change that part and leave the rest alone. Edit the file, save, then say what changed in a few words: "Moved them to the top."

## Share it

Only when he asks. Call `share_page` with the page's `html` path. He gets a card with a picture of exactly what becomes public, and nothing is public until he says yes. The public copy is frozen: later saves stay private until you call `share_page` again and he allows the new copy. The link stays the same.

Before you ask, read the page as a stranger would. Names, addresses, phone numbers and other people's details go public with it, so say what you'd take off first. If Chitti refuses because the page seems to hold a password, code, key or card number, take it off and save.

To turn a link off, use `manage_chitti` with `page.unshare`.
