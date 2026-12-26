# Changelog

All notable changes to PetitMaker are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.6.1657] - 2026-12-25

### Fixed

- Fixed large maps using too much memory, which slowed the page down and could make the browser close it when opening a map or switching between the 2D and 3D views.
- Fixed importing a map from a Share Image using so much memory that the browser could close the page.
- Fixed the yellow dashed box in the card shown when dragging a map or blueprint file over the page being off-centre and cut off on the right.

## [2.6.1578] - 2026-12-25

### Added

- Added a list of maps to the Change a planet window, so several maps can be kept and managed at once. On supported browsers, every map saved in this browser is listed there and can be opened, renamed, duplicated or deleted at any time.
- Added two preset maps to the Change a planet window. Opening one gives a copy of it to edit as a new map.
- Added the assistant conversation to map files. With Assistant conversation turned on in Keep working, an exported map file carries the map's assistant conversation, which continues after the file is imported in another browser or on another device.
- Added the assistant conversation to shared maps. With Assistant conversation turned on in For a friend, Share Images and map links carry the orders sent to the assistant and each job's summary, which appear in the assistant panel when the map is opened.
- Added pictures to assistant orders. Each order can carry up to four pictures, either picture files or the current view of the map.
- Added map links to the TapTap edition. In TapTap's desktop client and Android app a map link can be copied; opening it in a browser shows the map on the PetitMaker site, where it can be saved.
- Added exporting to TapTap's desktop client. The client cannot save files, so maps are exported through Copy map link and Copy picture.
- Added a lens to the 3D Play camera. As in the Photo camera, the zoom buttons, the mouse wheel or a pinch adjust it.
- Added a touch gesture that tilts the 3D view. Two fingers placed side by side on the map and slid up or down together tilt the view; two fingers one above the other move the map forward and back.
- Added rotating the map with the trackpad in Safari, in both the 2D and 3D views.
- Added file exchange with external agents. With the player's approval, a paired external agent can export the current map, whole or in part, as a map file or a Share Image, store the map in a map file or a Share Image in the list of maps, export blueprints and add blueprints to the blueprint library. An external agent running in file mode can also send the map it is editing to the open tab.

### Changed

- Share Images have a much larger capacity and can export larger maps. Before, maps with much content could not be exported as a Share Image.
- Map files and blueprint files can now be up to 56 MB, up from 32 MB.
- In the 3D view, the models of the twelve houses, the Omni-Gallery and Glenn's Goods were remade as they look in the game now, at the game's size and position; the icons of the houses and Glenn's Goods were updated with them.
- On supported browsers, creating or importing a map keeps the map that was open in the list of maps in the Change a planet window. Before, the new map replaced it.
- Choosing Start fresh in Welcome back keeps the earlier map in the list of maps. Before, the next saved map replaced it.
- Blueprints in the blueprint library no longer share names. An imported blueprint whose name is already in use gets a number after its name, and a blueprint cannot be renamed to another blueprint's name.
- Exported files of a map with a title are named after the title. Before, they were named after the planet or the export time.
- The Allow importing the map from the picture switch was removed from For a friend. Every Share Image can be imported into PetitMaker, and Plain Images cannot.
- Show source badge moved from For a friend to Appearance.
- Keep working offers only the options a map file can hold: Edit history and Assistant conversation.
- PetitMaker checks the map before exporting a map file or copying a map link; a map that needs changes cannot be exported, and the window says why.
- The Change a planet window always shows Export first when creating a map. Before, it showed only when the current map had content not yet exported.
- Planet previews in the Change a planet window show the planet's size instead of its name.
- Exported map files include the map's title and description by default. Before, they did not.
- The browser tab's title is the current map's title, so tabs holding different maps can be told apart.
- After the page closes unexpectedly, the editor starts in the 2D view next time and waits for the player to choose Resume session or Start fresh in Welcome back. Before, the prompt opened the saved map by itself after twelve seconds.
- After the page closes unexpectedly twice in a row, the editor starts on a new map next time; the earlier map is kept in the list of maps and can be downloaded from there.
- On phones, maps with 2,000 or more items take time to load each time the view switches between 2D and 3D. Before, switching again after the first 3D view was immediate.
- Measurements and the sizes of zones and region frames are drawn as dotted lines with the count in the middle, at a label size that does not change with zoom, so they read more clearly.
- In the Keyboard Shortcuts window, clicking a key with no command opens a search to give that key a command. Before, clicking such a key did nothing.
- In the Keyboard Shortcuts window, giving a command a key that another command uses swaps the two commands' keys. Before, the other command lost its key.
- On supported browsers, the keyboard pictures in the Keyboard Shortcuts window and in Settings follow the system keyboard layout.
- In Save and share for blueprints, each picture now holds the number of blueprints chosen in Blueprints per image. Before, a picture could hold fewer.
- The image compression note was removed from For a friend for blueprints.
- Mark a region moved into the Add menu of the assistant's input field. Before, it was a separate button beside Send.
- Every item of the map's context menu has an icon, matching the long-press menu on touch screens.
- Notices with buttons appear on a bar at the bottom of the window, such as the notice that the map was not saved automatically.
- The TapTap edition keeps API keys only while the page is open, so they must be entered again next time.

### Fixed

- Fixed two open tabs overwriting each other's saved map.
- Fixed the page not responding for a long time when opening a map that needs repair.
- Fixed map files saved before 2.4 failing to import when the file name no longer ended in .json.
- Fixed some Share Images failing to import or being reported as badly damaged, including images compressed by chat apps.
- Fixed exported pictures of large maps at Native size coming out blank on some computers.
- Fixed blank blueprint pictures being exported without any notice.
- Fixed Share Images being exported without a PetitGlyph when it could not be built.
- Fixed large blocks in Annotations taking PetitGlyph space and reducing how much map a Share Image can hold.
- Fixed a Share Image exported without text carrying the title and description in its PetitGlyph.
- Fixed Excel Terrain workbooks exported from planet maps in My planets failing to import.
- Fixed exports in TapTap and other apps' built-in browsers reporting a saved file when none was saved.
- Fixed the illustration chosen in Art style carrying over to the next map.
- Fixed houses, Glenn's Goods and the Omni-Gallery needing a gap of one cell between them.
- Fixed decorations not fitting on the twenty pieces of furniture that work as tables in the game.
- Fixed houses needing extra flat ground in front of their doors.
- Fixed Edge Cut and Auto Trim cutting roads differently from the game.
- Fixed the grass along planet shores being half a cell narrower than in the game.
- Fixed furniture, ornaments and fences not spanning grass and sand.
- Fixed eight cells on Taffeh's shore that cannot be built on in the game being buildable in PetitMaker.
- Fixed Excel Terrain numbering coast cells where no terrain block can be placed.
- Fixed map files with unknown items importing without a notice.
- Fixed the Roads brush preview drawing extra edges.
- Fixed pasting thousands of items from another tab doing nothing.
- Fixed the map view moving when other shortcuts are pressed.
- Fixed the pointer in Help's demonstrations pointing above its target.
- Fixed scroll bars flickering and content jumping when the window is resized.
- Fixed the external agent connection dropping after the tab sat in the background or the computer slept.

## [2.5.882] - 2026-12-16

### Fixed

- Fixed Save and share on a phone closing with "This part of the interface cannot be shown right now." when Excel Terrain was chosen. Where a whole map's terrain picture is larger than a phone browser can hold, its preview and exported image are now scaled down to fit.

## [2.5.860] - 2026-12-16

### Added

- Added three cameras to the 3D view: Photo camera views from eye height, Play camera follows a character, and Build camera looks down from high above. A new button in the view controls on the right cycles through them. In Photo camera and Play camera, you can walk across the map and teleport to a spot you point at.
- Added a Crops tab to the object shelf containing the game's 17 crops. Placing a crop automatically lays farmland beneath it, and the road brush can also lay farmland.
- Added the Luca Arbor level to Settings. The number of farm plots on a map cannot exceed what a Luca Arbor of that level allows in the game, and choosing ∞ next to the level removes the limit.
- Added the Excel Terrain preset to the For a friend tab of Save and share. It draws the whole map, or a range of load regions, as a grid marked with each cell's layer number, and downloads as an Excel workbook or a picture to follow while building in the game. You can enter the range as load region labels or frame it on the map with Choose on map.
- Added sharing part of a map as a picture in the For a friend tab of Save and share. Share Image and Plain Image let you set a range of load regions, by typing the labels or framing it on the map with Choose on map, so the exported picture shows only that range. When a friend imports a Share Image of a range, it opens as a new map containing only that range.
- Added opening an Excel Terrain workbook in Import map. After you edit heights in a spreadsheet app, you can open the workbook as a new map with its terrain and water restored. It contains no objects, and trimmed mountain corners become square.
- Added connecting your own agent program to your maps via Use an external agent in the assistant panel. Copy the provided prompt to an agent that supports MCP, then open the link the agent gives or enter its pairing code so it can edit the map open in your browser. Its edits appear in the panel as a job, wait for approval at the level chosen under Oversight, and can be rewound as a whole. When run from PetitMaker's source code, the same program can also edit map files directly. The Connecting the assistant page in Help explains the setup.
- Added Vietnamese as an interface language. The interface, Help and item names can be displayed in Vietnamese.

### Changed

- In the 3D view, items now appear at their in-game size, and each terrain level is as high as a cell is wide. Before, items were about 15% smaller than in the game, and each terrain level was nine tenths as high as a cell is wide.
- In the 3D view, trees now have plain trunks. Before, each trunk had a ring of small bumps at its base.
- The assistant can now assign more helpers to a large job. They work in small groups, and as each group finishes, the assistant can assign the next. Before, each run of a job included only one small group.
- The assistant now uses a wider variety of trees and flowers on larger build areas, and plants wide flower beds with several kinds of flowers. Before, it used the same few varieties regardless of area size, often filling a large area with a single flower.
- The assistant now places fencing around a home only along the sides that open onto level ground. Before, it fenced the entire plot on all sides.
- The assistant now always asks for approval before moving the map to another planet, and its question says that the undo history will be discarded. It asks at every Oversight level and after Approve the rest of the job. Before, it changed planets without asking under Autopilot or once the rest of a job was approved.
- Maze now provides a single Set ends switch instead of In and out and Show the way. Turning it on shows both markers along with the route between them.
- In Maze, the two Set ends markers now always represent the entrance and the exit no matter where you place them, shown as a door icon and a flag. Before, a marker placed inside the maze or on an inward-curving coastal edge became a destination.
- In Maze, moving a marker now changes only the openings and the route between them, without altering the walls. Before, moving the entrance rebuilt the entire maze in a different shape.
- In Maze, dragging a marker now shows a faint preview at its landing spot, and the marker rests where you drop it. Before, the marker jumped between spots during dragging and could shift again after the maze was rebuilt.
- When an instruction to the assistant contains inappropriate words, the reply now quotes the sentences that cannot be sent and returns the instruction to the input box for editing. Before, the reply only stated that the text could not be sent, and the instruction was not kept.
- In the assistant's Custom endpoint, you can now enter the http address of a gateway on your local network. Your browser may ask whether the site can access devices on your local network, and the connection works once you allow it. Before, only http addresses on this computer were accepted.
- In the assistant's settings, Thinking effort is now available for Custom endpoint models, from Off to High or using the levels known for that model. Until you select a level, the endpoint uses its own default. Before, Thinking effort did not appear for most custom endpoints, so the model often answered without thinking.
- In the assistant's model list, models listed in the public model catalogue now appear under their maker's own name, with dates shown for dated versions of the same model. Before, names were guessed from the model's code, multiple dated versions shared a single name, and quantization tags came apart.

### Fixed

- Fixed regional load counting the full load of an object placed across a region boundary in each region it touches. Its load is now divided by how much of it sits in each region, as in the game, and regional loads show two decimal places.
- Fixed six items on the map taking up less space than in the game: the Moonlit Crane & Plum Pavilion, Sprouting Star Gazebo, Meadow Rest Tent, Pinecone Rug, Florium Secret Bench and Plumerest Hanging Chair.
- Fixed saplings being allowed right next to a house, Glenn's Goods or the Omni-Gallery. A sapling now needs a one-cell gap from these buildings, as a grown tree does.
- Fixed undoing the deletion of a house, Omni-Gallery or ramp after reloading the page or importing a map file with its step history placing it one cell off instead of back in its spot.
- Fixed the 3D view showing water on raised ground without a bed and waterfalls running through water below them all the way to the ground. Raised water is now one layer deep, and waterfalls stop at the water or ground beneath them.
- Fixed the 3D view showing some trees, bushes, arch bridges and houses taller or shorter against one another than they appear in the game.
- Fixed the Maze route sometimes going around the outside of the maze or cutting through walls and items added to its corridors later. The route now follows where a person can walk on the current map, crossing paving, rugs, flowers, bridges, ramps and the open ground of the Neighbor Center. When no walkable path joins the two ends, a notice says the entrance and the exit are not connected.
- Fixed dropping a Maze marker sometimes leaving the maze on the map unchanged, mostly from the second drop onward or while the maze was being built.
- Fixed Set ends in Maze turning off and its markers returning to their starting positions when Generate was closed and reopened.
- Fixed the two Maze markers standing half a cell below and to the right of the cell they mark. A marker dropped on the upper or left half of a cell landed on the cell beside it.
- Fixed a Share Image or Plain Image saved right after opening a map sometimes showing the map with some items missing.
- Fixed water on a mountain top appearing on every lower layer after the top layer was hidden in the Layers panel. The water now hides along with its own layer.
- Fixed trimmed mountain corners in the 3D view displaying a single colour from top to bottom.
- Fixed the area behind a trimmed corner in the 2D view sometimes keeping its previous colour after the adjacent terrain was changed.
- Fixed the Edge Cut tool never cycling to two shapes on a standalone road tile: a rounded lower-left corner and both left corners rounded.
- Fixed choosing a road surface in Roads after pressing Esc leaving the Brush put down, so a stroke on the map laid nothing. Choosing a surface now also takes up the Brush.
- Fixed a standalone road tile often displaying a different shape from the one set with the Edge Cut tool, along with a thin outline beside it, in the 2D view, the 3D view and saved pictures.
- Fixed road corners trimmed by the assistant often showing no change on the map.
- Fixed water along banks, overlapping parts of buildings and bridges, and small distant details flickering in the 3D view while the camera moved.
- Fixed selected objects in the 3D view keeping their white outline and ground shadow after a mountain, water or a road was selected.
- Fixed planning annotation tag chips and zone numbers in the 3D view having thinner white borders and tighter spacing than in the 2D view.

## [2.4.1060] - 2026-12-12

### Added

- Added Korean as an interface language. Choose 한국어 under Language in Settings. A first visit opens in Korean when the browser's language is Korean.
- Added the sapling of every tree species to the Trees tab of the Objects shelf, thirteen in all, each after its grown tree. A sapling takes one cell and can stand right beside other saplings, trees and houses, where two grown trees keep a cell apart.
- Added the Farm Scarecrow to the Decor tab of the Objects shelf, the Fish Fountain to its Outdoor tab, and the Small Trading Rack, the Cooking Counter and the Composter to its Other tab. The fountain stands with the other fountains, and the rack beside the Medium and Large Trading Racks.
- Added shop costs to Map stats under Save and share. Each object, road surface and print a shop in the game sells shows what it costs, and the page shows a total for each currency. The checklist of a shared blueprint and the copied text give the same figures.
- Added a Utility folder to the blueprint library, with ready-made flower layouts for crossing and self-pollinating flowers. A library already in use receives the folder the next time PetitMaker opens.
- Added box selection with a mouse without Ctrl: holding the mouse button still on open ground, mountain or water fills a ring at the pointer, and dragging once the ring is full draws the selection box.
- Added the size of a brush shape beside the pointer: while you drag out a line, rectangle or circle with a terrain brush, the Eraser or Paint, its width and height in cells show next to the pointer.
- Added a remove button to each kind in the selection card's details. With several objects selected, it takes every object of that kind out of the selection without affecting the others.
- Added a seedling mark in Roads on the road surfaces that flowers and trees can be planted on, and their names say that they are plantable.
- Added questions from the assistant before it builds. When your order leaves open a choice that changes the whole build, the assistant asks you up to three questions before it changes the map. Pick an answer or type your own in the input field.
- Added marks on the map for the assistant's helpers. While a helper works, the map outlines its area in the helper's own colour, and a tag beside the area shows the helper's name and what it is doing. Each helper also has a record of its own in the panel.
- Added a picture of the place the assistant is working on to its panel while that place is out of the map's view. Holding the picture of a finished job shows the place as it was before the job, without moving the map.

### Changed

