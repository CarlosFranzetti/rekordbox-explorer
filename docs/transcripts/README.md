# Transcripts

The working conversation behind the 2026-12 releases, published at the owner's request: what was
asked, what the orchestrating assistant answered, the brief each helper agent was given, and what
each agent reported back.

| File | First owner message (UTC) | Last owner message (UTC) | Owner messages |
|---|---|---|---|
| [part-01.md](part-01.md) | 2026-09-01 19:49 | 2026-11-30 08:15 | 11 |
| [part-02.md](part-02.md) | 2026-11-30 08:15 | 2026-12-05 07:57 | 13 |
| [part-03.md](part-03.md) | 2026-12-05 07:58 | 2026-12-05 08:15 | 3 |
| [part-04.md](part-04.md) | 2026-12-05 08:22 | 2026-12-05 09:35 | 4 |

## What is here

- **Owner** — the project owner's messages, as typed (typos included).
- **Orchestrator** — the assistant's replies.
- **Brief to an agent** / **Agent reported back** — quoted blocks. A brief is the whole instruction
  an agent started from; it had no other context.

## What was removed

- Email addresses, session links and identifiers, and paths outside this repository.
- Model names and identifiers. Helper agents ran on three sizes of model; where the text named one
  it now reads `small-model`, `mid-model` or `large-model`. The owner's own words were left alone.
- Commit trailers.
- Screenshots the owner attached (they are noted, not reproduced).
- Every command the assistant ran and its output. This is the conversation, not the terminal log;
  `git log` is the record of what changed.

## What it is not

- Not complete. The session was summarised twice when it outgrew its memory; the conversation
  before the first summary, and anything said only inside a summary, is not here.
- Not a source of truth. Several things said here were later found wrong and corrected — a healthy
  library reported as "truncated", for one. `memorystate.md` is the decision record;
  where it and this transcript disagree, `memorystate.md` is right.
- Agent reports are the agents' own claims. What was independently checked is in
  `memorystate.md` and `docs/RELEASE-1.0.md`.
