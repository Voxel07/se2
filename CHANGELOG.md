# Changelog

What changed for people who use or run SE2 Planner, newest first. There are no version numbers yet, so changes
are sorted by the day they reached `main`.

## Unreleased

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