- The loads of 284 objects now match the game's public release, so the regional load of a map made earlier can read higher or lower. Before, these objects carried the loads of the game's closed beta.
- Object names now match the game's public release in every language. Before, they followed the game's closed beta. Searching the Objects shelf for an object's earlier name finds it.
- A blueprint's frame can be up to 64 by 64 cells. Before, it stopped at 32 by 32.
- The selection box is now a white line on a dark edge, and while you drag it, its width and height in cells show beside the pointer. Before, it was a thin blue dashed line that showed no size.
- Paint lays a fence, railing, hedge or wall from the half cell where you press, as Place does, so a painted fence can run along the edge of a road or between two rows of cells. Before, Paint laid them on whole cells only.
- Interface text is now set in Noto Sans SC, and a first visit has less to download before the editor opens. Before, it was set in Alibaba PuHuiTi.
- The assistant's text, the welcome tips and Help were rewritten in all eight languages to read plainly and to use the same names as the controls. Help's pages on the assistant now describe the assistant as it works in this version.
- A blueprint file now records which version of PetitMaker exported it and when, as a map file does. Importing a blueprint file that was edited after it was exported adds its blueprints and says that the file may not match the original. Before, an edited blueprint file was imported without a message.
- A map file exported from now on is recognised on import whatever the file is named. Before, a map file was recognised only when its name ended in .json.
- A stroke or a drag on the map with the mouse or a pen ends when the window loses focus while the button is held, and what was drawn so far is kept, as if the button had been released there. Before, the stroke stayed in progress with no button held.
- A custom tag is kept on one line: a line break or a run of spaces in its text becomes one space. Before, a tag in a shared map could hold line breaks.
- The assistant's panel has a new layout. The top shows what the assistant is doing, how long it has worked and which turn it is on; the middle shows the step in hand, the assistant's reasoning and what it last said; and whatever the assistant needs from you appears in one place above the input field. Before, status, questions, notices and actions were spread over several cards.
- The assistant's Stop now holds a job where it is, and Continue takes the same job on from there with its plan and its rewind points; End the job ends it. Before, Pause held a job and Stop ended it.
- When the assistant's job stops on an error that needs a change to the connection, changing the key, the model or the endpoint marks the error as Fixed, and Continue carries the job on from the request that failed. A custom endpoint whose server has since been set to allow requests from web pages is marked as Fixed by checking the same address again. Before, trying again sent the order again from its start.
- The assistant's changes now arrive on the map one after another, in the order it made them, and objects land with the same motion as objects placed by hand. Before, each step's changes appeared all at once.
- The assistant's panel recommends twenty tasks in place of five, and lists them whenever no job stands in the panel as well as before a provider is connected, with the suggestions for the open map first. Each task's picture shows its place in 2D while the map is in the 2D view and in 3D while it is in the 3D view. Before, it showed five tasks before connecting and only the suggestions for the open map afterwards.
- The assistant asks its questions one at a time, the oldest first, and says how many follow. Under Strict, Approve the rest of the job answers the open questions and every later one of that job. Before, the panel showed one question with no sign of the others that were waiting.
- When you decline a plan, the assistant makes no edit until it has proposed another plan and you have approved it. Before, it could go on to build after a declined plan.
- Steps and questions in the assistant's panel name what they work on and how much, and the map shows where. Before, they printed grid coordinates.
- The assistant's Job record now shows a picture of the map as it stood each time the assistant looked at it, whichever model is connected. Before, these pictures appeared only with models that can read images.
- The record of an assistant's job now keeps its rewinds: a job rewound to its start reads as rewound from then on, in its record and under Past jobs, and after a rewind to one of its steps the steps that were taken back are marked. Before, a job read as rewound only until the map was edited again, and a rewind to a step marked nothing.
- The assistant's jobs can no longer be filed away or set aside. A finished job's record is found under Past jobs.
- A note the assistant has not read when its job stops comes back to the input field as text. Before, the note waited and was read with the next order.
- The assistant's marked region can be cleared only between jobs. While a job is running or waiting to be continued, the row in the input field shows the region without Clear region, and the button returns when the job ends. Before, the region could be cleared during a job.
- Under Checkpoint, the assistant undoes and redoes its own steps of the job in hand without asking. Before, it asked each time.
- The assistant now hides planning annotations while it builds, so that the map shows what is being built. They stay hidden when the job ends; to see them again, ask the assistant to show them or use the layer's visibility button. Before, annotations stayed over the map while the assistant built.
- The assistant clears every object from the whole planet or from an area in one step and leaves the terrain as it is. Before, it removed objects one at a time, or stopped to ask when there were many.
- The assistant no longer opens the welcome tips. Open them from Settings. Before, the assistant could open them, which ended a Show me in progress and took the map back to where the Show me began.
- When the assistant asks for approval, a name or a value it chose is shown in quotation marks on one line. Before, the question showed it as written, line breaks included.

### Fixed

- Fixed the autosave keeping nothing of a long stretch of editing with no pause when the page was then closed without warning, as a phone does when it closes an app. The map is now saved every few seconds while you keep editing.
- Fixed the editor saying nothing when the browser did not keep the autosaved map. A notice now appears at once, gives the reason, and offers to export the map.
- Fixed the blueprint library's Examples folder being left empty once its example blueprints had gone missing. The examples now return the next time PetitMaker opens.
- Fixed Clear generated in Generate removing content from the whole planet on a map that had just been opened or imported, including what the assistant had built. It now removes nothing until you generate on the map again, and then only within the area of that generation.
- Fixed the assistant taking back edits you made by hand while its job ran: when it undid its own steps, an edit you had made during the job was undone with them. You can now edit the map by hand at any time during a job.
- Fixed the assistant's rewind confirmation leaving out the edits you made by hand while the job was working: it counted them as the job's own steps, and for a job that had been stopped it gave only the total. The confirmation now counts them among the steps that are not the job's.
- Fixed the assistant's job that was continued after the page was reloaded being able to edit the map outside the region marked for it. A job now works inside the region it was ordered in until it ends, and after a reload that region shows on the map and in the input field again.
- Fixed the assistant sending an order that the app had declined before sending to the provider together with the next order. An order the app declines is now never sent.
- Fixed the size of neighbors' houses: every neighbor's house is now 4 cells wide and 5 cells deep, as in the game. Before, most were 5 wide and 4 deep. On existing maps, each house keeps its door where it was.
- Fixed several selected objects, or a table with objects on it, landing half a cell away from where they were dragged and never lining up with whole cells again. They now move exactly as far as the pointer travels, by half cells when every one of them can stand on half cells and by whole cells otherwise.
- Fixed the Welcome back offer disappearing for good after you chose Resume session and cancelled Repair this map, or after you tried a step with Show me in the welcome tips. The offer now comes back in both cases.
- Fixed Erase & restart in Settings restarting as if everything were erased when the browser had not removed all of it, as can happen while PetitMaker is open in another tab. It now says that some data is left, and erasing again once the other tabs are closed removes it.
- Fixed the assistant's job records coming back after Erase & restart in Settings when a job was running or had just ended at that moment.
- Fixed the blueprint library's folders not matching its blueprints after the browser could not save part of a folder rename or an import. A rename now changes the whole folder or nothing, and a folder from a file appears only with a blueprint in it.
- Fixed exporting a very large set of blueprints as a file, or as a zip of Share Image pictures, that Import then refused. An export that could not be imported now saves nothing and says why.
- Fixed a map exported as JSON with a very long step history saving a file too large for Import to open. Such an export now saves nothing and asks you to include less of the step history.
- Fixed imported blueprints by an author with a long name landing in an ordinary folder with a shortened name instead of that author's folder.
- Fixed blueprint files exported with Authors switched off that named an author in a folder name. A blueprint kept in an author's folder carried that folder's name into the file; such a file now leaves those folder names out.
- Fixed part of a road that closes into a loop being drawn as a plain strip without its lines and edging, in the 2D and 3D views.
- Fixed the cut corners of one road surface laid inside another showing grass after an edit nearby. The surface around them now fills them at all times.
- Fixed the gap between the Stone Garden Basic Wall and the Stone Garden Square Gate Wall in the 3D view. A wall in line with either end of the gate now joins it, as in the game.
- Fixed objects showing no picture on the 2D map until the page was reloaded when their pictures failed to load, as on an unsteady connection. The editor now loads them again, and the pictures appear on the map.
- Fixed the hover outline in the 3D view when the pointer was over an object standing on a table or a road that covers the same cells: the outline went round the table, or did not appear over a road. It now goes round the object a click selects.
- Fixed the cards in Generate showing a map other than the one a click built after a layer was locked or unlocked. The cards are now drawn again when a lock changes.
- Fixed Smart build laying no road between two levels when the road started on a paved area. Before, it reported that the road could not reach across.
- Fixed furniture sets laid by the assistant and by Generate mixing pieces of several furniture series. Each set now takes its pieces from one series.
- Fixed the Regional load readout naming a region the pointer had already left after a quick move over the map. It now names the region where the pointer stops.
- Fixed the interface changing size with the assistant's panel on an upright screen: opening the assistant or dragging the handle above its panel made the buttons and the text larger or smaller. Dragging the handle now changes only how much of the window the panel takes.
- Fixed the assistant's out-of-credit notice appearing only after several more attempts and offering no way to go on. It now appears at once, and Continue carries the job on once the account is topped up.
- Fixed the assistant's job waiting about 25 minutes on a provider that sent nothing before it stopped with an error. It now stops after about 10 minutes.
- Fixed the assistant's job ending without a word when the provider declined to answer. The job's record now says that the provider declined.
- Fixed the assistant's panel saying that a job gave no reply when the app had declined the order before sending it. The panel now shows the reply that declines the order.
- Fixed the assistant's error notice not saying why when a provider refused a request and gave its reason. The notice now shows the provider's message.
- Fixed the assistant's error notice when the chosen model is one a provider lists but does not serve. It said only that something went wrong, or that the key was refused. It now says that the provider does not offer the model and offers to choose another.
- Fixed the assistant's job stopping with an unexpected error when a request carrying several pictures of the map was too large for the provider. The assistant now sends the request again with fewer pictures.
- Fixed the assistant not receiving pictures of the map on a custom endpoint, and on platforms that serve many vendors' models, when the connected model can read images.
- Fixed some of the assistant's steps failing with some models connected through a custom provider, such as adding a planning annotation to the map.
- Fixed the assistant failing to connect to Zhipu with a key from its international site.
- Fixed the Thinking effort setting missing from the assistant's settings for some models.
- Fixed the assistant working slowly for the rest of a session after a provider limited its requests once.
- Fixed the assistant drawing a whole plan of annotations in one colour. Its planning annotations now differ in colour, and annotations that share a tag share a colour.
- Fixed screen readers not announcing the notices that appear over the map, such as the reason a placement was refused. A notice is now read out as it appears.
- Fixed the layer panel reading the same for every layer with a screen reader. Each row is now named for its layer, the row of the current layer says so, and each visibility and lock button names its layer and says whether the layer is shown or locked.
- Fixed the map having no name for screen readers. In the 2D and the 3D view it is now announced as the map.
- Fixed a hidden button with an English name that screen readers found on the page on phones and tablets.

## [2.3.622] - 2026-12-09

### Changed

- The assistant finishes builds in fewer steps and uses fewer tokens, and no longer clears and rebuilds work it has started.

### Fixed

- Fixed assistant replies failing with a network error when connected with a Zhipu key from the mainland China site.
- Fixed the width and depth of Yunguo's and Medowlyn's houses, now 4 by 5 cells, and of the Omni-Gallery, now 4 by 6; they were swapped. On existing maps, each house's door keeps its place.

## [2.3.584] - 2026-12-08

### Fixed

- Fixed some ramps in maps made with earlier versions being left, once the map was opened, where their lower end runs past the ground below onto a lower step. They are now repaired with the map's other problems and placed where they fit.

## [2.3.568] - 2026-12-08

### Added

- Added joined fences to the 3D view: fences, railings and hedges of the same kind placed side by side or corner to corner on the same layer connect into one fence, with its corners, ends and crossings, as they do in the game.
- Added the Rustic Wooden Fence and the Stone Garden Basic Wall to the Outdoor tab of the Objects shelf.
- Added automatic merging when pasting: pasted objects, or a copy dragged with Ctrl, that land on the same items already there, facing the same way on the same layer, merge with them, so only the other objects are placed and a message says how many merged.
- Added names to the buttons on the selection card: in PC mode, resting the mouse on one of them, such as rotate or delete, shows its name under it.
- Added scroll bars to the Objects and Blueprint shelves once expanded, beside the list of categories or folders and beside the cards, which can be dragged or clicked to scroll.
- Added Share for blueprints, as maps have it: in the expanded Blueprint shelf, or in a folder's or a blueprint's menu, it saves the blueprints as a file or as images, each image previewed first, or copies their build checklist. Several images save together as one zip. Share takes the place of Export, which saved only the file.
- Added importing several blueprint files at once, and blueprints from a share image or a zip of share images: drop them on the page, or choose them in Import map or in Blueprint's Import, and the blueprints land in the library in their order. A map among several files is left out with a message.

### Changed

- Changed fences, railings, hedges and walls in the Objects shelf to be laid with Paint: with one armed, Paint lays a piece on every cell along the brush shape with no gaps, so the pieces join into one fence, and a Rectangle or Circle lays only its outline. Before, they could only be placed one at a time.
- Changed the 3D view to zoom in much closer, to about seven cells across the narrower side of the screen on phones and computers alike, also after the window is resized or the phone is turned. Close to the ground the view tilts to look down on the map and rises over mountains instead of passing into them. Before, the closest zoom stopped several times farther out.
- Changed how Planet in Generate furnishes its places: besides dining tables, lounges and picnics, a place can now be a row of market stalls, a reading corner, tea tables, seats round a fire, swings, sun loungers, a playground, workbenches or planters, and a house can have a swing, a tea table or a desk beside it as well as seats. Before, places came in six kinds and houses had only seats beside them.
- Changed deleting one selected object, or one mountain or water cell, with the Delete key or the selection card's delete button to happen at once, as deleting several objects does. Undo brings it back, selected again. Before, a card asked you to confirm first.
- Changed the loads of trees, flowers, bushes, the Cozy Villa, the Omni-Gallery and Glenn's Goods to those of the game's public release. Most trees, flowers and bushes are lighter, so a region holds more of them, and the Omni-Gallery and Glenn's Goods are slightly heavier. Before, they carried the loads of the game's last closed beta.
- Changed the names of some flowers, bushes and houses, and of the bamboo, to those the game's public release gives them in each language. Before, they carried the names of the game's last closed beta.
- Changed the footprints of three houses and the Omni-Gallery to those of the game's public release: the Cozy Villa is 5 by 5, the Bamboo Harvest House (Yunguo) and the Fluffnest House (Medowlyn) are 5 by 4, and the Omni-Gallery is 6 by 4. Maps and blueprints made before open with these buildings moved so their doors stay where they were, and a map with something right behind the Cozy Villa asks to be repaired as it opens. Before, the Cozy Villa was 5 by 4, the other two houses 5 by 5 and the Omni-Gallery 6 by 5.
- Changed ramps to three cells long: two and a half cells over the lower ground and half a cell onto the level above. Maps and blueprints made before open with each ramp against the cliff it climbs, its lower end a cell further out, and a map where a ramp no longer fits asks to be repaired as it opens. Before, ramps were two cells long.
- Changed the layer panel in touch mode: each layer has round buttons to show and lock it in both the single-column list and the grid, the list's rows are larger, the panel's header buttons are larger, and the Layer numbers button shows its name. On an upright screen the single-column list shows every layer without scrolling where space allows. Before, it showed only a few layers at a time, with wide gaps between them.
- Changed the handle of the Objects and Blueprint panels on an upright screen to move as a phone's own panels do: a swipe carries the panel on to the next height at the speed of your finger, pulled past either end it springs back, and a tap on the handle raises it a step. Before, a swipe did not carry the panel on, and it stopped hard at its ends.
- Changed the Objects and Blueprint shelves to expand and fold at the pace of the app's other panels. Before, they moved noticeably faster.
- Changed the cards in the expanded Blueprint shelf to stay about one size on every screen: a wider window fits more cards in each row, with even gaps between them, instead of making them larger. Before, each row held four cards, two on an upright phone, stretched to the window's width.
- Changed New folder in the Blueprint shelf to grow into a button with its name while the mouse rests on it, as the brush button in the Objects shelf does. Once the shelf is expanded, New folder and Share show their names under them instead. Before, only the browser's own tooltip named them.
- Changed the tool buttons and options in the toolbars to switch highlight in place: the newly chosen one lights up as the one chosen before fades, at the same time. Before, one highlight slid from button to button.
- Changed how selected objects are marked in the 3D view: each now has a solid outline around its shape, hidden where something stands in front of it, which turns dashed where the object stood when you drag it. Zoomed far out, a ring marks each object instead. Before, objects selected together were each marked by a ring.
- Changed most item pictures in the Objects shelf to download the first time their tab opens, so a first visit downloads less. On a slow connection their cards show a faint block for a moment, and each picture fades in as it arrives. Before, every first visit downloaded them all.
- Changed the two choices in Choose how the map starts, Change a planet, Import planet and Repair this map to stand one above the other on a phone held upright, each across the window with a larger picture. Before, they stood side by side.
- Changed Import from a game video on a phone held upright to show the example recording first, across the window, then the steps and the drop area. Before, the steps stood beside a small example.
- Changed About on a tablet held upright to show its two-column layout, as on a computer. Before, it stood in one long column.
- Changed the title of What's new to name the window alone, with the version centred under it at the top of the notes, so the title fits on one line. Before, the title carried the version and could take two lines on a phone.
- Changed blueprint files to keep the camera angle of each blueprint's thumbnails instead of the pictures themselves: a blueprint saved from now on, exported and imported again, shows its thumbnails from the angle it was saved with, and its file is much smaller. Before, an imported blueprint always showed its thumbnails from the default angle.

### Fixed

