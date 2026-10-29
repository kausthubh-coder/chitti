# CSC 217 lab

CSC 217-210, Software Development Fundamentals Lab, Java, in teams. Labs are due Tuesday 8:20 AM Eastern (ten minutes before lab). Teams rotate every few labs, each with its own repo.

## Where things are

| What         | Where                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Instructions | https://courses.csc.ncsu.edu/csc217/labs/NN-lab/ and its sub-pages                                                           |
| Repo         | `ncstate-csc-coursework/csc217-2026-fall-LR<team repo>`; read the current one from the lab page or his last lab's `notes.md` |
| Jenkins      | https://csc217-210-jenk.csc.ncsu.edu/job/LNN-<repo name>/                                                                    |

## Do

- Pull the team's `main` first. The README lists tasks, owners and internal deadlines at the top: do his tasks, and ask him before touching a teammate's.
- Follow the supplied UML, classes and test plan. Keep supplied code the instructions say to preserve.
- Gates: every non-UI, non-test class at least 80% line coverage (a page may ask more, like 100% for an FSM), student and staff tests passing, CheckStyle, PMD and SpotBugs clean, Javadoc regenerated.
- Local settings files the lab marks as ignored (like `registrar.properties`) stay out of git; tests read their values.

## Submit

Approval cards for the commit (say in the message which collaborative session it came from, as the course asks), the push, and the Jenkins build. Then read the build: SUCCESS on the exact commit, coverage and quality gates passed.

## Forms

Each lab has a collaboration check-in and sometimes a teaming check-in, due before the lab deadline. They are his answers about his team: fill them only from what he tells you, and approve before submitting.

## Record

`remember` the topics (for example "CSC 217 Lab 5: finite state machines, the State pattern, input validation tests").
