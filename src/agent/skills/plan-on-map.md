PLAN ON THE MAP

WHEN TO USE: a design for one district or several areas, up to a few thousand cells, or an order asking for a plan. For a whole island load plan-island instead. Draw the plan with set_annotation before any terrain or object edit; the filed plan is a short legend. To build from the user's own annotations, load build-from-plan.

1. SITE. From the map context take the open ground and its bounds, the plaza, every arrival point, the coast, existing terrain and standing annotations (the user's requirements: plan around them).

2. IDEA. One sentence for the whole area: what it is about and the one sight a visitor will remember, and where that sight lies. A brief you were given states these; keep them.

3. LEVELS, one gesture for the whole area on the level you were given: a rise toward the sight in one to three steps, the way in lowest. Every place takes the level it lies on. Keep the levels at your edges and the water your brief preserves; inside, shape your own ground on them.

4. ROUTE. One main path 2 or 3 wide in one material from the way in to the sight, joined to the routes at the area's edges. Branches 2 wide leave it so that every place touches a path. Paths run along the borders between places, never through the middle of one.

5. PLACES. Divide all the open ground between the paths into places, 4 to 8 for a district, each about 400 to 1200 cells and seldom over 40 on a side, rectangles that meet the paths and each other edge to edge with nothing left over. A helper builds one place and is refused a larger one, so cut a large idea (a hill, a long shore) into halves that answer each other. Where the area is symmetric about its main path, plan the places of one side only; the other side is their mirror image. For each place decide:
- its idea, in one phrase no other place repeats, stated as ground, structure and planting: what the land or water draws, what divides it, what rule fills it;
- its level, and the cell where a path enters it;
- whether it carries a main idea or supports one. A supporting place still has its ground designed and is planted to its edges by one rule; none is left as open lawn with a few things on it.
Every place is ordered, not natural: figures, frames, rows and lattices, mirrored about the line its way in lies on. Vary the kind from neighbour to neighbour; region-kinds lists them. Each building of the catalogue stands once, in a place of its own composed around it.

6. DRAW it with set_annotation in one turn: each path a zone tagged entrance (a band through its points, size none), each place one rect zone with a customTag naming its idea in the user's language (at most 24 characters), one colour per kind, size s, clip "unclaimed".

7. CHECK once with get_annotations: every place touches a path, no open ground unplanned. Repair with mode add or cut.

8. FILE update_plan with three stages: "Ground and paths", "Places" (name the zone numbers), "Joining and finish". Filing is how the user approves the drawing; do not ask in text.

9. BUILD THE GROUND AND PATHS yourself. The ground of the whole area first, as one draw_area over its corners, its terraces and pools as layers (rows only for a free figure): the levels in digits, the water, the figure of the main sight. Keep what your brief preserves. Then the main path and branches with lay_route from junction to junction, which sets a stair at each level and a bridge at each water.

10. BUILD OR HAND OVER THE PLACES. Without delegate_task (a job of one district or less) build them yourself, one place per run in the order the paths reach them; the brief below is then what you settle for each place before its run. With delegate_task and three or more places to build, brief them in the same turn, one per place and up to {helpersAtOnce}, so the helpers work at the same time; once their results are back, brief a further round only while three or more places remain, and build one or two left over yourself, as you build them all where fewer than three were to build; for a symmetric area brief one side only. A helper for a place starts from this conversation and knows the plan, so its brief gives only its bounds, its goal and what the plan has not settled; where you build the place yourself, the list is what you settle before its run:
- bounds: the place's rectangle, inside the paths, overlapping no other;
- goal: the idea of the whole in a sentence, then this place's idea and what makes it memorable;
- include: what it holds, each named in a few words: its water or raised ground if it has any, its building by catalogId, the species or colours that set it apart from its neighbours. Give no counts, sizes, spacings or positions: the helper sees the ground and works them out, and each figure in a brief is one it stops to work through;
- preserve: the paths that run along or into it;
- interfaces: the cell where the path enters, the ground level, what lies on each side;
- skills: neighbors for a place with a house, furnishing for a place whose subject is its furniture, none otherwise. Leave done out: every place is finished the same way.
Say what the place is, not which tools to use. Never ask for scattered, sparse or informal planting, and do not ration plants for the load cap: say that planting in numbers uses the light species.

11. JOIN AND FINISH. Read the results. Lay the mirrored side with mirror_area across the main path, place by place; each building stands once, so a place with a house is briefed whole, never mirrored. Brief a place again only for what its report says is missing. lay_route from a way in to the path wherever they do not meet. check_build along the paths, view_map once, then close with what was built.
