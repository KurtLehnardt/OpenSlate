# Can Apple Vision read a photo of a fridge?

This is the measurement that section 6.1 of [recipe-ideas.md](../../specs/recipe-ideas.md) asks for before anything is built (issue #519). The gate:

> At least half of the visible ingredients found, and at most one wrong name for every five right ones.

## The pictures

`photos.json` lists 27 pictures of real and staged fridges, freezers and cupboards: title, author, licence and page. The pictures are not in this repository. All are CC BY or CC0, checked at the source page's own data (the oEmbed answer of Flickr, the file data of Wikimedia Commons) on 2026-12-28. None shows a person; in one a printed portrait was cut off.

A candidate was left out when its page no longer exists, when the fridge fills only a small part of the picture or is dark, or when fewer than three foods can be named by a person who looks at it.

Most pictures are 1,024 pixels long, because that is what the source offers. A photo from the device has more, so text on packages will be read better there than here. The three pictures from Wikimedia Commons were used with 1,920 pixels.

## The truth

`visible` and `unclear` were written by looking at each picture, enlarged where needed, **before any recognition was run on any of them**, and were pushed before the first run. The git history shows it.

- `visible`: an ingredient that a person can name in this picture. `a/b` means that either name is right.
- `unclear`: something that may be there but cannot be told for certain, and drinks and ready meals, which are not ingredients. Naming one of these counts neither as right nor as wrong.
- Every other name counts as wrong, also when the word is printed on a package: "tomato" from a ketchup bottle, or "mushroom" from a soup can.
- Two names for the same visible ingredient count once.

## The two halves

The list is sorted by its short name, and every second picture belongs to the test half: 14 pictures with 114 visible ingredients for tuning, 13 with 114 for the test. Labels, words and thresholds are chosen on the tuning half only. The test half is scored once, with everything fixed.
