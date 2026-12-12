# Generation

This area covers what Generate builds (designed planets, mazes, and picture and text stencils), how its recipes reproduce a map, how a painted region, the map rules and the regional load bound it, how undo, cancel and Clear take it back, and what Smart Build's actions do.

## Generate

- **GEN-01** Generate offers four kinds: Planet designs a whole planet, Maze lays a walled maze, Letter writes text in terrain or objects, and Picture lays an image in terrain or objects.
- **GEN-02** Each recipe card shows a picture of exactly the map that clicking it produces, and building card pictures, drawing a new batch or rerolling never changes the map being edited.
- **GEN-03** Generating with the same seed and settings on the same planet and catalog produces the same map every time, whether it is built in the background or on the page. A Smart Build action with the same seed and settings builds the same result.
- **GEN-04** A share code of a whole-planet generation carries its seed and settings, so the planet can be regenerated from it; a whole-planet Picture or Letter run records its seed and layer ceiling the same way, while a region-scoped run, a Letter laid by brush and an undone generation carry no recipe.

## Regions, rules and landmarks

- **GEN-05** With a region painted on Generate's scope screen, a generation changes only cells inside the region and leaves everything outside it exactly as it was, and the region stays painted after the run, until the user clears it or another map is opened. The map shows it while Generate is open, and painting the assistant's region or a blueprint's frame leaves it as it was. A planet is still designed as a whole, so a small region may receive no change.
- **GEN-06** Every generated map, on built-in and custom planets alike, satisfies every map rule, and generation never builds over the landmark or paints the ground under it. Source: the game.
- **GEN-24** Picture, Letter, Maze and Smart Build never place an item of the build-menu tabs (EDIT-83), and Planet places such items only as furniture (GEN-25); anywhere else such an item stands on a map only where it was placed by hand or by the assistant.
- **GEN-25** Planet furnishes the places it designs with build-menu items. Every piece obeys the map rules, stands off the streets, every door's path and the ends of every ramp and bridge, and furniture takes at most 30% of any region's load limit; no piece is an item whose load is unknown, since the map's load would leave it out. Source: the game's Vignettes and Blueprints; owner request 2026-12-01.
- **GEN-26** Each themed block whose kind is furnished takes one whole place in its lot that opens to its street and reads as what the block is, such as a cafe terrace of tables and chairs, a row of picnic rugs, seats facing out at a lookout, benches facing a fountain in a park, a row of market stalls, a reading room of desks, tea tables before pavilions, seats round a fire, swings, sun loungers under parasols, arches, workbenches or rows of planters. A block draws one of the kinds of place its theme offers and, where its lot cannot carry that kind whole, lays another of them. The place stands toward the middle of the block's street side, or wherever else its lot still carries it whole where water or a terrace edge has taken that ground. Source: owner request 2026-12-01; owner choices 2026-12-02; owner request 2026-12-07.
- **GEN-27** A place is one kind of set repeated at one spacing, or laid once where a piece of it is larger than a table, and is mirror-symmetric about the line through its middle and its open side; each set's seats face the piece it is built round, touching it or half a cell off, or face out of its open side. Its pieces come from one series of the game where the series has them, and from pieces of no series where it does not. Source: the game's Vignettes and Blueprints; owner choices 2026-12-02.
- **GEN-28** A place is framed by matching planters at its corners and by a row of the planting round it along its back and sides, with its way in open, and a smaller place whose frame stands whole is laid before a larger one whose frame water or a bed would break. A place that cannot stand whole is laid smaller, down to one set, or left out, so no place loses one piece of a mirrored pair. Source: owner choices 2026-12-02.
- **GEN-29** A house takes a furnished corner beside it, such as seats at a table, a swing or a desk, opening the way its door does with no path between them, only where one of its sides can carry the whole corner; the houses of one district take the kind drawn for it wherever a side carries it, and another kind where it does not. Source: owner request 2026-12-01; owner request 2026-12-07.
- **GEN-30** Both kerbs of the main roads and the edge of the plaza are lined at a regular spacing with pairs of benches facing the street between two lamps, each kerb the mirror of the one across the street, and every other street is lit by lamps on its kerbs at a regular spacing. A place or a house's corner lays no lamp of its own. Source: owner approval 2026-12-02.
- **GEN-31** Two sets that stand close together one behind the other share their mirror line, and sets whose mirror lines differ stand clearly apart. Source: owner review 2026-12-02.
- **GEN-07** A generated maze can be entered from outside and reaches every passage, and it leaves exactly one route between its way in and its destination, with no way around the maze.