- Fixed the assistant not connecting to many OpenAI-compatible relay services through Custom endpoint when their address was entered without /v1. Such an address is now tried again with /v1 added, and the address that answers is saved and shown. When an address cannot be used, the panel now says why: it is an http address of another computer, or the server does not allow connections from web pages.
- Fixed windows such as Export and Import map closing suddenly, with a notice that this part of the interface could not be shown, after the browser translated the page. The browser no longer translates the page.
- Fixed trees and houses being allowed right up against Glenn's Goods and the Omni-Gallery. As in the game, these two buildings now keep at least one cell of open ground from trees, houses and each other, as houses do.
- Fixed objects next to higher ground, such as a street lamp at the foot of a cliff, sometimes being treated as standing on that higher ground: they floated in the 3D view, counted as on the wrong layer, and floated when placed from a blueprint. They now stand on the ground under them, in maps and blueprints made before as well.
- Fixed cards on the Objects and Blueprint panels on an upright screen jumping or showing above the panel as it opens, folds or switches between one row and the grid.
- Fixed the 3D models of 42 furnishings and decorations differing from the game's: some had the wrong shape or proportions, some flickered where two parts overlapped, and some had parts standing apart. They now follow the game's models.
- Fixed the logs laid across the Simple Wooden Ramp and the posts under it looking flattened in the 3D view. They are now round.
- Fixed the map stuttering on slower phones while you move it or pinch to zoom in 2D, most of all in the first minute of a first visit.
- Fixed the preview under the pointer turning red right after placing an item with Place or Paint, over what was just laid, while the pointer stayed where it was released. The preview now appears again once the pointer moves to another cell.
- Fixed the assistant's undo and redo sometimes taking back edits you made before giving it a task, or bringing back edits you had undone yourself.
- Fixed the assistant refusing to turn a table with items on its top, or turning a square one and leaving its items behind. The items now turn with the table, as they do when you turn it yourself.
- Fixed the assistant refusing to pave over a road with another material. The new paving now replaces the old, as it does when you paint it yourself.
- Fixed the scroll bar under the Objects and Blueprint shelves showing no change when hovered or pressed.
- Fixed the mode buttons doing nothing while the Objects shelf was expanded. The shelf now folds and the chosen mode opens.
- Fixed the expanded Blueprint shelf jumping when another mode was chosen. It now folds back first, and the next mode's shelf comes in after it.
- Fixed the Objects and Blueprint shelves not moving smoothly as they expand or fold: they paused briefly before moving, as they did before another mode opened from the expanded shelf, the category and folder names jumped, and the cards at their faded edges flickered.
- Fixed the brush button in the expanded Objects shelf not widening to name the way to place when the mouse rests on it, as it does on the folded shelf.
- Fixed the pointers on the selection card and on hint and name bubbles looking blunt and, near the window edge, slipping onto a corner or coming away from their bubble. They now point cleanly at their object or control.
- Fixed ramps in the 2D view showing layer numbers one lower than the cells at their ends when Layer numbers is on.
- Fixed clicks on the roof or crown of a newly placed object in the 3D view selecting whatever stood on the ground under the pointer instead of the object.
- Fixed objects selected in the 3D view staying marked after a click on open ground cleared the selection.
- Fixed measurements in the 3D view being hidden where the Neighbor Center, a building or a hill stood over them. Their lines and numbers now show over the map, as other annotations do.
- Fixed Help search missing a word in a page's headings and text when it was typed without its accents or in full-width letters, while the same word in a page title was found.
- Fixed the demonstrations in Help loading forever when part of the app failed to download. They now offer a reload.
- Fixed the Regional load disc and window reading a region of the previous map after another planet or map opened, until the pointer crossed the new map.
- Fixed Import from a game video refusing some recordings of the Map, saying they did not show the Map.
- Fixed Import from a game video refusing some recordings panned at an even pace, saying the camera moved too fast.
- Fixed Import from a game video reading most of the grass as sea on some recordings that stop short of the planet's coast.
- Fixed Import from a game video not saying how much of the coast a recording covered when the recording showed part of the coast only at the edge of the screen.
- Fixed a scroll bar showing in the Import from a game video window as it opened, and the window's contents jumping when it went away.
- Fixed the file sizes in Save and share ignoring the chosen language's decimal mark and unit names.
- Fixed a blueprint showing no preview at all when held, or dragged after placing it, where none of it can be placed. It now shows in red, as any placement that would be refused does.
- Fixed the 3D thumbnails of some blueprints staying blank on high-resolution screens.
- Fixed the preview of a Paint stroke sometimes showing more items than the stroke laid when let go, where the regional load was close to its limit. The preview now shows the items the stroke lays.

## [2.2.1219] - 2026-12-04

### Changed

- PetitMaker downloads much less on a first visit.
- On a slow connection, the welcome tips' demonstrations start loading only when played.

### Fixed

- Fixed For a friend in Save and share not remembering the picture size or the parts shown on the picture when they were set back to how the window opened.
- Fixed the assistant's character and the menu appearing far too large in some older Android browsers.
- Fixed PetitMaker showing mouse-sized controls in some Android browsers until the first tap.
- Fixed Install as app doing nothing on HarmonyOS and in many Android browsers. Where the browser cannot install apps, PetitMaker now shows how to add it to the home screen.
- Fixed Undo taking back a stroke in many small steps after Resume session.

## [2.2.1053] - 2026-12-03

### Added

- Added the game's 681 outdoor furniture items to Objects, from beds, tables and lamps to fences, fountains and boats, under new tabs in the order of the game's build menu. As in the game, small items can stand on tables and some counters, and other items on rugs.
- Added furniture to the planets made with Planet in Generate: each cafe, lookout, park and field has a furnished place of the game's furniture facing its street and framed by planting, each house with room beside it has a seating corner, benches between lamps line the main roads and the edge of the plaza, and lamps line the other streets.
- Added laying a whole set of the game's furniture in one step to the assistant, such as a table with its chairs or benches facing a fountain. It asks your approval as for any other edit, undoes the set in one step, and leaves each piece as an ordinary object.
- Added a larger view of Objects on wide screens: Expand at the end of the card row unfolds the shelf in place, with the categories down its side and the cards in a larger grid or a list showing each object's size, load and how many are placed, and picking an object folds it back.
- Added 30 example blueprints to the Examples folder in Blueprint, from small garden corners to whole plazas. A new library lists its examples from smallest to largest. A library that already has examples gets the new ones too, in the folder its examples are in and after everything it holds, and an example you deleted stays deleted.
- Added a choice of how a new map starts in Change a planet. Start from original terrain opens the planet with its hills and water, as a new planet looks in the game or as you drew it, and Start from flat ground opens it without them. Each way to start, Bring your build along included, shows a picture of the map it opens.
- Added a question about how your maps start, from the planet's original terrain or from flat ground, asked once after the welcome tips. Settings has the same choice: every new map opens the way it says, and Change a planet chooses it first for a fresh start.
- Added Immersive mode and Install as app to the first card of the welcome tips on touch devices. Install as app is also in the menu, above About, on any device that can install PetitMaker. It opens the browser's install dialog on supported browsers, and on iPhone and iPad it shows how to add PetitMaker to the Home Screen.
- Added a full-screen view when you open PetitMaker from the Home Screen on iPhone: the map reaches under the status bar and the home indicator, and the buttons, windows and welcome tips stay clear of them.

### Changed

- The planet editor shapes a planet's terrain as the map editor does: you can raise mountains layer by layer, put water on raised ground and trim corners with Edge Cut. The planet keeps this terrain when you save it. Before, the planet editor painted only flat ground and ponds.
- Objects has a new All tab that lists every item, and the houses are under Facilities. Before, the houses had a Buildings tab of their own.
- Search in Objects now also finds items by kind and colour, such as "street lamp", "bench" or "red", in every interface language. Before, search matched only names and some nicknames.
- The 3D view is brighter and more colourful, closer to the game, with softer shadows.
- On a touch screen held upright, the UI scale in Settings starts at 110% instead of 125%, unless you have chosen a scale yourself.
- On a touch screen held upright, the mode tiles at the foot of the screen stand further apart, and the row scrolls sideways as soon as they no longer fit at that spacing. Before, the tiles could stand edge to edge.
- Bring your build along in Change a planet places your build on the new planet's flat ground. Before, the new planet's own terrain stayed wherever your build left room.
- Removed the Small Trading Rack, which the game no longer has. Maps and blueprints made before open with a Medium Trading Rack in its place.
- Item pictures in Objects share one size, colour strength and dark brown outline across every tab.
- In touch mode, every card in Objects shows its name. Before, only the selected card did.
- The blueprints in Examples hold fewer flowers, so each fits under the regional load limit. Examples already in your library are updated and keep the names and folders you gave them.
- In Map illustration, a picture being drawn shows as a card with a faint sample of its style. For a style marked AI under Built-in styles, a ring on the card shows its progress. Before, the card was empty, with a thin bar along its foot.
- The demonstrations in the welcome tips and in Help are sharper.
- On a short screen, such as a phone held sideways, a window's buttons move to the end of its scrolling content once they would leave the content less than twice their own height. Before, they stayed at the window's foot until the content showed only about two rows.

### Fixed

- Fixed item loads that differed from the game's or were missing, which made the regional load limit count differently from the game.
- Fixed item names that differed from the game's, in all seven languages.
- Fixed the footprints of Cozy Villa, Timeless Pine House (Heyu) and Peach Tassel House (Manna) differing from the game. Maps and blueprints made before open with each of these houses moved so its door stays where it was.
- Fixed bridges, flowers, bushes and several houses in the 3D view being out of proportion with the other items, unlike in the game.
- Fixed flickering streaks on the sides of mountains beside water on raised ground in the 3D view as the camera moved.
- Fixed some cells along the coasts of Taffeh and Hexia differing from the game. A map with anything built on those cells opens with the choice to repair it.
- Fixed Blueprint failing to save any change until the page was reloaded once one save had failed.
- Fixed a tap on a touch screen no longer switching to touch mode after a blueprint was dragged out of the open library with a mouse.
- Fixed the yellow mark behind the open mode being drawn below its tile when the mode row scrolled sideways on a touch screen held upright.
- Fixed the shortcuts for Mountains, Water and Roads always opening Brush set to Freehand. They return to the tool you last used in that mode, as clicking its mode tile does.
- Fixed a two-finger pan on a touch screen changing the layer shown while Mountains, Water or the Eraser was picked.
- Fixed the placement preview disappearing on some browsers when the mouse stopped moving over the map.
- Fixed the 2D map zooming in or out by itself when you moved its window to a screen with a different scale.
- Fixed the previews under the pointer and the layer numbers in the 2D view lagging a moment behind.
- Fixed notices on a wide window covering the mode tiles.
- Fixed the notice suggesting another browser not appearing in an app's built-in browser on iPad when the app asks for desktop websites.
- Fixed the assistant's sign-in and API key choices, and How it was built for a finished task, being out of reach when the assistant is docked below the map on a short upright window.
- Fixed the assistant's status counting one step past its plan while it wrote its closing summary.
- Fixed the name, tag and text checks sometimes failing on every retry after a dropped connection interrupted one of them.
- Fixed the Thinking effort slider in the assistant's Connection card cutting off its knob and value at the lowest and highest settings.
- Fixed the row letters and column numbers around the 2D map sometimes showing in the wrong typeface.
- Fixed the Connection settings button in Map illustration showing an icon that looked like a sun. It shows the gear the assistant uses.
- Fixed several small icons in the Blueprint library, Annotations and About being hard to read.
- Fixed the demonstrations in the welcome tips, Help and the recording guide of Import planet loading forever on an iPhone in Low Power Mode. They show their picture with a play button, as when Motion is set to Reduced.
- Fixed the welcome tips on an upright iPhone screen, where several cards shook and the demonstration changed size from card to card. Every card now shows it at one size.
- Fixed the page zooming in on iPhone and iPad when you tap a text field, and staying zoomed after you leave it.
- Fixed the object panel on an upright touch screen jumping back to its earlier height for a moment when you let go of its handle. It now stays where you let it go.
- Fixed the cream plate behind an enlarged demonstration in the welcome tips on an upright touch screen growing out of most of the card. It now grows from the demonstration's frame and shrinks back to it.

## [2.1.1185] - 2026-11-26

_No user-facing changes._

## [2.1.1178] - 2026-11-25

### Added

- Added Blueprint mode, in the mode row, for saving part of a map and placing it again on any map of any planet. Choose New blueprint in the strip, or Save as blueprint on the selection card, and frame up to 32 by 32 cells. The blueprint keeps the ground with its heights and corner cuts, the water, and the objects inside the frame. To place it, pick its card and click the map or drag the card onto the map, pressing E to turn it or F to flip it first. Placing a blueprint adds to the map and never removes what is already there.
- Added placed blueprints that move as one piece. In Blueprint mode, click or tap a placed blueprint to select all of it, then turn, flip, move, copy, paste or delete it together.
- Added the blueprint library. The strip shows your blueprints with a tab for each folder and a search, and expands into the whole library, where you can arrange blueprints in folders, rename them and delete them. Your own blueprints go in My Blueprints, and the Examples folder holds twelve blueprints to start from. The library is kept in this browser and works with every map and planet.
- Added blueprint files for sharing. Export selected blueprints, a folder or the whole library, and open a file with Import or by dropping it onto the window. A blueprint carries its author's name, and one you save from someone else's work names them under Adapted from.
- Added fifteen items from the game: the Purple, Red and White Petunia, the Orange, Red and White Winter Adonis, the Bird of Paradise Bush, the Desert Rose Shrub, the Heavenly Bamboo Shrub, the Welcoming Pine, the Floradise Petal Bridge, the Azure Fluorite Steps, Heyu's Timeless Pine House, Manna's Peach Tassel House and Tika's Orchard Sprout House.
- Added turning to the 2D view. Drag sideways with the right or middle button, slide sideways on a trackpad, twist two fingers, or use the turn buttons on the right. Fit to view turns the map back, and a saved map reopens at the angle you left it.
- Added Flip, which mirrors two or more objects or a placed blueprint. Find it beside Rotate on the selection card and on the touch multi-select bar, or press F. Each press flips them left to right, then top to bottom, then both, then back.
- Added signing in to the assistant with your own account instead of pasting a key: choose Sign in with OpenRouter, or Sign in with ModelScope on the mainland China site.
- Added ModelScope as a provider for the assistant. Its free daily allowance needs a ModelScope account linked to a real-name Alibaba Cloud account and a verified email address.
- Added app actions to the assistant. Ask it to change the language, the grid or the view, show, hide or lock layers, open a window, prepare a share picture or a save file, organise the blueprint library, or move your map to another planet, and it does so in the app. You confirm every download yourself, and blueprints you ask it to delete go into the Pending Deletion folder for you to delete. Under Strict it asks before each of these changes.
- Added answers about the app to the assistant. Ask it how to do something, and it answers from Help and your own keyboard shortcuts, and can open the Help page for you.
- Added the game's neighbours to the assistant. Ask it to build a home for a neighbour, and it places that neighbour's own house and decorates the yard with what they love.
- Added Thickness to the mountain brush, its shapes and the mountain eraser, to build or remove one to three layers in one stroke. Press L to switch between them.
- Added Top faces to Letter and Picture in Generate, to choose which way the top of the word or picture points on the map.
- Added stepping back through an option's choices: hold Shift and press the key for Brush shape, Auto Trim, Font size, Line style or Thickness.
- Added a Blueprints group to Help, and a Blueprint card with a demonstration and Show me to the welcome tips. The welcome tips appear once more for people who have seen them.

### Changed

- The code license changes from Apache-2.0 to the Functional Source License (FSL-1.1-ALv2), which permits use, modification and redistribution for any purpose other than a competing commercial product or service. Each version becomes available under Apache-2.0 two years after its release.
- Terrain strokes work on the layer where you start them. A mountain stroke builds up from the surface you press on, the water brush lays water at that surface's height, and the erasers take away from the top they start on. The layer control shows that layer and opens the layer panel. Before, you chose the layer to build on in the layer panel. Add layer, Remove layer and the Layer up and Layer down shortcuts are removed.
- In the 2D view, dragging with the right or middle button turns the map. To move the map, drag with the left button when no tool is picked, or hold Space and drag. Before, a right or middle drag moved the map.
- In touch multi-select, the count and Done sit in the bar with the actions, so nothing covers the map. On an upright screen the actions scroll sideways when they do not fit. Before, the count and Done stood on a plate over the map, and on narrow phones Rotate and Delete were cut off at the screen's edges.
- While you place objects, paint roads, mountains or water, or paste, the preview shows the result see-through where it will land, and red where it cannot be placed. Before, it showed a coloured marker.
- Escape, and the back gesture on Android, back out of the last thing you opened or started, such as a menu, a selection or a picked tool. Before, Escape could close something else, such as the assistant's panel, and the back gesture left the installed app.
- Picking something to place, or starting to paint a region, clears the selection, so the rotate key and Delete act on what you do next. Before, they acted on the earlier selection.
- Generate and the assistant each keep their own painted region. Before, they shared one.
- When the assistant asks before a step, the picture on its card shows the area the step changes up close. Before, it showed the whole map.
- When the assistant builds a place, it shapes the ground first, then lays the paving, then plants, setting plants in rows, borders or patterns, with paths leading to doors and stairs and bridges where paths meet a change in height or water. Before, it often scattered plants at random.
- Asked for a whole island, the assistant shapes the ground over several levels first, then builds four to six districts of different kinds, with several helpers working at the same time. A whole island takes a long time and many more requests, so it costs more with a provider that charges for use.
- A helper the assistant hands work to edits only the area it was given and cannot undo the assistant's work. Before, a helper could edit anywhere in your painted region.
- The assistant sends less to the provider on large maps and in long conversations, so it uses fewer tokens.
- The assistant's panel is reworded in every language, most of all in Chinese.
- Save and share's third tab is renamed Map stats. Before, it was named Into the game.
- In Save and share, the picture fades into its new look when you change a setting or its text. Before, it switched at once.
- Export Image in the 3D Preview opens the Before you export notice first, as every other export does. Before, the picture downloaded at once.
- In Roads, switching between roads and prints returns to the surface you last used in each. Before, it returned to the first one once you had left Roads.
- A shortcut style saved in an earlier release gives new commands such as Flip and Thickness their keys in that style. Before, new commands had no key and the style showed as custom.
- In Notes, the row over selected notes offers Merge whenever two or more of them are zones, and Flip whenever any of them is a measurement. Before, every selected note had to be of that kind.
- The pictures on the welcome tips' last card, and the picture a demonstration rests on when Motion is set to Reduced, show at the demonstration's full resolution. Before, they were at half its resolution.

