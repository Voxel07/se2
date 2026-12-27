# Changelog

What changed for people who use or run SE2 Planner, newest first. There are no version numbers yet, so changes
are sorted by the day they reached `main`.

## Unreleased

## 27-12-2026

### Added

- **Place an area of blocks.** Hold Ctrl while you drag a line in the editor, and it becomes an area on the side you pointed at.
  To build a wall, first drag the line away from that side, then hold Ctrl. An area has at most 2,500 blocks and leaves out places
  that are taken.
- **Start in the center.** *Place in the center of the grid* puts the first block of a new ship exactly in the middle. Blocks that are
  an odd number of 0.25 m steps long are half a step off. The arrow keys start there, too.

### Changed

- The keys of the editor open in a window at the bottom of the 3D view, with the button in its corner. They no longer
  push the list of blocks away.

### Fixed

- The 3D view no longer stops drawing after you pointed at the ship with one block and then placed another.
- In full screen, the list of blocks in the editor stays visible in low windows.

## 24-12-2026

### Added

- A sign with a progress bar shows that a ship is being read, drawn or its models are loading.
- The editor can place ten more blocks: Atmospheric Thruster 5 m and 10 m, Conveyor Sorter 0.5 m and 1.5 m, Fabricator 10 m,
  Flight Seat 1.5 m, Grinder 4 m, Welder 4 m, and Cryo Pod 2.5 m and Conveyor Adaptor Short 1.5 m. The last two are only in
  the Playtest, and the editor says so.
- Models with more detail for these ten blocks, Fighter Cockpit 3 m and Trade Terminal 2.5 m.
- **Stationary builds.** Tick *Stationary* on the Build tab, or *It is stationary* in the warning about lift. Thrust, lift and
  flight times go away, and the build shows how much power it makes and uses and how long it runs instead.
- **Build blocks** on the Parts tab: pick what you want to build next and see which parts to take along, and which of them are
  not collected yet. *Mark as built* keeps track of what stands.
- **Work on a build together.** Once you opened your build while signed in, everyone else who is signed in can change it, too.
  Whoever has it open sees the changes of the others within a few seconds.
- Delete several builds at once: tick them on the Builds page. Administrators can do the same under *All builds*.

### Changed

- Only the creator of a build can edit its ship in the 3D view. Everyone else sees it and presses *Save a copy* to get one
  of their own to change.
- The frames per second are at the top left of the 3D view.
- *3D view* in the menu opens the ship of the build you are looking at. The second button of that name is gone.

### Fixed

- A build without thrusters no longer shows power for thrusters that were only suggested.

### When you update

- The database gets a new column by itself at the first start.

## 23-12-2026

### Added

- **Save a ship with its build.** *Save* in the 3D view, or Ctrl+S, keeps the blueprint on the server, up to 8 MB.
  Builds with a ship have a *3D view* button, and a link opens the ship directly.
- Importing a blueprint can keep the file with the build. This is on by default.
- Duplicating a build copies its ship too. Saving a ship that someone shared makes a build of your own.
- The 3D view lists your saved ships.
- *Undo* after removing a block from a build, and after *Check all* and *Clear* on the Parts tab.
- *Only in this browser* on the Builds page: builds that the server no longer has. You can restore or delete them.
- Blocks without a weight on the wiki count with the weight of their parts. The build says that this is an estimate.
- Simple models for the 206 blocks that were shown as plain boxes, so that you can see which way they face.

### Changed

- **Ctrl+S in the 3D view saves the ship to the server.** It used to download it; *Download* has its own button now.
- The buttons of the 3D view are icons with tooltips. *Open another*, *Save* and *Edit* are beside the ship's name,
  and full screen is at the top right of the view.
- *Section* is called *Section view*.
- *3D view* comes before *Data* in the menu.
- Saved ships count towards `MAX_STORAGE_MB`.
- Blueprints are read and written one after the other, by a process with a memory limit of its own, and downloads of ships
  wait in a queue too. When many people come at once, the planner is slower or asks to try again.
- The list of blocks is at the top of the editor, below the tools.
- A build's address keeps the tab, so that reloading the page stays there.

### Fixed

- Blueprints and edits made to use up the memory no longer stop the planner.
- *Undo* on the Thrust and Energy tabs takes back only the change it belongs to, not what you did since.
- A blueprint imported into an existing build can be kept with it.
- Thrusters in thin air are no longer said to need an atmosphere.
- Emptying a number field keeps the old value instead of leaving it blank.

### When you update

- The database gets its new columns by itself at the first start.
- The container needs its 1 GB of memory (`mem_limit`) and 300 MB for `/tmp`, as in the compose files.
- `OIDC_ADMIN_GROUP` is gone. Everyone who may use the application in Authentik is an administrator.
- If you use `deploy/nginx.conf`, copy the new version to your server. The old one can refuse larger ships.

## 2026-12-23

### Added

- **3D view:** open a blueprint in the browser and look at it from all sides, with a view cube, a section through the
  ship, full screen, and the number of blocks and PCU.
- **Blueprint editor:** place, move, turn, paint and remove blocks, or start a new ship, and download it for the game.
  Conveyors turn and connect by themselves. The shortcuts are those of Autodesk Fusion.
- A blueprint opened in the 3D view also becomes a build, and its stats follow your edits.
- The game's own models in four qualities, made from your own install. `MODELS_DIR` is the folder for them.
- **Better sizes:** the Thrust and Energy tabs suggest other sizes of thrusters, batteries and tanks that are lighter
  or give more.
- *Pick exactly* on the Thrust tab limits the suggestions to the thrusters you tick.
- *Lean without sliding* on the Thrust tab suggests enough thrust to hold the ship at an angle.
- The Energy tab lists the other blocks that use power.
- `deploy/docker-compose.yml` for servers that already run MariaDB and Nginx Proxy Manager, with `DB_HOST`, `DB_NAME`
  and `DB_USER`.

## 2026-12-22

First version: builds with parts, weight, thrust, load limits and flight time, block data from the wiki, blueprint
import, links to share builds, and an admin page.
