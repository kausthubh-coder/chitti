# CSC 230 homework

CSC 230-002. Homeworks are multi-file C programs with a Makefile, submitted by pushing to his repo and graded by tests plus a style review. Due 11:59 PM Eastern; read the late policy on the Moodle page.

## Where things are

| What         | Where                                                                        |
| ------------ | ---------------------------------------------------------------------------- |
| Instructions | https://dbsturgi.github.io/csc230/hw/hwN/hwN.html                            |
| Starter      | `starterN.tgz` linked from the Moodle homework page                          |
| Repo         | `ncstate-csc-coursework/csc230-f26-kvnandim`, folder `hwN/`, branch `main`   |
| Jenkins      | https://csc230-jenk.csc.ncsu.edu/job/hwN-kvnandim/ (also linked from Moodle) |
| Style guide  | linked from the instructions page                                            |

## Before you start

Read the grader feedback on his earlier homeworks in Moodle (the downloadable feedback PDF) and add each deduction to `notes.md` as a checkbox. HW2 lost 3.5 points for missing `@param`/`@return` tags on functions and missing `@author` tags on files.

## Do

- Unpack the starter into `hwN/` and keep the supplied test drivers, fixtures and `stest.sh` unchanged, apart from enabling every unit test the instructions say to enable.
- Implement the required files and the exact function interfaces the instructions name.
- Makefile with separate compile and link rules and correct header dependencies, so editing one file rebuilds only what depends on it; a `clean` target.
- Every file has an `@author` comment; every function has a comment with `@param` and `@return`. Named constants instead of magic numbers. Unix line endings.

## Prove

- `make` with `-Wall -std=c99 -g`: zero warnings.
- Every unit test passes; the unmodified `stest.sh` passes every system test.
- Check error handling and every exit status the instructions list, and selective rebuilds (touch one file, run `make`, confirm only its dependents rebuild).
- Where an independent reference exists, compare against it (HW3's AES output was checked against OpenSSL).
- Close every file you open; check with the sanitizer build.

## Submit

Approval cards for `git add` of the exact files plus the commit, then the push, then starting the Jenkins build. Stage only the homework's files; list them in the card. Afterwards read the Jenkins console: SUCCESS on the exact commit, all tests passing, and any style warnings to fix.

## Record

`remember` the topics (for example "CSC 230 HW3: bitwise XOR, masks and shifts, finite-field multiplication, column-major arrays, binary file I/O, Makefile dependencies").