## Undo, cancel and Clear

- **GEN-08** Each generation is one undo step: undoing it restores the map and the recipe that stood before, and redo puts the run back. Each recipe card clicked is its own undo step. While a maze run stands, moving one of its ends lays it again as one more step; once that run is undone or another map is opened, moving an end lays nothing until a card is clicked.
- **GEN-09** A generation cancelled before it lands, including by closing the shelf, by Undo or Redo, which then take back nothing else and whose buttons both stand available while it lands, or by opening another map, leaves the map, its undo history and the previous generation untouched.
- **GEN-10** Clear generated removes generated content, Smart Build results included, within the scope of the last run generated since the map was opened, which is the whole planet when no region was painted for that run, and keeps the landmark and everything the user placed or painted by hand. It is one undo step, and undoing it gives the recipe back.
- **GEN-11** A map that was just opened, loaded or imported has no last run, whatever generated content it holds: until Generate runs on it again, Clear generated removes nothing and adds no undo step. The same holds once the only run since the map was opened is undone. Source: owner decision 2026-12-11.

## Pictures and text

- **GEN-12** A Picture or Letter is never resized to fit the regional load: when load is short, it keeps its size, position and materials and places objects more sparsely, keeping its outline, corners and fine details first.
- **GEN-13** When the smallest readable version of a Picture or Letter cannot fit the regional load, the run is refused with a notice, and the map, its undo history and the previous generation stay unchanged.
- **GEN-14** A Letter too long for its region says so on its card and generates nothing; the same word builds once the region has room for it. Where a character's joints or gaps are thinner than a cell, a Letter joins the stroke its cells would part, parts the strokes they would join and reopens the opening they would close or fill, wherever that restores the character's separate pieces and enclosed openings as the font draws them.
- **GEN-15** Letter counts characters as the reader sees them, so an emoji sequence or an accented letter is one character, and pressing Enter while an input method is still composing does not start a run.
- **GEN-16** After a Picture or Letter run the editor says when the run was refused, laid nothing, was made sparser or left cells out, and why; it says nothing when the result was laid whole.
- **GEN-23** Letter and Picture lay their content with its top toward the map direction chosen, north by default; the choice shows four arrows, each pointing where its direction lies on screen in the current view, and the whole content turns with it, the pieces that can turn and road prints included, a word fitting the region along the direction it runs. A run with no direction chosen lays exactly as before. Source: owner request 2026-11-03.

## Smart Build

- **GEN-17** Each Smart Build action is one undo step, and holding a planting spray down is one undo step for the whole hold; adjusting a river or a drawn road afterwards adds its own undo step.
- **GEN-18** Smart Build previews show exactly the cells an action would change and what it would replace, without writing anything to the map. Rivers and drawn roads preview while dragging, build only on release, and Escape cancels them before release.
- **GEN-19** A Smart Build planting keeps every plant that fits when others are refused, while a river or a drawn road lands whole or not at all.
- **GEN-20** With a region painted, Smart Build changes only cells inside it, a planting included down to every footprint it lays, and no Smart Build action paints a locked layer.
- **GEN-21** A Smart Build action that finds nothing to build, or fails, leaves the map unchanged, adds no undo step and says why, and the next action works normally.

## Background work

- **GEN-22** If background workers cannot start or stop working, Generate, its card pictures and Smart Build keep working on the page itself, and a single failed background job is answered on the page without stopping later ones.
