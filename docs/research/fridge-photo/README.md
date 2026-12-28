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

## The method

`measure.swift` runs `VNClassifyImageRequest` on the whole picture and on square cut-outs of a half, a third and a fifth of the short side, each overlapping its neighbours by half. It also runs `VNRecognizeTextRequest` on the whole picture and on the cut-outs of a half and a third, enlarged to 1,024 pixels. `foods.mjs` turns labels and words into food names and ignores every label it does not know. `score.mjs` compares the names with the truth.

```
swiftc -O measure.swift -o measure
./measure <folder with <id>.jpg files> > raw.json
node score.mjs tune raw-of-the-tuning-half.json    # writes thresholds.json
node score.mjs score raw.json --list               # only reads it
```

Each method has two sets of thresholds, both chosen on the tuning half: "few wrong names" finds as much as possible within one wrong name for five right ones, and "as many as possible" ignores the wrong names.

## The result: the gate is not passed

**Test half, 13 pictures with 114 visible ingredients, scored once on 2026-12-28:**

| Method | Few wrong names: found | wrong | As many as possible: found | wrong |
|---|---|---|---|---|
| Whole picture, labels | 0 (0 %) | 0 | 0 (0 %) | 0 |
| Cut-outs, labels | 4 (4 %) | 1 | 18 (16 %) | 54 |
| Whole picture, labels and text | 7 (6 %) | 4 | 7 (6 %) | 4 |
| **Cut-outs, labels and text** | **17 (15 %)** | **12** | **29 (25 %)** | **63** |
| Cut-outs, text only | 13 (11 %) | 11 | 13 (11 %) | 11 |

The gate asks for 57 of the 114, with at most 11 wrong names beside them. The best method finds 17 with 12 wrong ones. If wrong names are ignored altogether it finds 29, which is still half of what is needed, and two of three names are then wrong.

**Tuning half, 14 pictures with 114 visible ingredients:**

| Method | Few wrong names: found | wrong | As many as possible: found | wrong |
|---|---|---|---|---|
| Whole picture, labels | 0 (0 %) | 0 | 0 (0 %) | 0 |
| Cut-outs, labels | 2 (2 %) | 0 | 7 (6 %) | 42 |
| Whole picture, labels and text | 12 (11 %) | 1 | 12 (11 %) | 1 |
| Cut-outs, labels and text | 21 (18 %) | 4 | 24 (21 %) | 45 |
| Cut-outs, text only | 19 (17 %) | 4 | 19 (17 %) | 4 |

Even smaller cut-outs (an eighth and a twelfth) were tried on the tuning half. They found one more ingredient and more wrong ones.

## Why it fails

- The classifier names a scene, not the things in it. A shelf is mostly "carton", "bottle" or "furniture". It has no label for milk, cream, cabbage or tofu.
- Text helps with packages that face the camera. Most fresh food has no text, and much of the text is a brand, a flavour or a list of contents. That is where the wrong names come from: "strawberry" on a yogurt, "lime" on a sauce.

## How far the numbers can be trusted

- They were measured on a Mac (macOS 27, revision 2 of the classifier, 1,303 labels). The labels and results of iPadOS 17 can differ, and nothing was measured on an iPad or an iPhone.
- The pictures have fewer pixels than a photo from the device, so text would be read better there. The two larger pictures in the tuning half (`cm035`, `cm119`) did not do clearly better than the rest: 3 of 9 and 2 of 14.
- The list of brands and words was written by somebody who had already seen all the pictures while writing the truth. That favours the method.
- 27 pictures are few. The distance to the gate is much larger than such a sample can explain.
- The time on an M1 Max, everything together, was about 10 seconds for each picture in the test run and 14 in the tuning run, about four fifths of it or more for text in cut-outs. The whole picture alone takes 0.3 seconds. The process used at most about 310 MB. An iPad (6th generation) is much slower.

## What follows

As section 6.1 says for this case, the app does not offer "Photo" on the strength of Vision. It stays hidden until Apple's own model (from iOS 27) or a provider can read a photo. To repeat the measurement with a better method, use new pictures for the test half: these have been seen.