### Fixed

- Fixed the selection card running off an upright phone's screen when several objects were selected, which cut off its Delete button.
- Fixed the selection card's opened details scrolling with hard edges and past the card's rounded corners.
- Fixed the mouse wheel zooming the map once the selection card's details had scrolled to their top or bottom.
- Fixed some characters of Letter in Generate coming out misshapen at larger sizes on some devices.
- Fixed a turn pressed while dragging a Paint line, rectangle or circle not reaching its preview until the pointer moved.
- Fixed a Smart build river or road next to cut mountain corners showing as built when it could not be built.
- Fixed the assistant failing to raise ground or lay water over an area that reaches the shore.
- Fixed an assistant job ending with an error when the connection to the provider dropped partway through an answer.
- Fixed eight English object names and two Chinese ones to match the game: Orange Canna, Agave Plant, Gardenia Bush, Avocado Tree, Baobab Tree, Taffean Flower Tree, Hexian Flower Tree and Mossy Stone Slope, and in Chinese 禾夏花树 and 塔法花树. Searching for peach tree or flame tree, or their old Chinese names, finds the two flower trees.
- Fixed a planet read from a game video being lost when Import planet was closed before the planet editor could open.
- Fixed the assistant carrying on with its job after you opened another map.
- Fixed a painted region and a selection staying after you opened another map, so Generate, the assistant or Delete could act on the wrong cells.
- Fixed a file dropped onto the window while you repaired a map by hand opening over the repair, so Cancel could not bring back the earlier map.
- Fixed objects and notes on a hidden layer being selected, deleted or turned.
- Fixed notes staying selected after you left Notes, so a colour or tag chosen later changed them.
- Fixed ramps moving, turning or being refused when carried to another planet, moved with a selection or pasted.
- Fixed objects turned a quarter turn, such as houses and bridges, drawing smaller in the 2D view.
- Fixed the delete question standing away from its object, and a maze's start and end marks disappearing, when the 3D view was turned.
- Fixed moving a maze's start or end laying the maze again after you had undone it.
- Fixed the right-click menu and the delete question acting on the wrong object after an undo or a mode switch.
- Fixed a locked object's right-click menu offering to turn it, and Delete asking for confirmation before saying the object is locked.
- Fixed keyboard shortcuts acting on the map while a menu or question was open.
- Fixed Keyboard Shortcuts accepting keys the browser or system uses, such as Enter, Tab or F5, which then never worked.
- Fixed a trackpad pinch over a panel, bar or window zooming the map behind it.
- Fixed the assistant's bigger writing box staying on the map after its panel closed or the interface was hidden.
- Fixed Enter in Help's search opening the first result while you were choosing characters with an input method.
- Fixed the tags in the footer text of Save and share's picture showing in English after you changed the language.
- Fixed custom note tags with emoji written by the assistant coming back cut short after the map was saved and opened again.
- Fixed jumps and sudden pops in the interface's animations when you switch between touch and mouse, resize the window or change the UI scale.
- Fixed menus, field help bubbles, the touch magnifier, the ring on a picked card and the Map illustration window disappearing at once instead of fading out.
- Fixed the confetti on the welcome tips' last card not covering the whole card, and hanging at the top before rushing down.
- Fixed Map illustration cropping the pictures of a planet from My planets to the shape of a built-in planet.
- Fixed the Tab key reaching the hidden Endpoint address field in Map illustration when a provider other than Custom endpoint was chosen.

## [2.0.916] - 2026-10-31

### Added

- Added Help pages on touch and the upright layout, and on copy and paste.
- Added videos to Help that show each step, so you can follow along.

### Changed

- With touch or the upright layout, Help's pictures show the interface as it looks on your screen. Before, they always showed the mouse layout on a wide screen.

### Fixed

- Fixed text in windows and panels being too small in a tall, narrow browser window used with a mouse.
- Fixed the welcome tips showing an empty frame with no sign of loading while a demonstration loads on a slow connection.
- Fixed screen readers announcing some windows without their title.

## [2.0.673] - 2026-10-31

### Added

- Added a touch mode. PetitMaker switches to it when you use a finger or a pen and back when you use a mouse or keyboard. In touch mode buttons and text are larger, and holding a control shows its name.
- Added an upright layout. On an upright screen or a narrow window, the modes move to the bottom, panels open upward from there, and the layer control, undo and redo move to the right. The assistant opens below the map and its edge can be dragged to resize it; a handle at the top of the object shelf sets the shelf's height.
- Added copy, cut and paste for objects. Select objects and press Ctrl+C, Ctrl+X and Ctrl+V, or use Paste in the right-click menu or the touch long-press menu. Click a cell first to paste with it as the top-left corner. A copy keeps the objects' arrangement, facing and height differences, and can be pasted into PetitMaker open in another tab. Hold Ctrl and drag selected objects to drag out a copy.
- Added placing many objects at once. The Object brush beside the object shelf's search offers Place and Paint; Paint lays objects along a brush shape with a Spacing you choose. Ctrl+click several cards to place them in turn.
- Added touch gestures: hold an object to open its menu, tap with two fingers to undo, double tap empty map to zoom in, pinch to zoom and twist to turn the 3D view.
- Added Multi-select for touch. Choose Multi-select in an object's menu, then tap objects to add or remove them, or drag to select an area.
- Added a magnifier. While you place an object or use a brush, the eraser, Edge Cut or a note tool on a touchscreen, the cells under your finger show enlarged above it.
- Added the welcome tips, which replace the first-launch tour. Each card has a demonstration recorded in your language, and most cards offer Show me to try the steps in the editor, which is put back afterwards. People who saw the old tour see the tips once more; Settings and Help open them again.
- Added planning on the map for the assistant. For work across several areas or a whole map, it draws the plan as annotations first and builds after you approve it. The plan's annotations stay on the map after building.
- Added building from annotations. The assistant can build from the zones, tag chips and routes you drew, and tells you what it could not build.
- Added a folded mode row for narrow windows. When the top row cannot fit every mode, the modes stack into one, which opens when pressed.
- Added search to the Model menu in Map illustration, where you can also type a model ID.

### Changed

- Placing objects by touch now shows where the object will go and places it when you lift your finger, and the card stays selected so you can keep placing. Before, an object was placed as soon as your finger touched the map.
- Selecting and deselecting objects can be undone. Undoing an edit brings back the selection with it.
- After the last of an item with a limit per map is placed, its card is deselected.
- An object larger than one cell is centred on the pointer while you place it. Before, the pointer held its top left corner.
- UI scale changes in 5% steps instead of 10%. Touch mode has a scale of its own.
- On short screens, a window's title and buttons stay in place and only the content between them scrolls. Before, the whole window scrolled.
- In a narrow window, Help shows its list of pages and the page separately. Before, the list stood above the page.
- The notice showing your current planet moves below the modes, hides once you start working, and shows behind open windows.
- Escape cancels a stroke, a move or a placement in progress.
- The editor opens sooner on slow connections.
- Painting and erasing on large maps is faster, especially near roads and in the 3D view.
- While you use touch, Help describes touch controls. Help search also finds the words shown on its pages.
- On a phone held upright, the editor opens in the upright layout. Before, it asked you to turn the device.
- The installed app turns with the screen and enters Immersive mode at your first tap. Before, it was landscape only.
- The Motion setting's System choice is renamed Auto, and each choice shows a preview.
- The Cursor setting's Painted choice is renamed Built-in.
- Save and share switches to For a friend faster.
- Sliders glide between their stops as you drag them.
- Busy buttons such as Export show a loading animation.
- The QQ channel's name in About and on the contact pages is updated.

### Fixed

- Fixed search results in Help not showing.
- Fixed the loading screen stopping short of 100% and taking half a minute to open the editor in some browsers.
- Fixed the map check in Save and share often not finishing on phones and slower computers.
- Fixed the first tap on the map on a touchscreen only closing a hint bubble.
- Fixed moving the map with two fingers while a tool is picked showing failure messages.
- Fixed road corner cuts keeping their direction when a selection is rotated.
- Fixed a two-finger twist turning the 3D view the opposite way.
- Fixed some layers not showing in the layer panel at large UI scales.
- Fixed the current layer's name being cut off in the layer control in short windows or at large UI scales.
- Fixed the assistant panel covering the paving styles in Roads and the tags in Annotations.
- Fixed rows overlapping in the assistant's build progress.
- Fixed the menu opening off screen after leaving the planet editor or a hand repair.
- Fixed the assistant's character covering the object shelf and the Generate category names in short windows.
- Fixed the assistant's character changing pose while you read its pages in Help.
- Fixed the buttons above a selected annotation sitting off centre, ignoring UI scale, and being covered near the top of the window.
- Fixed lists and panels jumping at the end of their animations when UI scale is not 100%.
- Fixed the version line and the source link in About running under the close button.
- Fixed the Regional load window having no Close button.
- Fixed Help wrongly saying that a right-click selects terrain.
- Fixed pages opened from What's this? or a hint's Help link being covered by search results in Help.
- Fixed the control name in What's this? being cut off in narrow windows and covering the control at the top of the window.
- Fixed the What's this? banner running past the window edges in narrow windows in some languages.
- Fixed the Chunk bounds picture in Settings drawing solid lines while the map draws dashed ones.
- Fixed the lettering on a maze's start and end marks not updating its weight after a language switch.

## [1.8.35] - 2026-10-22

### Fixed

- Fixed trees being kept off the roads flowers can be planted on: such a road could not be laid under a tree, and placing a tree on one removed the road.
- Fixed Edge Cut doing nothing on the corners of a mountain beside a waterfall that face away from the water.
- Fixed roads being refused under a ramp. The cells at a ramp's lower end can now take a road.
- Fixed Smart planting placing plants outside a painted region.
- Fixed importing a map file, a file that is too large or a file of another kind failing with a message about an image. The message now says whether the file is damaged, too large, made for a planet this version does not have, or not a map file or Share Image at all.
- Fixed importing a damaged Share Image reporting that it holds no map data, and a Share Image made by a newer version failing without asking you to update.
- Fixed the warning about a part of a map file that could not be restored naming that part by an internal word instead of its name in the export window.

## [1.7.109] - 2026-10-17

### Added

- Added repair for older maps. When a map saved by an earlier version has content that no longer fits this version, the preview marks what will change, and you choose Repair automatically or Repair by hand. You can also Export first to keep a copy of the original.
- Added drag and drop for objects. Press and hold an object in the Objects list, drag it onto the map, and release to place it.
- Added grid lines that follow terrain cells. While you paint mountains or water, the grid lines up with the terrain cells, so you can see exactly which cells each stroke covers. In Settings, Grid lines can also stay on one grid or be turned off.
- Added a landing preview to Measure, Route and Tag chip. Before you press, you can see where the item will go and how big it will be.
- Added zoom to map previews. When you import a map, you can zoom in on the preview to check details and double-click to reset. On touch screens, you can pinch to zoom map previews.

### Changed

- Layers are numbered as in the game: the ground is layer 1, and you can build up to layer 10. Before, the ground was not counted and the top was layer 8.
- Houses, Glenn's Goods and the Omni-Gallery can stand on the beach, as in the game, but not across the edge between grass and sand.
- Annotation zones, routes and measurements snap to half cells, so they can be drawn more precisely.
- In the Default keyboard style, R also deletes the selection.
- Clicking the Chunk bounds thumbnail in Settings tells you whether chunk bounds are shown or hidden.

### Fixed

- Fixed dragging, dropping and rotating a large selection being slow.
- Fixed annotations being lost when you change a planet and choose Bring your build along.
- Fixed map previews in Change a planet and when importing a map not showing annotations.
- Fixed prints on roads often not showing in the 2D view.
- Fixed marks being drawn at the wrong height in the 3D view when you select or move raised roads, bridges and ramps.
- Fixed the row you clicked in the layer panel losing its highlight once the pointer moved away.
- Fixed a horizontal scrollbar sometimes appearing in the layer panel when it is narrow.
- Fixed the caret in Your own recipe not moving when you used the arrow keys.
- Fixed text typed in one Generate category showing up after switching to another.
- Fixed the page going blank when switching Generate categories with reduced motion.
- Fixed houses being placed with their door side against a cliff edge, the edge of the planet, higher ground or water. The door side needs 1.5 cells of level ground before a drop and 2.5 cells before higher ground or water.
- Fixed houses being placed right next to each other. Two houses need at least one cell of open ground between them, corners included.
- Fixed trees being planted right next to a house. A house and a tree need at least one cell of open ground between them, corners included.

## [1.6.1797] - 2026-10-14

### Fixed

- Fixed drawing and moving in Annotations not showing while you dragged. Brush, Erase and Route strokes, and a moved tag chip or annotation, appeared only after another click. They now follow the pointer as you drag.
- Fixed the Welcome back countdown restoring your last session over a map you had just imported by dropping a file onto the page.

## [1.6.1789] - 2026-10-14

### Fixed

- Fixed the Diamond Mosaic Brick Path surface showing stray text and visible seams where its pattern repeats.

## [1.6.1784] - 2026-10-13

### Added

- Added the Station, on the south coast of Taffeh and Hexia. In the planet editor of a custom planet, you can place the Station on the coast and move it in half-cell steps. Importing a planet from a game video places the Station where the video shows it.
- Added surface prints. In Roads, press Switch to prints to paint prints over roads. You can rotate a print and erase it without touching the road under it.
- Added catalog items: the Flower Meadow Path road and the Grassy Ramp.
- Added annotation tags you name yourself. Press Add a tag at the end of the tag row in Annotations. Tags are saved with the map and its share code.
- Added annotation display options. Choose Hide dimensions next to Brush to hide a zone's width and height, or No text under Font size to show no text. Routes have their own line width on the width slider.

### Changed

- Importing a planet from a game video reads grass edges and beaches more accurately, and reads the ground under inland ponds as grass, as the game does.
- Importing a planet from a game video skips a landmark that lies outside the planet and completes, so you can place the landmark yourself. Before, the import failed.
- Letter generation accepts up to 64 characters, up from 6, and wraps lines that are wider than the Area.
- Letters generated with prints have joined straight and curved strokes and sit on a fully paved, level background.
- The Curve shape for drawing an Area works like the terrain Curve Brush: click to place the points the curve passes through, and double-click to finish. Before, you clicked the two ends and then a control point.
- The assistant digs rivers and plants forests the way Smart build does. Rivers run downhill, fall over terrace steps and end in a small pool. Large forests grow as several stands, each with one main tree.
- Ramp and bridge previews show the real model at the direction, height and span it will have once placed.
- Placing and rotating items in the 3D view uses the same bounce and turn as the 2D view.
- Every window has a close button, Cancel sits to the left of the main action, and every button responds to hover and press. The What's new window is wider.
- Clicking outside a menu or floating card only closes it. Before, the click also reached the map or button under it.
- When you switch between terrain tools or between annotation tools, the controls they share slide to their new place. Before, they disappeared and reappeared.
- When you press Stop, rewind or remove in the assistant panel, the confirmation appears next to that button. Rewinding from the plan list asks for confirmation first.
- When the assistant reports a problem, its status card offers the same fix buttons as the banner.
- The assistant's status lines and key setup notes use plainer first-person wording, in every language.
- The build list in Into the game lists the Neighbor Center and the Station under Fixed buildings.
- PetitMaker loads the 3D view, Help, the assistant panel, export and Illustrate this map in the background after it starts, so they open without waiting the first time.
- Objects, layers, the Mountains mode, the assistant and Smart build have one name throughout the interface, in every language. Renamed the map's Notes to Annotations, and the JSON export's Notes switch to Title and description.
- Generated planets lay the street's paving under street-facing buildings. Before, these buildings stood on grass.
- Downloaded file names start with petitmaker- in place of petit-planet-.

### Fixed

