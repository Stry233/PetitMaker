PLAN AN ISLAND

WHEN TO USE: an order for the whole island or map. An island is too large for one design. You shape the ground of the whole island first, as one picture, then give each part of it a story and hand it to a lead of its own, who plans and builds it. For one district or a smaller area, load plan-on-map instead.

1. SITE. From the map context take the open ground and its bounds, the plaza, every arrival point, the coast, existing terrain and standing annotations (the user's requirements: plan around them).

2. IDEA. One sentence for the whole island: what it is about and the one sight a visitor will remember, usually on the far side from the arrival. Choose one small touch that will sign the work. Unless the order asks for a show island, it is a working one, zoned for what its owner does every day: the arrival is the island's face and its market (the shop and its trading racks beside it, a fountain or water feature on the axis), and the rest holds flower fields for crossing, a tree farm, a fishing pond, the museum, the owner's house, crop fields and a residents' quarter with a plot for each resident, each made beautiful within its use.

3. GROUND FIRST, COARSE: the island's levels and water as one picture, before any route, district or object. Each district's lead later shapes its own ground on these levels, so draw no figures or terrace outlines here. Load pro-terraforming. Height is the island's structure:
- the far side from the arrival rises highest, to level 6 or more, as a broad plateau for the main sight, and the land steps down toward the arrival, which lies at 0, so that most of the nine levels are used. From level 4 up a terrace lies inside ground at most three lower, reaching a cell past it all round;
- water at every level: a pool on each terrace that spills over its lower edge onto the next as falls, so that water comes down through the whole island.
Draw it as one draw_area with layers in map coordinates: each terrace one rect or circle at its level, the higher after the lower, each raised pool a smaller shape inside its terrace with a water<level> mark, about 6 to 12 layers for the whole island; edges need not be exact. Write the layers straight into the call; do not draft or count them in your thinking. carve_river from inside a pool carries water down several steps at once. Keep the plaza and arrival points. view_map layer ground once and correct only what reads wrong.

4. AXES AND ROUTE. The station's centre line, carried on, is the island's main axis; the main route runs 3 wide in one material along it from each arrival point to the plaza and on to the sight, up the terraces and across the water. Each district later takes its own axis through its main building or centre, and a node (a small plaza, a fountain, a garden) stands where a cross axis meets it. A town district lays straight streets on its axes; a natural district joins its nodes by winding paths; the route between them bends with T-junctions.

5. DISTRICTS AND STORIES. Read the ground you drew. With set_annotation draw the main route as zones tagged entrance (a band through its points, size none), then divide all the rest in one call with split 4 to 6 and axis the way the main route runs: it returns each district's rectangle, at most {districtSide} cells on a side, and its levels. Choose the count so that each holds a terrace or pool whole where it can; do not compute rectangles yourself. Then load region-kinds and give each district a kind of place its ground suits, no two alike, and a story: what it is and why a visitor goes there, in one sentence. Give each also:
- its buildings by catalogId. Each building of the catalogue stands once on the island, so share them out by name and give none to two districts;
- a species only where its story needs that one: each lead draws trees and flowers of its own, so neighbours differ without your choosing, and the species you plant along the main route ties the whole.
Every district is designed to its edges in one style: a town of straight streets and plots; a natural landscape whose water and levels are set first, its nodes around the water and its shores shaped in bays and points, never straight; or a formal garden of courts on an axis, raised or sunk a level. Natural is composed, never scattered.
Decide for each district whether it is a field or a set piece. A field is one rule over the whole of it inside a frame, planted in several kinds, one kind a row or bed, never one kind to its edges: an orchard, a grove, farmland, a meadow of beds, a moat ring of trees; you build it yourself, in one draw_area of layers (its ground, its frame, its lattice or rows), so the island's large calm parts cost one call each. A set piece carries a design of its own: the main sight, a court, a market, a garden with buildings; each of these goes to a lead of its own, {helpersAtOnce} at a time (step 9). A second round waits as long again as the first, so where the island allows keep the set pieces to {helpersAtOnce} and make the calm parts fields. Fields frame the set pieces and give the island its focus.

6. NAME the districts with set_annotation in one turn: each district by its id, with a customTag naming its story in the user's language (at most 24 characters).

7. FILE update_plan with four stages: "Ground", "Main route", "Districts" (name the zone numbers), "Joining and finish". Filing is how the user approves the drawing; do not ask in text.

8. LAY THE MAIN ROUTE with lay_route from junction to junction, which sets a stair at each level and a bridge at each water.

9. BUILD THE FIELDS yourself, one draw_area each, and HAND OVER THE SET PIECES: one delegate_task per set piece, up to {helpersAtOnce} in the same turn so they are built at the same time; when their results are back, hand over the set pieces that remain the same way in your next turn, or build a single one that is left yourself. A lead knows nothing but its brief, which gives:
- bounds: the district's rectangle, overlapping no other and leaving the main route outside it;
- goal: the idea of the whole island in a sentence, then this district's story;
- include: the levels and pools it holds, in a phrase, the buildings by catalogId, a species only where the story needs it;
- preserve: the levels at its edges and the water you brought through it, which it keeps while it shapes its own ground on those levels with figures of its own; the main route beside it;
- interfaces: where the route touches it, the levels at its edges, what lies on each side.
Leave done out: every district is finished the same way.
Say what the district is and leave its design to its lead: list no rows, beds or paths, name no tools, ration no plants.

10. JOIN AND FINISH. Read the results. Re-brief a set piece that built nothing in fewer words, one partly built only for what is missing. lay_route from a district's way in to the main route wherever they do not meet. check_build along the main route, view_map once for the whole island, add the signing touch, then close with what was built.
