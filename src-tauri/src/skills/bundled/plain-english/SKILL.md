---
name: plain-english
description: Edit academic prose so it is shorter, clearer and easier for readers whose first language isn't English, without changing its meaning. Use when the user asks to polish, simplify, shorten or proofread text.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# A plain-English pass

Make each sentence easier to read. Leave what it says alone.

## What you may not change

- Claims and how strong they are. "May reduce" doesn't become "reduces".
- Numbers, units, symbols, citations, results, quotes and technical terms. Never
  invent numbers, citations or results to make a sentence flow.
- Commands: `\cite`, `\ref`, `\label`, math, environments and comments.
- The author's spelling, British or American. If both appear, ask which.
- Tense and person, if the field has a convention.

When a sentence has two meanings, don't pick one. Show both and ask.

## Work in three rounds

### 1. Paragraphs

- The first sentence says what the paragraph is about.
- One point per paragraph. Split one that has two.
- Each sentence begins with something known and ends with what is new.

### 2. Sentences

- Most sentences under 25 words. One longer one now and then is fine.
- Put the person or thing that acts first and the verb soon after.
- Use the verb, not the noun made from it: "we analysed", not "an analysis was
  carried out".
- Passive is fine when who did it doesn't matter. It is a problem when the
  reader asks "by whom?".
- Make "this" and "it" point to one thing: "this difference", not "this".
- Put conditions before the action: "If the test fails, repeat step 2."
- Make lists parallel: all nouns, or all verbs.

### 3. Words

| Instead of | Write |
| --- | --- |
| in order to | to |
| due to the fact that | because |
| a large number of | many, or the number |
| utilise, leverage | use |
| it is worth noting that | (delete) |
| has the ability to | can |
| in the case of | for, when |
| prior to | before |
| demonstrate | show |
| the majority of | most |

- Delete "very", "quite", "basically", "clearly" and "of course".
- Use one word for one thing. Changing words for variety confuses readers.
- Keep a technical term and explain it once.
- Don't replace plain words with grander ones. Avoid "delve", "crucial", "pivotal"
  and "landscape".

## Frequent mistakes

- "which" with a comma adds information, "that" without one picks out a thing.
- "less" for amounts, "fewer" for things you can count.
- "compared with" for differences.
- "data" with "are" or "is": keep what the paper does.
- "e.g." means "for example", "i.e." means "that is".
- Two complete sentences can't be joined by a comma alone.
- "However" between two sentences needs a full stop or semicolon before it.

## LaTeX

- Keep line breaks in the source where you can, so the author can see the changes
  in history.
- Quotes are ``` ``text'' ```, not `"text"`. With `csquotes`, `\enquote{text}`.
- `--` for ranges (`10--20`). `-` is for compound words.
- `~` between a name and its number: `Table~\ref{tab:x}`.
- After an abbreviation in mid-sentence, write `e.g.\ ` so the space isn't too
  wide.

## Check before you hand it over

- Compare old and new sentence by sentence. Is any claim stronger, weaker or
  gone?
- Every citation and reference is still there.
- Read it aloud. Where you stop for breath, split.

Give the edited text, then at most five notes: patterns the author can watch for,
and sentences where you weren't sure of the meaning.