- Fixed Taffeh's coastline differing from the game along its west, south and north shores. Grass edges, beaches and the waterline follow the game, and Taffeh maps saved earlier use the corrected ground.
- Fixed the Neighbor Center's size and position differing from the game. On Taffeh and Hexia it stands on a layer-1 mountain. Maps saved earlier open with it in place and with the objects and terrain it covers removed.
- Fixed Medowlyn's Floofy House's 3D model and footprint differing from the game. It takes 5 × 5 cells in place of 5 × 4.
- Fixed roads not going under buildings.
- Fixed flowers and crops not growing on planting surfaces.
- Fixed road patterns, the seams between neighbouring roads, road icons and Chinese road names differing from the game.
- Fixed the rounded corners in a road preview differing from the placed road.
- Fixed Edge Cut leaving a square inside corner where raised water meets a taller mountain.
- Fixed a JSON file with damaged map data replacing your map. Such files are refused.
- Fixed one damaged object stopping a JSON import. The damaged object is skipped.
- Fixed undo and redo removing the Neighbor Center, changing where you can build or losing steps after you import a JSON map with damaged undo history.
- Fixed JSON maps saved by a newer PetitMaker showing only a general import error. They ask you to update first.
- Fixed PetitMaker reopening with the map from before you cleared it, without the undo history that followed.
- Fixed erasing local data in Settings offering to restore the erased map when the app restarts.
- Fixed Bring your build along putting your build in a different place when you switch back between custom planets.
- Fixed objects the assistant turned to an odd angle vanishing when you reopened the map and blocking share codes. The assistant turns objects only in quarter turns.
- Fixed undoing a generation or a Clear leaving the generation settings changed, which made JSON exports and share codes describe a different map.
- Fixed Redo leaving the map different from how it was before Undo.
- Fixed locked layers changing through edits in the 3D view, Edge Cut and Auto Trim.
- Fixed Auto Trim changing hidden layers.
- Fixed the layer panel counting objects on the wrong layer.
- Fixed the layer panel highlighting the wrong layer while you paint mountain over water or a rounded corner.
- Fixed the brush shape and material differing from the toolbar after you create or load a map or leave the planet editor.
- Fixed one click with a wide brush in the 3D view painting a long strip toward the camera when the camera looks across the ground.
- Fixed a stroke interrupted by a system gesture or a second finger changing the map.
- Fixed a second finger landing while you draw an eraser curve losing the points already placed.
- Fixed double-click and double-tap failing to finish a curve on slower devices.
- Fixed moving curve points leaving out the roads and rounded corners the curve had removed.
- Fixed drawing an Area sometimes marking the cell next to the pointer.
- Fixed brush refusal messages showing codes in braces in place of the rule's numbers.
- Fixed Undo and Redo on the left rail skipping strokes while you draw an Area.
- Fixed the grey box under the pointer jumping by whole cells and missing the item under it when nothing is selected to place. It moves in half-cell steps, and a click selects the item or ground inside it.
- Fixed a click on a toolbar, a panel button or the map in the other view clearing the selection after you drag a selected item.
- Fixed rough annotation brush and Erase lines. They offer the same brush shapes as Roads and draw fine, smooth lines at every zoom.
- Fixed routes changing shape after you draw them. A route keeps the line you drew.
- Fixed the pointer showing no grab hand over a selected Tag chip in Annotations.
- Fixed the undo flash for a placement covering more than the object's footprint.
- Fixed highlights piling up in the 3D view.
- Fixed the 2D view missing its starting zoom after you scroll in and out by the same number of wheel notches.
- Fixed the 2D zoom buttons zooming about the whole window, which shifted the map while the assistant panel was open.
- Fixed trackpad pinch and Ctrl+scroll zooming by a different amount than the gesture, and sometimes twice.
- Fixed scrolling over a toolbar wider than the window scrolling the map.
- Fixed pan keys bound to the numpad, Space or the AZERTY digit row not working.
- Fixed Ctrl with the numpad plus key, and hold-down shortcuts bound to Ctrl alone, not working.
- Fixed held pan speed depending on the display's refresh rate.
- Fixed blurry key labels in the Keyboard Shortcuts window at large interface scales.
- Fixed Neighbor Center buildings blocking the 3D camera up close.
- Fixed previews and shadows of bridges, ramps and large items floating above lower ground in the 3D view.
- Fixed the Regional load in JSON exports differing from the editor.
- Fixed maps losing the origin of their AI-assisted and procedural content when reopened or imported, so exported pictures dropped the AI-assisted and Procedural badges.
- Fixed JSON exports of maps generated from a Picture being very large.
- Fixed maps exported with Editor session opening at a different view.
- Fixed the page freezing when you choose an oversized planet file in Import planet. Such files are refused right away.
- Fixed exported pictures leaving gaps when they have no share code or 3D card.
- Fixed Chinese and Japanese descriptions running outside the card in exported pictures.
- Fixed shortened titles in exported pictures cutting characters and emoji.
- Fixed objects the assistant placed on rounded hill corners sitting on the wrong layer.
- Fixed the assistant sometimes placing items on the left or top edge of the map by mistake.
- Fixed the assistant failing to build walls along the coast on Taffeh and Hexia.
- Fixed the assistant not fitting the conversation to what the chosen model can handle. Long conversations could fail the task, and long tasks forgot earlier parts of the conversation too soon.
- Fixed the assistant waiting too long when a provider asks it to retry later. It waits at most one minute.
- Fixed a whole assistant task failing when part of one edit broke a rule. The assistant takes back that part, finishes the task and says what it took back.
- Fixed the picture of a finished task missing the area the assistant edited.
- Fixed assistant approval requests leaving out the details. Sinking a pool shows the pool's corners, a redo shows its number of steps, and drawing a figure names the item its ring plants.
- Fixed Try again restarting at once during a running task. It waits for the task to finish.
- Fixed the assistant's past tasks appearing under the wrong date heading on the day after a daylight saving change.
- Fixed Illustrate this map saving a rejected key without a message. It says the key was rejected and does not save it.
- Fixed Illustrate this map giving no reason when a provider's quota runs out or the chosen style cannot run on this device.
- Fixed the Illustrate this map connection check running forever when the service does not answer.
- Fixed the Illustrate this map export preview ignoring the interface language.
- Fixed Illustrate this map showing illustrations of an earlier map after you edited the map while it was closed.
- Fixed Illustrate this map copying the style sample's content with OpenAI, SiliconFlow, Doubao or a custom endpoint. It takes only the sample's style and draws your map.
- Fixed a failed preview card in Generate spinning forever and disabling New batch and Clear. The failed card goes blank.
- Fixed closing Generate while a chosen preview was being built changing your map and undo history.
- Fixed generated towns on custom planets ignoring the Neighbor Center.
- Fixed a Picture preview that failed to load staying blank until you reloaded the page.
- Fixed a maze's highlighted way disappearing when you switch between the 2D and 3D views.
- Fixed About showing its documents in a different language from the interface.
- Fixed objects from a newer catalog showing the first three letters of their id. They show a question mark.
- Fixed Help and the tour naming buttons and messages differently from the interface.
- Fixed Help in Chinese, Japanese, Russian, Thai, Indonesian and French differing from the English pages. Every language gives the smallest Area a Picture needs.
- Fixed cell, object and step counts reading wrongly in some languages in the Into the game list, assistant approval requests and the selection card.
- Fixed map and tag names containing curly braces showing differently from what you typed.
- Fixed Regional load showing four-digit numbers with a thousands separator, unlike every other number.
- Fixed shortcut tooltips, Facing in the selection card, the version line in About and the Help generation figures writing numbers and punctuation wrongly in some languages.

## [1.5.557] - 2026-10-04

### Added

- Dropping a planet file or a game video onto PetitMaker opens it in Import planet. Import map offers to open such a file in Import planet, and Import planet takes either kind when you drop it there.

### Changed

- Import from a game video now reads MKV and WebM recordings, and longer recordings that keep panning.

### Fixed

- Import from a game video reads recordings of the game window at any shape and size, with or without black bars around it.

## [1.5.532] - 2026-10-03

### Added

- The assistant can read, add, edit and remove notes, and changes only the notes in the region you select.

- Regional load limits how much you, map generation and the assistant can add to each region, and shows how full each region is. You can turn the limit off in Regional load.

- Custom planets let you draw your own planet with Ground, Sand, ponds and the Neighbor Center. Start one with New planet in Change a planet.

- Import from a game video (Beta) reads a planet from a recording of the game's Map. In Change a planet, choose Import planet, then From a game video.

### Changed

- The assistant now suggests a reply more often after a simple question, and question cards close with File it away.

- How it was built and Past jobs now list each step under its plan stage and show what it changed.

- Custom endpoints now work without an API key, and the connection settings now let you search models or type a model ID.

- The assistant panel now resizes smoothly and shows its reasoning as it streams in.

- Selections now open a card with the item's name and buttons to rotate, pick and delete it, sized for touch screens.

- Selections are now marked with corner brackets or an exact outline, and in 3D with their footprint on the ground.

- The right-click menu and confirmation cards, including Erase local data in Settings, now match the rest of the interface and stay inside the window. Menus also work with the arrow keys.

- Notes now previews the brush, lets you undo and redo while drawing, and asks before discarding an unfinished region.

- The Area control for map generation now has a brush, an eraser and width and height guides.

- Keyboard Shortcuts now always lists the keys for the current toolbar.

- Change a planet now shows each planet's map and, before you switch, which parts of your build come with you.

- Path edges now fade more smoothly at corners and narrow tips.

- The 3D view now looks closer to the game, with taller terrain layers and remodeled plants, buildings, bridges and ramps.

- The Light graphics quality now simplifies flower petals and roof decoration and keeps buildings intact.

- Exported images now include the sea around the island.

- Maps and share codes now use a new format that earlier versions of PetitMaker cannot open. Older maps update automatically when you open them.

### Fixed

- The assistant plans only as much as a task needs, asks when there is nothing to build, and keeps the parts of a build that were accepted.

- Urban Asphalt Path joins up across cells, with curbs and white lines that follow bends and junctions. Patterned paths such as Radiant Star Stone Path and Wavy Terracotta Path continue their patterns across cells.

- Chunk bounds on the built-in planets follow the game's 13 × 12 grid.

- Ramps take 2 cells, as in the game. Ramps in existing maps adjust automatically.

- Yunguo's Bamboo Harvest House takes 5 × 5 cells, as in the game. In existing maps you may need to move objects next to it.

- Several item names match the game in English, French, Indonesian, Japanese, Russian and Thai.

- The Neighbor Center uses its in-game name, shown as the Central Plaza in earlier versions.

- Clicking the map takes keyboard focus away from text fields such as search.

- With Motion set to Reduced, loading dots stay still and each Motion preview in Settings shows its own option.

## [1.4.18] - 2026-09-19

### Added

- Notes includes a Measure tool on shortcut 5 that counts cells between two endpoints, including both end cells. Measurements snap horizontally or vertically, lie on the map in 3D, and let you drag either endpoint to resize or flip the number to the other side, while note regions show their width and height as you draw or select them.

### Changed

- Help now starts each page with a short summary and where to find the feature. Instructions and answers stay visible, Notes includes a visual entry guide, and What’s this? now explains controls inside panels and dialogs with a customizable Shift+H shortcut shown after the tour.

- Number shortcuts now follow each toolbar’s order, with Brush shape on 5 in terrain editing and 6 in Notes, and Q cycling the final options group. Keyboard Shortcuts shows the assignments for each toolbar.

- PetitMaker now uses less data on first load and prepares icons and fonts before the loading screen closes.

- The Notes toolbar now uses the same grouped controls as terrain editing, with selection outlines and click targets that follow tags in 3D. You can choose brush shapes, font sizes and route styles directly, and put down a Notes or terrain tool by clicking it again, repeating its shortcut or pressing Escape.

- Picture generation now includes portraits of Heyu, Manna and Tika. Neighbor portraits now use more localized names.

- English object names now match the game terminology for bridges, steps, neighbor houses and selected flowers. Previous names remain searchable.

### Fixed

- The assistant’s reasoning follows new output while you read at the bottom and preserves your position when you scroll up. You can reopen completed plan stages and collapse expanded operation lists.

- Help preserves your reading position while the object search demonstration updates.

- Yunguo's Bamboo Harvest House and Medowlyn's Floofy House have a 5×4 footprint, with matching 3D proportions and space to pave in front of the door.

- You can pave and repaint roads on dry ground beneath bridges between mountains.

## [1.3.17] - 2026-09-18

### Added

- Moving objects in 3D shows the solid model at the destination and a white dashed outline at its original position, helping you see where it will land.
- The eraser offers line and curve shapes with Auto Trim, and keeps the curve footprint visible while you adjust it. With the brush or eraser, drag the first segment or click to place points, then double-click to finish and adjust the curve.
- PetitMaker (Lite) lets you plan maps offline in Xiaohongshu, with terrain and object editing, Planet and Maze generation, 2D and adaptive-resolution 3D views, and local saving in a landscape workspace. Use the tour and Help to get started, then compose a picture with titles, layer previews and 3D views in Save and share to save to your album or create a note, and include PetitGlyph to reopen the map from the picture.

### Changed

- The Chinese interface now displays DeepSeek as 深度求索/DeepSeek in the assistant’s provider selection and setup guidance.
- The terrain toolbar now groups Brush, Eraser, Edge Cut, and Smart build in one compact row, with visible shape and Auto Trim options, separate remembered brush settings, and selected option names expanded when you open the toolbar. The default shortcuts are 1 to 4 for tools, 5 to cycle shapes, and Q to cycle Auto Trim.

## [1.2.46] - 2026-09-17

### Added

- Share images gain protection for original work by keeping the creator's title and description when someone imports a handmade map, makes only small changes and exports it again. You can freely edit those fields in your own exported images recognized by this browser, and in procedurally or AI-generated maps.

### Changed

- The map's title and description are one record shared by the image export, the JSON file and the share code. Type them once in either export window and they travel with the map; The title holds up to 48 characters and the description up to 200. The JSON file no longer carries an author field.
- Every import asks first. Whether a map arrives through the Import window, a paste, or a drop anywhere on the page, a card shows its picture, title and description before anything changes, and warns when the map you are working on would be replaced.

### Fixed

- Images larger than the browser can hold, such as an Original export, import at a reduced size instead of being refused.

## [1.2.45] - 2026-09-16

### Added

- Immersive mode lets you edit the map in full screen on supported browsers, including Safari on iPad. Open it from Settings next to Replay the tour. On mobile devices, the tour's opening card and a menu tip offer a shortcut.
- A menu tip points to Help after you finish the tour.
- The assistant shows a reminder that it can make mistakes while waiting for instructions. Its key setup screen now links to the guide for getting an API key.
- A What's new window shows returning visitors the updates since their last visit. It opens once per version and links to the full changelog in About.
- PetitMaker can now be installed as an app on phones and tablets through supported browsers. Launch it from your home screen to edit in its own landscape window.

### Changed

- The assistant's visible reasoning now follows the language of your messages, as its replies do.
- Phones and tablets in landscape use a smaller default interface size to leave more room for the map. The UI scale slider adjusts its upper limit to fit the current window.
- The browser compatibility notice now covers outdated browsers as well as in-app browsers, with download links for the latest Chrome and Firefox.
- Version information copied from About now includes browser details to help with troubleshooting.
- The station has been removed from the facilities shelf, search results and the assistant's placement options. Existing maps keep any stations already placed.
- The interface, Help and documentation now use consistent terms for planets and editing features.
- QQ feedback has moved to the PetitMaker channel, linked from About and the Contact page. About also offers email alongside GitHub Issues.
- The contact email for privacy, security and other requests is now [petit.maker@outlook.com](mailto:petit.maker@outlook.com).

### Fixed

- The assistant's Thinking effort control appears for supported models even when model information is slow to load or unavailable.
- Mobile windows, the assistant panel and the loading screen fit the visible area when browser toolbars are shown. Tall windows scroll internally to keep their contents accessible.
- The keyboard shortcuts window fits small screens, keeps the keyboard visible where space allows, and has a close button.
- Tour cards fit screens with limited height. Cards, the assistant character and sliders are also positioned correctly in older Android browsers.
- The assistant character stays in place when you open and close Help pages containing editor illustrations.
- Browsers that cannot run the app show a compatibility notice with browser download links. If part of the app fails to load, a message offers a reload.
- The map view recovers from graphics interruptions, including blank maps or dark 3D views when returning to a background tab.
- Original exports preserve the same image dimensions across devices and show progress when exporting large images on devices with lower image-size limits.
- Exports from older browsers correctly include the title, description and notes.
- Devices that do not support 3D show it as unavailable, and the tour skips the related steps.
- Touch gestures in the 3D view and on curve handles control the map without triggering page scrolling or refresh.
- Autosave saves pending edits when you switch away from the tab or put the browser in the background.
- Saving assistant settings works in private browsing without disrupting the panel.
- Map generation reports processing failures so you can retry. Built-in illustration tasks that take too long stop with an error message, and the style list shows the options your device supports.
- Older Safari versions correctly handle annotation dragging and assistant tasks, and display the background color of the assistant's paused-task card.
- Android controls use the app's tap feedback, and scrollbars retain their rounded appearance across browsers.

## [1.1.15] - 2026-09-15

### Added

- Open GitHub Issues from About or click the Chinese-language PetitMaker QQ feedback group card to copy its number. The Contact page also lists the group.

- Pick an object, road, mountain, or water sample directly from the map with the selection eyedropper. Its placement tool and matching bottom panel open so you can keep building without searching the catalog. A compact toolbar keeps selection actions readable at every map zoom in 2D and 3D. Objects limited to one per map are excluded.

### Fixed

- Assistant setup lets you choose the provider and region for keys whose format is shared by several services. Connection checks use your selected endpoint.

