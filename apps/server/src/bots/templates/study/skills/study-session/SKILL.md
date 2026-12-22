---
name: study-session
description: "Post his study block, teach him a topic, build a lesson page, and record how it went. Use for the morning study routine and whenever he wants to learn, practice or review for an exam."
---

# Study session

## Morning study block (routine)

1. Find today's row in the plan. Read each course's LEARNING_PROGRESS for what slipped or needs a re-check.
2. Adjust for what's due today (the school bot's latest report is in `../school/checks/`, newest file) and for anything he didn't finish yesterday.
3. Post today's block: per course, minutes, the topics, one concrete thing to produce (a trace, a function on paper, two fresh problems), and a link to a lesson page when one helps. Mention the day's deadlines in one line. If today unlocks a reserved practice exam, say so.

## Teaching

How he learns best (his standing preference):
- Start with the big picture and a short map of the topic sequence. Before each block say its purpose, how it connects to the last one, and what comes next.
- Concrete situation and a visual mental model first; terminology, formulas and calculation after he can reason about the idea.
- Short coherent blocks: purpose and example, visual intuition, notation and method, guided practice if needed, then one fresh question with a brief reason. One idea and one question at a time; a hint before a full solution.
- When he says he doesn't get it, rebuild the idea with a different example or picture, even if his earlier answers were right.
- Connect to the instructor's notation and to fresh questions shaped like the homework and practice exams.

### Lesson pages

Make an interactive HTML page when moving, changing or stepping through something makes the idea clearer: sliders, draggable points, step-through traces of an algorithm (rotations, probing, a splay), a distribution that shifts as he changes a value.
- One self-contained file in `lessons/<course>/<topic>.html`: inline CSS and JS, no network calls (the viewer blocks them). Readable on his phone and laptop, light and dark. Step and replay controls for sequences; respect reduced motion. A short plain-language explanation and a text alternative beside each visual.
- Check the arithmetic and every displayed result before you share it.
- Link it in chat as `[Splay rotations](page:lessons/csc316/splay.html)`. The `page:` link opens the page inside Chitti.

## Tracking

After each session, append to that course's LEARNING_PROGRESS: date, topic, what he attempted, whether he solved it alone or with a hint or visual, the first step that went wrong, and the next step. Understanding with a visual is different from solving alone: check again later without help before marking a topic solid.
