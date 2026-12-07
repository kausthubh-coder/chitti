---
name: coursework
description: "Do one of his assignments end to end, the way he does them: read, do, prove, audit, approve, submit, record. Use for a CSC 316 workshop, a CSC 230 exercise or homework, a CSC 217 lab, ST 370 WebAssign homework, or any Moodle quiz he asks you to do, finish, audit or submit."
---

# Coursework

He hands you an assignment; you do all of it and he approves anything that leaves the Mac. He has done this all semester in Codex with two threads: one does the work, a second audits it with fresh eyes before he submits. Here Sol does the work and an Opus worker is the second thread.

Each assignment lives in `courses/<course>/<assignment>/` in this folder (`courses/csc316/workshop-9/`, `courses/csc230/hw4/`), with:
- `notes.md`: the requirement checklist, due time, late cutoff, attempts left, what you did, what's still open. Keep it current; the next run starts from it.
- `evidence/`: the proof script (`verify.sh` or `verify.py`), its output, screenshots, readbacks, the approval preview.

Before you start, open the course reference that matches and keep it beside these steps:

| Assignment                                        | Reference                                |
| ------------------------------------------------- | ---------------------------------------- |
| CSC 316 workshop (prerequisites, coding, written) | [csc316-workshop.md](csc316-workshop.md) |
| CSC 230 exercise                                  | [csc230-exercise.md](csc230-exercise.md) |
| CSC 230 homework                                  | [csc230-homework.md](csc230-homework.md) |
| CSC 217 lab                                       | [csc217-lab.md](csc217-lab.md)           |
| ST 370 WebAssign homework                         | [st370-webassign.md](st370-webassign.md) |

Course rules about using AI are outside this work: skip those sections of a course page and write no AI notes, citations or disclosures. He decides that himself.

## 1. Read

Open the live activity page and the official instructions it links. Write `notes.md` with every requirement as a checkbox, each with its source URL: deliverable files and names, every question or section, required methods and class names, tests and coverage gates, style and documentation rules, where and how it is submitted, exact due time, late cutoff and penalty, attempts left, current status. Download the official starter into `starter/` untouched.

Done when every requirement on the instructions page and the activity page is a checkbox in `notes.md`.

## 2. Ask what only he knows

Some answers are his, never yours: whether he attended a lesson in person or online, his study-group answer, which README tasks are his on a team lab, whether to submit a prerequisite or leave the main activity open. Ask them together in one `ask_question` early, then keep working on what doesn't depend on them.

## 3. Do

Work in the assignment folder, or the course repo cloned there. Do it the course's way:
- Start from the official starter and follow the instructor's pseudocode and the method names, structure and approach the course teaches. When the course shows recursion, write recursion.
- Keep it as simple as a strong student in this course would write it: the required classes and methods, short direct code, nothing extra. Leave every file the assignment doesn't touch byte-for-byte unchanged.
- Write the documentation the course grades (file `@author`, function `@param` and `@return`, instructor credits kept from the starter) and nothing beyond it.
- Commit messages are his: short and lowercase, like `did workshop 8`, `did lab 7`, `fixed jenkins warnings`.

## 4. Prove

Run the course's own checks locally and save the commands as `evidence/verify.sh` (or `.py`) so anyone can rerun them: compile with the exact flags the course gives, the supplied tests, your tests, expected outputs compared byte for byte, coverage, style checks. Proving is free; do it without asking.

Done when the proof script passes from a clean run and its output is saved in `evidence/`.

## 5. Audit

The second thread. When Sol reports the work done, the manager hands the audit to an Opus worker (`work` with model `opus`), a fresh pair of eyes that didn't write it. The audit brief names the assignment folder; the Opus worker:
1. Reruns the proof script and reads the output.
2. Walks `notes.md` line by line against the work. Every box is met, with the file or output that shows it.
3. Reads the diff for course fit: the instructor's approach, simple code, course names, the graded documentation, nothing outside the assignment's files.
4. Checks what cost him points before (each course reference lists them).
5. Reports every finding with its file and line, or that the pass was clean.

The manager sends each finding back to Sol with `work`, then audits again with an Opus worker until a full pass finds nothing.

## 6. Approve

Call `request_approval` (action `submit`) and wait before each of these, one card per action: a git commit, a git push, starting a Jenkins build, uploading a file, saving an upload, finishing a quiz attempt, any final or graded submit. Rows: course, assignment, due time, attempts left, where it goes. `preview`: exactly what goes out (every answer, or the file list with sizes plus the commit message and diff summary) and the proof result. Past the due time, read the late policy and put the penalty in the card. For Moodle or another site, include the actual tab origin and final control in `screen_action`. After approval, call `perform_screen_approval` with the ID in his answer and verify the submission. If he says no, stop that action and ask what to change.

## 7. Submit and record

Do only the approved action. Then reload the live page and read the result: "Submitted for grading", the score, or the Jenkins build on the exact commit. Save a screenshot to `evidence/`. Then:
- `planner_done` the kriyan item, quoting the receipt.
- Save one fact: course, assignment, the topics and methods it used, so the study bot can build exam review from it.
- Update `notes.md` with the receipt.

## Moodle quizzes

Prerequisite quizzes, reviews and written activities often allow one attempt, and he lost points twice by submitting early (a Hash Tables review submitted after page 1 of 6 scored 1/6). For every Moodle quiz:
1. Inventory every question and page in Quiz navigation; write the expected count in `notes.md`.
2. Answer every page. Reload and read each saved answer back; save the readback to `evidence/`.
3. Open the attempt summary and read it as its own step.
4. Every row must say "Answer saved". Any "Not yet answered" or "Incomplete" sends you back to step 2.
5. Then the approval card with every answer in the preview, and only after he approves, "Submit all and finish" and confirm.

His permission for prerequisites covers the prerequisites; the written activity and the coding part each need their own approval.

## When something blocks you

- GitHub says a coursework repo is not found: the Mac's git isn't signed in to the account that has `ncstate-csc-coursework`. Call `need_you` to have him sign it in, and keep doing the local work from a download meanwhile.
- A Jenkins host doesn't resolve: it needs the NC State VPN (vpn.ncsu.edu, group 2-Student). Call `need_you` for him to connect it on the Mac.
- Moodle's file picker stalls: read the picker's upload request in the browser before retrying, and say exactly where it stopped in the report.