- Space-drag panning remains available after selecting an editing mode or using view and undo/redo controls, without repeating the last button action. Holding the pan key immediately shows the move cursor, and releasing it restores the tool cursor. Keyboard focus outlines clear when returning to pointer input.

## [1.0.51] - 2026-09-13

### Added

- The About window and About page show an acknowledgements row for community members who supported the project.
- JSON export has a separate planning-annotations option, enabled by default. Turn it off to save the map without annotations while keeping the working map intact.

### Changed

- The About window uses a wider layout on desktop: the brand and version across the top, the team and acknowledgements beside the documents and support links, and the disclaimer along the bottom. Narrow windows keep the single column.
- Export previews use one loading indicator with animated task labels.
- Annotation chips can be selected and moved while the chip tool is active. Select a note before dragging it. Workshop and Ranch are no longer offered in the tag list; existing notes remain readable.
- Selected regions are easier to distinguish in the 2D view.
- Updated legal pages and sharing guidance with clearer explanations of saved data, optional online features, content responsibilities and asset permissions. Chinese wording is more natural, with equivalent updates in English.

### Fixed

- Centered lettering in annotation chips and numbered badges, restored the complete selection outline around chips, and made existing labels follow language changes.
- Selecting a region for the assistant temporarily hides the editing panel and restores it afterward, keeping its previous settings.
- The region highlight used for scoped generation and the assistant now follows you between the 2D and 3D views instead of disappearing until region selection is opened again.
- Sharing as an image with the grid on no longer bakes the region highlight into the picture.

## [0.11.10] - 2026-09-11

### Changed
- The assistant's undo reaches only the edits it made in the current job; earlier manual work stays in place. In checkpoint mode, area clears, road networks, delegated tasks, and undo ask for approval on every call, including after a plan is approved.

### Fixed
- A key pasted on the connection screen is tested only against the built-in providers whose key format it matches. A saved custom endpoint receives a key only when you choose it.

## [0.10.49] - 2026-09-11

### Added

- Patreon and Afdian support links on the project page and in About.

### Changed

- About lists the team first, with sponsorship below the legal documents and a GitHub link below the version details. Graphics diagnostics are removed.
- Mountain Smart Build sprays local mounds: hold to build higher terraces or drag to grow a ridge, with one undo step per stroke. Roads connect chosen points or building entrances, using legal bridges and ramps when they improve the route and keeping crossing approaches aligned. Rivers support adjustable bends, pond connections and waterfalls. Previews include support and crossings, and adjustments can be undone separately. Each terrain surface has one action directly on its Smart Build button; Connect all is removed from the road toolbar.
- Image generation accepts regions from 7×7 cells, with more detailed sampling for small regions. Regions with both sides at least 20 cells keep their existing output.
- Generator thumbnail errors use shorter, consistent area messages with a clear warning badge above the text. The area pill keeps showing the selected cell count without repeating the error.
- Planning notes use a fixed set of fourteen tags instead of typed names. A zone carries one tag, and the text note is replaced by a tag chip. Saves and share images from earlier versions open with untagged zones and without their text notes.
- A zone can be drawn in several strokes: strokes gather into a draft until Done, a stroke that starts inside a zone extends it, the eraser removes cells, and a click inside a zone selects it even while a brush is active.
- Routes can be drawn with one drag and keep adjustable anchors; pressing near an existing route selects it.
- The Connecting the agent help page walks through getting an API key from each supported provider, with links to the provider consoles, and answers who bills for the agent's use.
### Fixed

- Floating toolbars and color strips allow canvas strokes to start in their shadows and gaps while keeping the controls interactive.
- Large interface scales and narrow windows reposition corner actions and fold the lower controls before moving expanded layers aside. Undo and redo stay aligned on the right; each scrolling row clears only the controls at its height. The displayed scale fits the available workspace while preserving the saved preference.
- Brush sliders align with their tool rows and keep their hover readings visible. Image-generation sliders use the same track length as other generators.
- Small interface text adapts its weight to its visible size, display density and language, while normal text and headings retain their emphasis.
- The assistant character follows window and interface-scale changes without remaining at its previous position.
- Text generation preserves detached marks and counters more reliably and avoids unnecessarily thick junctions in small regions.
- Terrain painting and erasing now target the block beneath the pointer in both 2D and 3D, keeping the ghost and edit aligned.
- Assistant edits that are only partly rolled back now report the changes kept on the map and include them in edit counts.
- Assistant Stop and Pause respect pending approvals and waits between edits. Cancelled streams cannot overwrite a new session, and an unshortenable context overflow ends with an error instead of repeating requests.
- Malformed saved assistant events now open the existing recovery flow instead of breaking session restoration.
- Help opens without generating or capturing illustrations below the visible page; demos start after the entrance animation. Deep links scroll once the destination section is mounted.

## [0.9.334] - 2026-09-04

### Fixed

- Text generation now fits font strokes to the selected region, including small rectangles such as 5×5 and 5×6 cells. Letters and digits retain their gaps, enclosed spaces, and lowercase details; larger text keeps the font's curves and proportions. Dense characters receive stronger stroke checks, emoji retain contrasting interior details, and mixed text is fitted by character type. Input preserves joined emoji and combining marks and supports Chinese and Japanese composition.
- Painting roads on maps with large road networks no longer stutters. Picture candidates based on road materials also generate faster because edge-fade geometry is no longer recalculated repeatedly for the entire connected surface on every brush frame.
- Flowers and shrubs can now be planted on the Garden Stone, Park Stone and Simple Flowerbed paths, matching the plantable surfaces in the game.
- When the Keyboard Shortcuts window is narrower than the keyboard layout, a visible horizontal scrollbar now provides access to the full layout.
- When the object shelf's category names are wider than the room and the row scrolls, choosing a name near the far end no longer snaps the row back to its first name; the chosen name stays in view.
- Authorship records are now preserved consistently. Changing planets carries provenance with transferred content; moving or rotating an object retains its author; repainting a cell with identical content does not change its author; share-image imports retain their AI and procedural disclosures; and save imports reconcile provenance with the content that loaded.

### Changed

