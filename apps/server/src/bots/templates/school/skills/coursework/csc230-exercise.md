# CSC 230 exercise

CSC 230-002, C and Software Tools. Exercises are small C programs (sometimes a Moodle quiz), one per lecture, due 11:59 PM Eastern. The course takes no late exercises, so finish before the due time.

## Where things are

| What                             | Where                                                          |
| -------------------------------- | -------------------------------------------------------------- |
| Prompt                           | https://dbsturgi.github.io/csc230/ex/exerciseNN/exerciseNN.pdf |
| Starter and expected outputs     | https://dbsturgi.github.io/csc230/ex/exerciseNN/index.html     |
| Lecture slides the exercise uses | https://dbsturgi.github.io/csc230/slides/                      |
| Submission                       | the Moodle assignment `exercise_NN`, one file upload           |

## Do

- Fill in the official starter. Keep the instructor's program flow, formulas and output format exactly; add his `@author` header and named constants for limits.
- Unix line endings (LF).

## Prove

- Compile with the exact command in the prompt (for example `gcc -D_GNU_SOURCE -Wall -std=c99 gps.c -o gps -lm`): zero warnings.
- Run every supplied input and compare with the expected output byte for byte (`cmp` or `diff`, never by eye).
- Add your own boundary cases from the prompt's limits (empty input, maximum sizes, the last valid value).
- Build again with `-fsanitize=address,undefined -g` and rerun every case; clang here has no valgrind.
- Record the file's size and SHA-256 in `evidence/`.

## Submit

Two actions, each with its own approval card: upload the file, then click "Save changes" (on these assignments saving is the submission). After the upload, download the draft back from Moodle and confirm its SHA-256 matches the tested file before asking for the second approval. Then reload and read "Submitted for grading".

## Record

`remember` the C topics it used (for example "CSC 230 Exercise 15: structs, dynamic arrays of structs, qsort with a comparator, file input"). Exam 2 is November 3.
