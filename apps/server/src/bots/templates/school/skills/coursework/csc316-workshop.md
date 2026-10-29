# CSC 316 workshop

CSC 316-002, Data Structures and Algorithms, Java. Each workshop has three parts, all on the Moodle course section and due Friday 11:55 PM Eastern, with a late window (read the exact times on each activity):
- **Prerequisites**: lesson pages with an attendance choice, short exercises and a review quiz per topic.
- **Coding**: Java in his workshop repo, graded by Jenkins.
- **Written**: a Moodle quiz.

## Where things are

| What                      | Where                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Instructions and starters | https://courses.csc.ncsu.edu/csc316/Workshops/workshopN/ (each task page, plus the conclusion page's checklist) |
| Moodle section            | https://moodle-courses2527.wolfware.ncsu.edu/course/section.php?id=368370                                       |
| Repo                      | `ncstate-csc-coursework/csc316-002-fall2026-W-023`, one repo for every workshop, branch `main`                  |
| Jenkins                   | https://csc316-100-jenk.csc.ncsu.edu/job/WN-002-kvnandim/ (needs the VPN)                                       |
| Gradescope                | https://www.gradescope.com/courses/1355247                                                                      |

## Prerequisites

- Each lesson asks how he attended (like `T14-InPerson` or `T14-Online`). Ask him per lesson; never pick for him.
- Open each lecture page so Moodle records the View requirement.
- Exercises and reviews are usually one attempt: use the Moodle quiz steps in SKILL.md for each. Work counting questions by hand and check them twice; a linear-probing count once lost a point by counting the final empty bucket.

## Coding

- Add the workshop's classes and their JUnit 5 tests under the packages the task pages name, from the official starters and the instructor's pseudocode. Earlier workshops' files stay unchanged; record their SHA-256 before you start and compare at the end.
- Keep the starter's instructor and textbook credits, and add his `@author` tag where the starter has a student placeholder.
- Regenerate the full project Javadoc HTML (the conclusion checklist asks for it).
- Tests: one scenario per test method with direct assertions. Jenkins's JUnit PMD gate rejects loops, conditionals and helper methods in test methods (`UnitTestMethodShouldNotBeComplex`), and then skips the staff tests, even when local PMD passes. This failed W3, W4, W5 and W6 once each.
- Jenkins also runs a test-strength gate that mutates the code. Assert the exact shape after every operation (the root and children after each rotation, insert and delete), not only sizes and lookups. W7's splay tests failed it until they checked each zig-zig and zig-zag shape and the root after deletes.
- Gates to meet locally before any commit: every test passes, 100% method and at least 80% line coverage on each new class, CheckStyle 0, PMD with only the course-required short names (`List`, `Map`, `Tree`), SpotBugs with nothing Scary or Scariest. Build with the jars the repo's `.classpath` and `lib/` name, and write the commands into `evidence/verify.sh`.
- Submit = commit and push to `main` (approval for each), then start the Jenkins build (approval), then read the build page: SUCCESS on the exact commit, student and staff test counts, every gate passed. Fix any failure with a small follow-up commit.

## Written

A Moodle quiz with the study-group question first (his answer has been "Working alone"; ask if unsure). Work each answer out and save the reasoning per question in `notes.md` so he can study from it, then follow the Moodle quiz steps in SKILL.md.

## Record

`remember` the data structures and algorithms the workshop used (for example "CSC 316 Workshop 8: hash maps, compression, resizing, linear probing, separate chaining, skip-list buckets"). Exam 2 is November 2.