- The international website moves to [petitmaker.cc](https://petitmaker.cc/). Page titles and search metadata follow each deployment’s language, with updated canonical URLs and sitemaps.

- Importable share images use a shorter, fixed-height PetitGlyph ribbon with four sage tones and no text inside the code. Improved error correction makes resized and recompressed images easier to recover. Very dense maps include a recommendation to share the original file. Version 1 and 2 share images remain readable.
- Generating an island now plans faster, most visibly on lower-end machines, and the result for any given seed is unchanged.
- Returning to a generation type now restores its existing candidate cards immediately instead of rebuilding them. Custom recipe numbers are also restored for procedural, letter, and picture generation.
- Each generation type now keeps its own candidate batch and recipe number. Requesting a new batch for one type does not change another type's candidates.
- Painting roads recomputes only the surface under the brush instead of every road surface on the map, so paving stays smooth on maps already dense with streets.
- The startup wordmark now follows the deployment target. The international site uses the English wordmark and the mainland-China site uses the Chinese wordmark throughout startup.
- Settings now includes a visual preview of the current keyboard bindings, with each key colored by function category. The preview updates when bindings change and opens the Keyboard Shortcuts window when selected.
- Undo, Redo, and the two interface-scale commands can now be reassigned on the Keyboard Shortcuts page. Interface-scale shortcuts remain available while a dialog is open; shifted forms of their assigned keys remain reserved because they share the same physical keys.
- Scrolling now zooms the 2D map around the pointer, matching 3D navigation. Mouse-wheel steps, touchpad scrolling, pinch gestures, and horizontal scrolling all zoom; right-button, middle-button, Space-drag, and keyboard controls continue to pan.
- A plain export with all optional sections disabled now contains only the map, without a card border. When per-layer previews are disabled, the map uses the full card width. Every exported image includes an attribution band and app logo.

### Added

- Three paths newly added to the game join the catalog: Maizeglow Brick, Tilled Soil and Rustic Dirt. An old save or share code paved with the retired plain dirt road now loads as the Rustic Dirt Path, the game's own plain track.
- A built-in Help Center, available from Help in the menu, covers getting started, camera controls, building tools, generation, planning, saving and sharing, the Agent, and settings in every supported language. Its demonstrations run the editor on a real map region, and interface figures use live controls. Search covers pages and questions; the question-mark button enables a context-help mode that opens documentation for the selected control.
- A plan-notes layer for whole-island planning: paint named, numbered zones, place text labels (map lettering or a colored chip), and draw route arrows whose anchors stay adjustable after the line is drawn, with the same direction handles the terrain curve brush has. A zone's caption is its grab handle; Ctrl-click or a Ctrl-drag band gathers several notes, Ctrl+A takes them all, and a gathered set moves, recolors and deletes together; gathered zones can merge into one. Everything lives on its own layer with an eye and a lock in the layer panel. Notes render in both the 2D and 3D views, follow the terrain in 3D, save with the map and importable PetitGlyphs, and can be shown or hidden in the exported picture independently.
- When exporting a 2D share image, the map can now be restyled as an illustration. Built-in procedural and on-device model styles draw locally without an API key or network request. Online preset styles and a custom description use an image service selected from the current provider menu and connected with your own key. Every model-drawn picture, local or online, carries a small corner mark noting that AI drew the illustration; purely procedural pictures do not. All styles stand in one list with a render-time meter, and several takes can be generated per session, compared with the original, and swapped before export. Asking a built-in style again draws a fresh variation rather than the same picture.

## [0.8.39] - 2026-08-27

### Changed

- **The share picture waits for you to finish typing.** While editing the title or description in the share window, the preview used to redraw on every change, which with an IME meant on every keystroke. It now holds still until the text has stopped changing for a second, then updates once, and it no longer blanks to a loading spinner while the restore strip rebuilds for a new title.

- **The object shelf remembers your selection.** Switching to another mode to sculpt terrain or lay water used to reset the shelf to its first category. Coming back now reopens the category you were in, with the item you had selected still armed and ready to place.

### Fixed

- **Ramps place evenly on every side of a hill.** The edge detection favoured a cliff's right and bottom: a ramp could hug the right end of an edge but not the left, and aiming onto the plateau reached deeper from the south and east than from the north and west. All four faces and both ends now accept the same positions.

- **Safari draws the hairline edges the way other browsers do.** The thin outline on the round buttons, name pills and drawn controls rendered about twice as wide and soft in Safari, and fragments of it could linger on the map while a button's name pill opened and closed. The edge is now crisp and nothing is left behind.

- **Every screen-reader label speaks the interface's language.** Two labels were hardcoded in English whatever the locale: the export help bubble's button and the curve tool's draggable points. Both now translate with the rest of the interface.

- **The motion demo's pinwheel spins on its own centre.** The fan in Settings turned about a point just below its hub, so it wobbled instead of spinning; it now rotates exactly on the hub.

## [0.7.781] - 2026-08-26

### Added

- **A new assistant panel.** The assistant is a standing column beside the map now, not a chat window. Its desk carries one card that says what the session is doing (waiting for an order, thinking, building, holding, or stopped), and the record beneath it is a paper trail: the order you gave, a plan you can approve stage by stage, one line per step with what came of it, and a receipt when the job settles. A step the game's rules refused says so in your own language, with the rule's own category leading the reason. The receipt turns over to show what was built and what a rewind would take back. With no key held the panel rests instead of asking for one: the assistant sleeps at her desk, the card wears a beta tag, and the board beside her shows the kinds of order she would take, with one Connect button into the setup form. Before signing off on a build, the assistant reads its work once against your order's own words and repairs what falls short, and its building knowledge is written from expert players' finished maps, so what it composes follows the way people actually build.
- **The assistant panel can be docked to either side of the window.** A round button on the panel's top corner pins it to the side of the screen, where it stands the full height of the window, and the rest of the editor moves over and fits itself into the room that is left, at one size: the mode row, the bars, the corner controls and the panels all scale together rather than being covered. Docked, that button and a second one below it stand at the panel's top right whichever side it is docked to, and only the card beside them keeps clear of their spot: everything below runs the panel's full width, the keyless rest stands all of its example orders at once, and the idle sketch card sits down by the message box. The second button moves the panel to the other side, and the whole interface changes hands with it. The record gets the height the panel used to give up to the bar below it. Both choices are remembered, so an editor that was left docked on the right opens docked on the right the next time the assistant is pressed. A window too narrow for the interface beside the panel sets it free again and says so, and docks it back when there is room; the control stands and explains itself meanwhile.
- **Docking reads as the interface sliding aside to reveal the panel underneath.** The floating panel folds away with the assistant, together, and only then does the rest of the editor slide over, carrying the panel into view as the ground it was standing on all along. The panel slides in behind the leaving interface rather than lying still under it, so the two read as two layers parting and settling flush. Undocking runs the same way round: the interface comes back over the panel, and the floating one unfolds again from the assistant's own corner, with her. Moving the dock to the other side is one crossing rather than two slides: the interface passes over the panel without stopping in the middle, and the panel changes ends while it is covered.
- **The map holds still through all of it.** The island keeps its place on screen while the editor slides aside and while it comes back, in both the flat view and the 3D one, so nothing jumps at the moment the map settles into its new width.
- **You choose how closely the assistant is watched.** Ask before every edit, ask only before a wide one, or let it work. A question stands as a card in the record with the plan or the call it is about, and answering in words instead of pressing Approve sends the words as guidance and cancels the call. A run of answered questions folds into one small deck where it stood, showing the count and the newest verdict; a press fans it back out, and the question still waiting always keeps its full card.
- **Every take-back is offered where the work is.** A settled job offers to rewind the whole job, and a plan's steps offer to rewind to any one of them, each behind a confirm that says how many steps come off the map and how many of them are yours. A job built on a different map offers nothing, and says why.
- **The assistant can be steered while it works.** Sending a message during a job queues it as guidance for the next step rather than starting a second job, and a queued note can be taken back before it is delivered. Stop asks first, on the card, and a stopped job keeps whatever it had already built.
- **Nine platforms, and any OpenAI-compatible endpoint besides.** The setup screen takes a key, works out which platform it belongs to, and checks it quietly on its own once you stop typing, with the model row naming what the connection will run. A key it cannot place is offered a chooser rather than a guess. A custom endpoint can be pointed at any compatible server, including one on your own machine.
- **The assistant sketches ideas on your island while it waits.** At rest the panel draws one proposal at a time on tracing paper over a photograph of the open map: a lane where nothing has a road to it, a pond in a hollow, a stand of trees on a bare slope. Pressing one puts it in the composer as an order, ready to send or to edit, and sends nothing by itself.
- **An order can be as long as it needs to be.** The assistant's message box grows a line at a time as you type, up to four, and then scrolls. Past that a button beside it opens the same field as a floating card with room to write a whole paragraph and read it back; closing the card puts the field back in its place with everything you wrote. The button appears only once the text no longer fits, and the card and the box are never both on screen: one field, at the size the order needs.
- **A clearer Settings panel.** Everything now sits on one card, and most settings show their effect instead of describing it: the map toggles and the quality choice are small pictures of a map, the size slider scales a sample as you drag, and each motion option demonstrates itself. Languages are listed in their own names.
- **Motion, grid lines and chunk boundaries are now remembered across visits.**

- **The welcome tour covers the 3D view, and shows each gesture rather than describing it.** The tour now stands the map up in 3D partway through, explains how to look around there (right-drag or middle-drag turns the island, left-drag moves across it, and the wheel brings it closer) and says that every tool works on the 3D surface, then lays the map flat again before it ends. The steps that teach a movement now carry a small drawing that performs it on a little map: the pointer, the mouse key it is holding, the trail it draws, and the map panning, turning, coming closer or taking a brush stroke under it. A step that works with any mouse button demonstrates them one at a time, a whole gesture each, so nothing reads as three buttons pressed at once, and a scroll is drawn as a rolling wheel rather than a held one. Under reduced motion each drawing stands at the end of its gesture, with the trail drawn and the key that was held still filled, so the instruction survives without the loop.
- **Pictures can be paved, or planted with one family.** A picture's material row offers Paths beside Mountain, Water and Mixed: a picture matched against the game's own path surfaces, laid as flat ground with a drawing on it. A picture can also be planted with flowers only or trees only, which matters in game, where a tree stands far taller than a bloom and a picture tiled with both at once reads as a mess. Paving is quick even on a picture that paves every cell: a picture 160 cells across lays its paths in a fraction of a second.
- **Mixed builds a composition, not a palette.** The Mixed material builds a picture's ground out of terrain, mountain and water both, so an area that is genuinely blue becomes a real pond, and then sets flowers at the points that carry the picture: where it changes most, and where its colour is furthest from anything the green ramp can say. Trees are left out of it, since a tree stands far taller than a bloom; a picture that wants trees asks for Trees.
- **Generate builds a designed island.** The island kinds now run a new generator that builds the way a player does: it lays out places around the plaza, gives each a look-out and a mountain behind it, threads a road hierarchy through them (wide streets to the buildings it must reach, narrower ones to everything else, no dead ends), terraces the ground the town stands on, and composes each place in one palette. Every building and facility in the catalogue appears exactly once, which the old generator did not manage.
- **Naturalness is now Scenery richness.** The slider means what it always moved: how full a place the island is. Turn it down for a flat garden town with flower beds along its streets; turn it up for a terraced island with water on every layer, orchards and a set piece written into the far wall. Earth, Water and Mixed still mean what they are named after: Earth gets no water at all, Water spends more of the island on it.
- **The map says which planet you are on.** Arriving on an island now shows a small notice at the top with the planet's picture and name: at startup, when a saved session is restored (where it adds that your last progress is back), and after a planet change (where it reports what the move cost). It puts itself away after a few seconds, never covers an error message, waits for the welcome tour to finish, and carries a Switch planet button straight to the planet chooser.
- **A boot splash that prepares the art up front.** On the first visit of each release, a small island builds itself tile by tile while every icon, cursor, interface graphic and font downloads, with a progress button tracking the real count; the splash then slides away as the editor slides into place. Later visits skip it, and the skip is verified against the browser's real cache: a hard reload or an emptied cache brings the splash back, since the assets genuinely need downloading again. While the code itself downloads, the page shows the app's cream ground with a quiet pulse instead of a white screen.
- **A 3D quality setting.** Settings now offers Auto, Full and Light for the 3D view. Auto keeps the automatic choice: machines without working graphics acceleration get the lighter picture. Full and Light pin it, for a machine the automatic choice misreads, or for accepting a slow full-quality view long enough to take a screenshot.
- **About names the graphics mode your machine is using.** Under the version line, the About window now shows one quiet line: whether the browser is drawing with hardware acceleration or in software, and what the graphics device calls itself. A report about the editor being slow can quote it directly, with nothing to look up first.
- **The 25 in-game path surfaces, with their real tiling.** The road picker now carries all 25 path surfaces from the game, each drawn with its own tile art rather than a flat colour, in the 2D and the 3D view alike. Every swatch shows the surface itself, and hovering one gives its name.
- **A model the endpoint does not serve now says so, and offers the model row.** A request refused because the model is not there used to end in a general "something went wrong" notice with nothing to press. It now names the model in the sentence and its one button opens the assistant's settings, where the model is chosen, instead of offering another attempt that would ask for the same model again.
- **Changing the model, the endpoint or the provider while the assistant is working says which job it affects.** A running job keeps the connection it started with all the way to the end, so a change made mid-job does not swap the author of a piece of work halfway through, and a short note says the change applies to the next job. Nothing is dropped: the next order you give uses it.
- **Changing the endpoint address checks whether it still serves your model.** If the new address lists its models and yours is not among them, the assistant switches to that address's own first model and says both names, so the change is visible and one press away from a different choice, rather than failing on your next order. If the address answers without listing anything, your model is kept and the row says it could not be verified. The endpoint field now sits above the model row, which is the order the two depend on each other in.
- **The busy pointer is the editor's own now, and it turns.** While a long operation runs behind the app, the pointer shows the set's arrow with a small ring of beads circling at its shoulder, in place of the operating system's spinner, so the wait wears the same art as everything else. The ring keeps turning under reduced motion, since a progress sign that froze would read as a hang.

### Changed

- **The mainland site loads under the Chinese wordmark.** On petitmaker.com.cn the loading screen and the boot splash show the Chinese masthead whatever the interface language, matching the site's own title; the global site keeps choosing by language.

- **The assistant opens where her button was, and there is only ever one of her.** Pressing the assistant expands the panel behind her: she stays exactly where she was standing, the panel unfolds from her own corner. The box drawn around her while the panel was shut is gone, so she stands on the island itself, and she lifts a little under the pointer to say she can be pressed. Pressing her again folds the panel away.
- **The assistant always starts folded away.** Opening the panel is no longer remembered between visits: the editor opens on the map every time. The session itself still comes back, so a job you left standing is where you left it once you open her.
- **The assistant's connection screens no longer show a message box.** While she is asking for a key, walking through the connection steps or standing on the settings card, the field that takes orders is not drawn at all: the screen's own button (Connect, Back, Try again, Done) is what stands at the foot of the panel. Previously a dead message box stood under those screens inviting an order the panel would not take.
- **New pointers, one size and one arrow, sharp on every screen.** Every cursor the editor draws is one small vector file now: the arrow, the text caret and the Ctrl marks as true geometry, and the painted hands, move cross, turn arc and refusal sign carried inside at double resolution. The browser paints each at the density of the screen it is on, so the set stays crisp on an ordinary display, a high-density one, and over the scaled interface alike, and it holds one size everywhere: the pointer over a button matches the pointer over the map, and scaling the interface with Ctrl and plus or minus never resizes it. One yellow arrow serves every pointer that points, in place of the blue, yellow and green ones: what a tool may do where you are aiming is said by the preview under the pointer, not by the pointer's colour. The whole set also stands a step larger than before.
- **The generator offers one island, not three.** Land, Isles and Lakes were three biases of the same generator, and keeping three looks good at once cost more than the choice was worth. There is one Island now, built in the style the reference maps describe, and how much sea it holds is the richness slider's business like everything else about how full a place it is. Maps saved under the old kinds still open and still regenerate as themselves.
- **The previous island generator has been removed.** Every island is built by the new generator now, and the older one it replaced is gone from the program rather than kept beside it. Nothing you have saved depends on it: a save file and a share code carry the map itself, not the recipe that made it, so an island already built opens exactly as before. A recipe number written down under the old generator now builds a new island in the current style rather than the one it used to make.
- **An imported picture is fitted to what it draws, not to the frame its file came in.** A sticker photographed on a sheet of white is mostly white, and that white builds nothing: the picture used about a quarter of the area you painted and the rest of it went on cells that stayed empty. The blank border is dropped now and what is left is fitted again, so the same picture comes back at about twice the size and its features are legible where they used to be a smudge. A picture that already fills its own file is left exactly where it was, and nothing inside a picture is ever cropped.
- **The tallest layer moved from Letter to Picture.** A letter has no height to set any more, so the slider left that mode. A picture's heights are its colours, so there it means the depth of the colour ramp. It stands beside Contrast on every picture, dimmed and reading n/a while the picture is tiled with items rather than coloured in terrain, so changing the material never moves the controls around it.
- **A picture can be scoped to a circle again.** The scope screen offers the circle beside the rectangle for pictures, as it does for letters: a circled picture keeps its middle and gives up its corners, which is a vignette rather than damage. The figures with no interior to speak of (a brushed blob, a line, a curve) are still not offered, since a picture drawn in one comes out full of holes.
- **Smaller regions can hold a letter or a picture, and each card decides for itself.** A picture now asks for a region 20 cells across instead of 32, and text 5 instead of 16; the region brush lets you paint one that small too. In a small region the cards no longer stand or fall together: each one draws its own letter and offers it if it survives, so an E or an L is built in five cells where an M or an X says it needs eight to keep its strokes apart. A row of letters wants 10 cells per character, since the gaps between them close before the strokes do, and Chinese wants 14, its characters carrying six or seven strokes where a letter carries three. Every one of those is said before generating rather than after, and a run that could not build any of the word now says that too instead of quietly doing nothing.
- **The ready-made pictures are the game's neighbours.** The picture mode now deals the fourteen neighbour portraits, plus the app's own logo, so it can be tried without a picture on hand. A portrait is what the mode is best at: a large face in a few strong colours still reads when it is rebuilt out of a few hundred cells, where a small item sprite is mostly outline and outline is the first thing to go. Each card shows the neighbour's own name, in Chinese where the game has one.
- **New project is now Change a planet, and your island can come along.** The menu row that started a new map opens a planet chooser instead: the planet you are on shows what you have built on it, and choosing another asks whether to bring that build along or start fresh there. Bringing it along moves everything to the new island and checks it against the game's rules on arrival; whatever the new coastline cannot hold is removed, and the arrival notice says how much. Switching cannot be undone, so export first if the map matters.
- **The plain colour road surfaces are gone, replaced by the game's own paths.** The four flat-colour roads (dirt, stone, brick and slate) had no counterpart in the game, so a layout paved with one of them could not be laid down there. They have been removed, and the road picker now offers the 25 real path surfaces only. Maps you have already saved, autosaves and share codes convert as they open: each old road becomes the in-game surface closest to it in material and colour, so an island keeps its layout and becomes buildable. The overgrown dirt path is the one surface plants may stand on, so a flower bed can run along it the way it does in the game.
- **The build tools preview themselves as the artist's cell card.** The brushes, the eraser, the trim tool and Smart Build used to show a flat wash in the colour of what they were laying; the pointer now carries a small rounded card with a glyph naming what is being laid, green where the press would be accepted and red where it would be refused. The rotate-your-device notice likewise shows the artist's own drawing of a phone mid-turn instead of a code-drawn arrow.

### Fixed

- **The object shelf's forgiving search starts its matches on word boundaries.** A scattered match could begin mid-word, so a short query surfaced items whose names merely contained its letters somewhere; a match now has to start where a word starts.
- **Starting to work with the assistant answers the restore offer.** Opening the assistant's panel only hid the offer to bring back your last session, and closing the panel brought it straight back; opening the panel now declines it the way choosing a mode or pressing OK already did.
- **Exporting a share image is faster on every machine.** The encoder now reads the picture the painter already finished instead of copying every pixel out and back in through a second canvas, which cost seconds at export sizes on machines without graphics acceleration.
- **The mainland site's privacy policy describes its own hosting.** The "where data goes" section named the global site's network and said requests from mainland China are served from outside it; on petitmaker.com.cn it now names Alibaba Cloud's edge and says such requests are ordinarily served within the mainland. Each deployment's policy states its own facts, and the policy version steps to 1.2.
- **A crafted map file can no longer smuggle free text into the assistant's map readings.** The JSON importer already refused objects with made-up item ids; it now also replaces an object id written outside the app's own alphabet, closing the other field a hand-edited file could hide instructions in.
- **The right-rail buttons say their names in every window.** Hovering undo, redo or a view button opens a small plate carrying the button's name; in narrower windows and at larger interface sizes the plate never appeared, and where it did the name could run off it. It now seats the full name in every arrangement and every language.
- **The map keeps its view through a window resize.** Changing the browser window's size used to hold the map by its top-left corner, so what you were looking at drifted toward an edge and could end up half out of view, most visibly with the assistant's panel docked. The point at the centre of the map area now stays at the centre, at the same zoom, in the flat view as the 3D view already did.
- **System cursors: the hand over the map rests open now.** With system cursors chosen in Settings, macOS drew the pan tool as a permanently closed hand. It stands open at rest and closes only while the view is actually being dragged.
- **Smart Build can no longer fall silent for the session.** An unexpected failure while a press landed used to leave every later press doing nothing until the page was reloaded; it now reports that nothing was built and the next press works normally.
- **Generation no longer hangs when a background worker fails to start.** Candidate previews and Smart Build presses fall back to the main thread instead of waiting forever.
- **A right-click puts away a half-drawn curve,** the same way it puts away a road-link mark.
- **The assistant's block no longer wears the selected mode's splat.** Opening the assistant left the yellow blob that marks the armed build mode standing under her block, and the panel is narrower than the blob is wide, so a wing of it showed past the panel's top corner for as long as the panel was open and read as a sixth mode nobody had chosen. The panel standing under the block is what says the assistant is open.
- **The bottom bars no longer let the map move through them.** Scrolling the road-surface row between two tiles used to zoom the map, and a wheel or drag over the shelf's dark backing band reached the map underneath. The rows and the band now keep that input to themselves; the map still pans and zooms everywhere it is actually visible.
- **A refused water stroke says which layer would work.** Painting a waterfall with a layer left armed from an earlier edit was refused for the right reason and no useful one: the game asks a fall's side walls to reach exactly the water's own layer, and nothing in the message said the water was aimed a layer too low. Where the ground under the stroke leaves exactly one layer that would hold it, the refusal now names that layer. Where none or several would, it still says what the rule said, since a list of layers is not an answer. The stroke itself is unchanged: it lays the layer you chose or refuses it, and never moves your water somewhere you did not ask for.
- **Bold text lightens where the screen cannot hold it.** The heaviest weight fills the gaps between its own strokes once the glyphs come out small, so a bold label on a 1080p screen read as a smudge rather than as emphasis. Text now takes the weight its actual size on screen can carry: at a comfortable size it is unchanged, and below that the heavy weight steps down to bold, and then to medium. Chinese and Japanese step earlier, since a character carries several times the strokes of a letter at the same size.
- **Generating inside a painted region now works over terrain that is already there.** Painting a region across part of an island or a picture you had already built and generating into it did nothing at all, however many times it was pressed. The reason was at the boundary: the ground outside the region stands on the cells inside it, since a tall mountain needs a full 3x3 of support beneath it and a raised pond needs its banks, so emptying the region left the map illegal at cells the run had never touched, and the whole run was taken back on the spot. A run confined to a region now settles its boundary before it lands, giving back only the ground the terrain outside genuinely stands on and building normally everywhere else. Taking a generation back inside a region failed the same way and is fixed with it.
- **A region that cannot be built in now says so.** A region painted deep inside a tall mountain is ground the terrain around it stands on, and only what those surroundings need may be left there, so a generate press inside one builds nothing at all. It looked exactly like the failure above. Such a press now says why, and what to do instead: paint the region over lower ground, or widen it so it takes in the high ground as well. A region the generator was free to build in, where the design simply put nothing, stays quiet as before.
- **Panel and window text is no longer smaller than the interface around it.** Some text in the settings, About, keyboard and export windows was set as small as 10 px, well under the smallest size the main interface uses, so the chrome around the map read comfortably while a window standing over it did not. Nothing in a panel is set below the interface's own small-print size now. Sizes only moved up, and no window changed its layout.

- **Small letters keep their shape, and a straight stroke comes out straight.** A letter is built out of whole cells, so where its strokes land on the grid decides whether they survive at all: a bar sitting half a cell low was two rows of half coverage and simply vanished, which is why small text arrived with pieces missing. The letter is now placed at whichever alignment the grid can hold. The pass that used to trim every stroke to a target width is gone with them: it was taking the cell that squared a corner, stepping a straight stem sideways where another stroke met it, and shortening strokes at their ends. A letter is now built as the font drew it, so a line comes out a line and a diagonal comes out a clean slope.

- **The Water material builds water.** Asked for water, a picture came back almost entirely green: the one blue was a single entry among eight greens, so only an area that happened to be blue ever won it, and a picture that was not blue got none at all. The picture now stands in terrain with water as its inner material: its light areas become the water inside it, its outline stays land so every pond has a bank, and the ground around the picture is left exactly as it was. A picture of one flat colour becomes a lake in its own shape.
- **A picture is told in the whole colour ramp again.** The tallest-layer setting was shared between the generator kinds, and the shelf opens on the maze, whose walls stop at layer 3. That ceiling followed you into the picture kinds, so every picture arrived flattened into three shades of green without anybody having touched the slider. Each kind keeps its own setting now.
- **A card whose region no longer fits refuses instead of building the last one.** Painting a region too small for a picture blanks the cards and says why on them, but a click on a blank card still built the picture the previous region was fitted for. Those cards now stand where they were, dimmed, and refuse the click.
- **The scope screen says its minimum in words.** With a region shorter than the picture needs, the Done button showed an internal name instead of a sentence. It now says how many cells a side are needed, in every language.
- **A minimum-size region can be drawn against the edge of the map.** Dragging out the smallest region a picture allows near a margin grew it off the map, and the part beyond the edge was dropped: the region came back short of the very minimum that pushed it there, however far it was dragged. It now grows away from the margin instead, so the smallest allowed region can be drawn anywhere, corners included.
- **The interface keeps one set of proportions at any window size.** In a browser window shorter than the full screen (a maximized Chrome on a 1080p display leaves about 870 pixels of page), the frame's blocks and buttons stayed at full size while every window, notice and the export sheet shrank with the window's height, down to text too small to read. Both now follow the same measure: in any window at least as large as the one the layout was judged in, everything is drawn at its designed size, and in a smaller window the whole interface shrinks in step. On a taller display the windows no longer grow past that size either, so the editor looks the same on a laptop and on a large monitor. UI scale in Settings, or Ctrl with plus and minus, still resizes everything for anyone who wants it larger or smaller.
- **A letter stands on the ground it is written on.** Text used to be built as a terraced pile: its outline sat a layer below its body, which read as an edging around every glyph, and a stroke too narrow to have an inside never reached the upper layer at all, which read as holes through the letters. Writing over a mountain also cut into it instead of standing on it. A letter is now one clean layer on the region's own surface. Where part of a word cannot stand there, because it crosses a step, reaches the edge of the ground below or stands where the ground is already at the tallest layer, the run says which and how many cells rather than leaving letters quietly missing.
- **Letters are drawn at a weight the region can carry.** A letter was drawn with the bold weight of its font at every size, and on a grid of whole cells bold is a slab: an M at eight cells arrived with its two stems and its middle V fused into one block. The weight now follows how much room each character is given and how dense the writing system is, and anything still too thick is thinned to fit, so a small area gets slim readable letters while a large one stays deliberately bold. A region too small for the letters people actually type is refused up front instead of building a blob.
- **A picture keeps its shape in a small region.** Each cell now reads the whole of the picture area under it instead of a single point of it, and the colour matching spreads what it cannot match onto the neighbouring cells. Small features survive: at twenty cells across, a face keeps its eyes where they used to disappear entirely.
- **The material a letter is built from can be changed after it is chosen.** Choosing Objects opened the item list once, on the way in, and afterwards nothing said which item had been chosen or offered another. The setting bar now carries the chosen item's name, and pressing it opens the item list again.
- **The 3D view rests when you are not using it.** The water and waterfalls used to animate continuously, which kept the 3D view redrawing the whole map every frame for as long as it was open. On a large island that meant constant processor and graphics work with nothing happening on screen: fans running, battery draining, and every pan or edit competing with it. Water is now drawn once and stays still, and the view redraws only when the camera moves or the map changes. Waterfalls keep their layered look, and complex maps stay responsive.
- **The 3D view no longer strands a browser that cannot run it.** Where 3D failed to start, the screen went blank with no way back; the app now says the 3D view could not start and returns to the 2D view. A graphics reset mid-session pauses the view and resumes when the browser recovers.
- **3D is far lighter on machines without working graphics acceleration.** On a computer rendering 3D in software, the previous settings (soft shadows, extra anti-aliasing, full resolution) could take seconds per frame at full processor load. Such machines are now detected and get a plainer picture that moves: no shadow pass, standard anti-aliasing, standard resolution, and no camera fly-in.
- **The 2D map is lighter on machines without working graphics acceleration too.** When the browser renders in software, every pixel of the map is drawn by the processor, and a high-resolution screen asks for four times as many of them as an ordinary one. Such machines now draw the map at standard resolution: panning, zooming and painting are markedly smoother, the picture is slightly softer on a high-resolution screen and unchanged on an ordinary one. Exported pictures and share images keep their full resolution either way, and pinning 3D quality to Full restores the sharper map for anyone who prefers it.
- **Auto trim stays inside the stroke.** With Auto Trim on, painting could restyle a corner it never touched: a block one cell away, whose corner faces open ground on the far side, was trimmed by the stroke's border sweep. A neighbouring corner is now trimmed only when the stroke actually changed that corner's surroundings, so corners left square on purpose stay square.
- **Stacking a layer on trimmed terrain restores the trim below, as you paint.** Raising the walls around a trimmed inner corner used to leave the old corner piece standing at the foot of the taller notch, where it read as a stray wedge that could not be trimmed away or repaired. A corner piece the walls have outgrown is now removed the moment the wall rises under the moving brush, not at the release, the same way a raised block already clears its own trimmed edge.
- **The inner corner of a tall wall can be trimmed.** Trimming the notch of a wall stacked two or more layers high used to do nothing. It now takes one rounded piece spanning the notch's full height, matching how an outer corner has always bevelled the whole column, and walls of unequal height trim at the height both walls share.
- **Exporting a picture with a share code works from any address.** The code's integrity hash used a browser feature that exists only on secure pages, so an export attempted from a plain address failed with no picture. The hash now computes everywhere, and the exported code is identical either way.
- **Pixel art, text and other picture maps carry a share code again.** The code used to carry the generation recipe as a note, and a picture recipe includes the source image itself: far too large for the code, so the export failed for every map generated from a picture. The picture recipe no longer rides in the code (the map already is the picture), an oversized recipe of any kind is left out rather than crashing the export, and these maps now encode small enough for the most robust code density.
- **The welcome tour holds the app still.** While the tour is running, clicks no longer reach the map or the controls behind the dimmed screen, so a new visitor cannot edit the island or switch modes by accident before the tour is done. Skip and Esc still leave the tour at any time.
- **The tour describes zooming correctly.** The camera step now says Ctrl + scroll: on many touchpads and smooth-scrolling mice a plain scroll moves the map instead, so the old wording pointed at a gesture that did not zoom.
- **The neighborhood center stands at its real height in 3D.** It is a one-layer platform, and the 2D view and the layer panel have always counted it that way; the 3D view now builds it as one solid base, level with layer-1 terrain beside it, instead of laying it flat on the ground.
- **The welcome card opens without a stray focus ring.** The rust outline that marks keyboard focus used to appear when a panel took focus by itself, at first launch or when clicked. It now appears only where the keyboard puts the focus.
- **The layer panel's square size no longer shades its bottom row.** The fade that says a list continues could survive the switch into the square layout and sit over the ground row of a stack that was all showing; it now clears itself the moment the content it described is gone.
- **A road follows the ground under it, whatever changes that ground.** Erasing a mountain from under a road used to leave the road hanging in the air. Now the road rides down when the whole footprint lowers, and is removed when the ground under it becomes uneven, the same way the game treats a road under a new mountain. The road follows while the stroke is still travelling, leaving the moment its stand becomes illegal and returning as soon as the ground makes it legal again, not only after the release. This holds for every way of editing terrain: the brush, the eraser, smart build and the AI assistant alike.
- **Laying a road over another road replaces it cleanly.** Painting one material across another used to corrupt the map: tiles could stack on one cell, unrelated tiles disappeared, and undo restored states that never existed. A stroke now strips the covered tile and lays its own as one step, and undo returns exactly to the map before the stroke.
- **Roads lie flat in 3D.** A road is a coat of surface on the ground it covers. The 3D view now draws it as a flat layer directly on the terrain, with the same soft edge fade as the 2D view, instead of a raised slab whose height could differ between tiles of one level.
- **A pond can be dug at the foot of a tall waterfall.** Converting the ground in front of a fall into water was refused with the base-support message: the water counted as one layer less support than the block it replaced, so the fall's own cap mountains lost their base. Water now supports its neighbours at its surface level, matching how the game itself carves waterfalls; building on top of water is still impossible.
- **The editor is much faster on computers without working graphics acceleration.** The map used to draw its whole scene twice for every frame, and to keep drawing it while nothing was happening at all; where there is no graphics acceleration, it also worked out every fill colour again on each of those redraws. The map now draws once, only after something has changed, and reuses the colours it already holds. On such a computer, panning and zooming a dense island, painting terrain, filling an area with a road surface and exporting a share picture are all considerably quicker, and a map nobody is touching no longer repaints itself. In the 3D view, the first edit after the scene appears no longer freezes for a second or more, and turning the camera no longer stalls each time a new part of the island comes into view. What is drawn is unchanged.
- **The region highlight lies on trimmed ground in 3D.** Where a corner had been rounded off, the white wash over a painted region stayed at the height of the block it belonged to, so it hung in the air over the step, the water or the grass the rounding had opened onto. It now follows the surface actually drawn there, corner by corner, and the same correction reaches the tool ghosts, the commit and error flashes and the maze route. A drape over a pool at ground level also sits on the water instead of just under it.
- **A tree beside a hill no longer stops its corner from being rounded.** Rounding the inside corner of a mountain was refused whenever anything stood on the ground nearby, saying the cells were occupied by objects, even where the rounding filled a quarter of a cell the object was nowhere near. The check now reads the quarter the rounding actually fills, so a corner is refused only where something genuinely stands in it.

## [0.6.28] - 2026-08-11

### Added

- **An island from a letter, or from a picture.** Letter and Picture join the Generate shelf: hand one a character or an image and it builds that shape as an island, down to reading each corner's trim off the source's own outline. The figure can be grabbed and moved inside its region before it builds, and a shape that cannot fit the region says so instead of spilling.
- **The painted region can be picked up and carried whole**, and in 3D it drapes over the ground it is lying on.

### Fixed

- **Falling water refuses the corner trim.** A waterfall's face locks as one piece, so an edge cut can no longer nick the fall at any height.
- **The placement ghost reads against a cliff.** The 3D view draws it yellow, so it no longer disappears into the green of a slope behind it.

## [0.5.550] - 2026-08-11

### Added

- **A smart build shelf, where one press lays a whole thing.** Choose what to build and press the map: a terraced hill, a stream that finds its way down to water, a road, or a planting. Each shows a preview of what it would build before you commit, and holding the press grows it. A planting reads what it is standing beside, so a bed appears against a building and a border along a road, and holding it lets the stand mature.
- **Roads you can route.** Press a point and then another to connect them, and the shelf offers the ways it found and what each would cost. Press again for a different layout of the same island rather than a second one piled on the first. A whole-island press paves the network and ends its streets at the doors.
- **A way in and a way out of a maze.** Turn the marks on and drag them where you want them; every candidate is built with them, and the route between them can be shown, paved as real road.
- **The eraser takes back a rectangle or a circle**, beside the dab it has always had. Press at one corner, drag the figure out, and the whole of it goes on release; hold Shift for a square or a round circle. It is one undo step.
- **Resuming a session restores what you can still undo**, up to the last sixty steps, alongside the map and the camera.
- **Ramps and bridges sit on the half grid**, so a crossing lands where the gap actually is rather than a cell away from it.
- **The object shelf forgives a search.** Two words at once, a misspelling, an item's other names, and its colour all find it.
- **Generate offers candidates you can see.** Each card is a photograph of the map that recipe builds, and clicking one is the confirmation, with no second step.

### Changed

- **A new interface, in the game's own style.** The tools are five mode blocks along the top with a bar for whichever one is chosen, the layers and the view controls stand in a column at the right, and the windows are reached from one menu. It is laid out to fit a laptop, and it scales down rather than covering the map on a smaller screen.
- **A new default keymap, matched to the game's controls.** The terrain tools sit on the digit row in the order the bar shows them, and WASD pans. Every command is still rebindable, and the previous layout remains as a preset.
- **Save and share is one window** with three sections: keep working, share a picture, or read the build checklist.
- **The 3D view opens square on**, the way the 2D view does, and it opens sooner: its scene is fetched in the background while you work in 2D. Touching the camera during the opening fly-in lands the view immediately rather than ignoring you until it finishes.
- **Editing is quicker on a full map**, most visibly while a large selection is standing. The support check behind every stroke was reduced to about a fifth of its cost, and the 3D water now moves on the graphics card instead of being recomputed every frame.
- **A painted region reads clearly in 3D**, drawn in white rather than green over green.

### Fixed

- **The brush preview promises what the stroke will do.** It stands on the surface it hovers, trims the corners the stroke will trim, and draws a placement as one body rather than a stack of parts.
- **Water follows the ground it crosses**, unless you pinned a layer yourself.
- **A cut corner where mountain meets water opens onto the mountain**, so the junction reads as one line, and two shores meeting at a point now weld.
- **A saved file with a half-cell crossing no longer loses its undo history** on import.
- **The recipe field on the Generate panel is a line you write on.** The blank keeps its place and its length as the number grows, and its caret matches the digits beside it.
- **A road's rounded corner could keep its old shape** after a generation or a smart-build press, until something else nearby was redrawn.
- **A failing generator run no longer moves every later one onto the main thread**, which had made each press after it slower for the rest of the session.
- **The digit shortcuts fire by their physical keys**, whatever the keyboard layout types.
- **The cursor answers for the tool you have arrived at**, not the one you just left.

## [0.4.149] - 2026-08-02

### Added

- **A guided tour on first launch.** It covers moving the map, where the menu is, reading the height of a block, and switching between the 2D and 3D views. It can be skipped, and reopened from Settings under Getting started.
- **The curve tool passes through the points you place.** Click to add a point, drag to move one, double-click to finish. The points remain after the curve is drawn, each with a handle either side for adjusting the path; hold Alt to move one side independently. Each adjustment is a single undo step, and Escape dismisses the handles.
- **The brush preview shows the auto-trimmed result.** With auto-trim on, the preview rounds the corners the stroke will round, in every shape tool; the freehand brush trims as it draws.
- **Nineteen additional flower colours**, bringing the catalog to 81 placeable items.
- **A quick-hints panel beside the zoom buttons.** It lists the few most useful actions for what you are doing right now: how to move the map in 2D or 3D, the curve tool's handles, what a selection can do, and the tricks each brush hides. The keys it shows follow your own rebindings, a small button on the card collapses it to its three best lines, another closes it, and Settings chooses Full, Concise or Off.
- **Keyboard shortcuts for both exports.** Ctrl+S saves the JSON file, Ctrl+P exports the share image, and Ctrl+Alt+N starts a new map, as Ctrl+N is reserved by the browser. The keyboard page lists and rebinds Alt combinations alongside Ctrl and Shift, and `m` shows or hides the menu.
- **A confirmation before starting a new map** when the current one has not been exported.
- **Bridge and ramp icons indicate orientation** in the 2D view: a bridge's icon rotates with the bridge, and a ramp's points from its low end to its high end.
- **Camera inertia in the 3D views**, and one held-key pan shared by both, at two speeds: double-tap a direction for the faster one, hold Shift for the slower one.
- **Support for phone-sized screens**, a notice when the app is opened inside another application's in-app browser, where some features are unavailable, and a beta marker.
- **The AI agent is confined to a painted region**, as the generator already was.
- **Chinese versions of the changelog and the asset licences**, in the app and in the repository.

### Changed

- **A new code format for share images**, which carries less data and reads back the same map. The code is named PetitGlyph, sits at the page margin, and is shorter for the same map. Images exported by earlier builds can no longer be imported; re-export any map you intend to keep sharing. JSON save files are unaffected.
- **Clear reverses the last generation instead of emptying the map.** It is limited to the region that generation was given, and leaves manually placed content in place.
- **Objects can no longer stand on a road.** Placing an object on a paved cell removes the road under it, which matches the game's rule.
- **Browser zoom no longer affects the 2D map.** Zooming the page does not rescale or shift the map, and the view no longer jumps on the next pan.

### Fixed

- **Auto-trim could leave an empty cell** in terrain that had just been painted, reported afterwards as a floating-block violation.
- **A shape crossing ground it may not build on placed nothing at all.** Rectangle, circle, line and curve now place the permitted part of the shape and skip the rest.
- **The brush preview could modify the map it was previewing**, removing blocks that were already there.
- **Generating into a region removed placements in a previously generated region**, and the newly generated region could appear empty.
- **Locked layers flickered** in the layer panel during a brush drag.
- **The Generate panel's mode buttons shifted** when the window was resized.
- **The page title showed two languages** until the app finished loading.
- **Clicking the plaza now reports why the action was refused**, rather than doing nothing.
- **A share image that predates a catalog addition now reports why the import failed.**
- **Modifier-key hints appear when the key is pressed**, rather than on the next pointer movement.
- **Dragging the 2D map with the hand tool** could move it far beyond the pointer.
- **Rotating an item with the comma and period keys before placement** now updates the preview immediately.
- **The device-rotation notice** uses an icon that reads as a rotation.

## [0.3.2] - 2026-07-30

_No user-facing changes._

## [0.2.71] - 2026-07-30

### Added

- **A guided tour the first time you open the editor.** It walks through moving the map, where the menu lives, how to read the height of a block, and how to switch between the 2D and 3D views. Skip it whenever you like, and open it again from Settings under Getting started.
- **The changelog and the asset licences now read in Chinese**, in the app and in the repository, alongside the English ones.

### Changed

- **Share images use a new code format**, which carries less and reads the same. A picture made by an earlier build no longer imports. Export a fresh picture of any map you want to keep sharing. Saved JSON files are unaffected.

### Fixed

- **Dragging the 2D map with the hand tool** could send it sliding far past the pointer instead of following it.
- **Turning an item with the comma and period keys before placing it** now turns the preview straight away, instead of waiting for the next mouse movement.
- **The rotate-your-device notice** shows an icon that reads as a rotation.

## [0.1.1645] - 2026-07-30

PetitMaker is a map planner for *Petit Planet* that runs in your browser. Plan an island here, then build it in the game. Nothing is uploaded and there is no account.

### Added

- **Two editing views of one map.** 2D and 3D edit the same grid, and every tool works in either one. Switch mid-edit and you keep the map, the selection and the undo history. The 3D view adds animated water, soft shadows, and a model for every placed item.
- **Terrain painting that checks itself.** Free brush, line, curve, rectangle, circle, and a brush-size dial. A stroke the game would not allow is undone on the spot, and the editor names the rule it broke.
- **Items checked before they land.** An item that cannot stand where you are pointing is refused rather than placed and then taken back. A bridge snaps into place once it has two flat banks of equal height.
- **A catalog of 62 items**: cabins, facilities, bridges, ramps, trees and flowers, plus two road styles you paint like a brush. Items snap to the grid, rotate on click, and drag to a new spot.
- **Edge-cut corner trimming.** Trim mountain corners one click at a time, or let auto-trim do it as you paint, bevelled or rounded.
- **Eight elevation layers**, each with its own visibility and lock switch, and an eraser that takes one layer per pass.
- **Two generators from one recipe number.** Random designs a settled island: themed neighbourhoods, terraces you can climb, a river stepping down to the sea, bridges where two banks match, and roads out to every home. Maze fills the buildable ground with corridors instead. The same number always produces the same map, so a number you like is one you can share.
- **A naturalness dial** that runs the same recipe anywhere from rectilinear to organic, and a maximum-height limit.
- **Share images that are the map.** A map exports as a picture carrying a visible PetitGlyph band. Drop that picture back in and you get the island back, cell for cell. It verifies itself on import and tells you if the image is too damaged to read.
- **JSON save and load**, a sectioned JSON export, and a save format that migrates older files forward.
- **Autosave** into your own browser, with a restore prompt when you come back.
- **An optional AI agent.** Bring your own key, kept encrypted on your device, for any of nine providers including any OpenAI-compatible endpoint. It writes a plan first, works through the same rules your brush obeys, and leaves each stage as a point you can rewind to. You choose how often it asks before acting.
- **An interactive shortcuts page.** Every command on a rendered keyboard, with modifier layers and the keypad. Click a key to see what it does, record a new combination to rebind it, or search for a command that has no key yet. Bindings persist, and export and import as JSON.
- **Seven interface languages**: Chinese, English, Japanese, Russian, Thai, Indonesian and French.

<!-- Version-compare links (…/compare/vN...HEAD) start with the second release; the first has no earlier version to compare against. -->
