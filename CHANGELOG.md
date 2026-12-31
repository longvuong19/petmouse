# Changelog

## 3.2.3

- macOS: resize arrows now appear and stay at the edges of real windows. Moving the dot no longer makes macOS drop the arrow.

## 3.2.2

- macOS: Mission Control no longer shows an empty PetMouse window. The pet hides while it is open and comes back when you close it.

## 3.2.1

- The system's resize arrows now appear when you resize a window from its edges or corners, or drag a column or split view divider. The dot or paw comes back when you move away.

## 3.2.0

- PetMouse now tells you about new versions when you open its window. **Restart** downloads the update, checks it, installs it and opens PetMouse again. **Later** hides the message until you quit and reopen PetMouse.

## 3.1.1

- Windows: added an installer. It closes the running version, replaces it and keeps your settings. An older `PetMouse-win32-x64` folder that was running, or set to launch at login, goes to the Recycle Bin.
- Windows: the pet and cursor now come back after the computer sleeps or locks. PetMouse restarts its input helper and puts the pet back on top of other windows.

## 3.1.0

- Smoother following: uneven pointer updates no longer make the pet stutter, idle poses are drawn more often, and the pet no longer flickers at the edge between two displays.
- macOS: the menu bar icon is now monochrome and follows the menu bar's light or dark appearance.
- The pet no longer jumps back to the pointer whenever macOS reports display changes that leave the screen layout as it was.
- macOS: added two cursor settings, on by default. **Use hand over links** shows the system hand cursor, and **Keep + cursor in CleanShot X** shows CleanShot's crosshair while you select an area.

## 3.0.2

- Added Silver Tabby to Cats, with a striped tail and a seated over-the-shoulder pose. Existing pet and preset IDs are unchanged.

## 3.0.1

- The macOS and Windows interface is now in English, including the tray menu, playground guide, pet names, speech bubbles and error messages.
- Existing cursor settings and custom preset names are preserved.

## 3.0.0

- One Electron interface, Canvas renderer and sound engine for macOS Apple Silicon and Windows x64.
- 33 pets, 16 animation states and 11 customizable reactions. Preview individual frames and share `.petmouse` presets.
- Native helpers handle pointer events, text cursors and system volume changes.
- Optional Ko-fi support button in General settings.

## 2.1.1

- Native Swift and WinForms editions. The 2.1 series added six pets adapted from [MeowCursor](ThirdParty/MeowCursor.LICENSE.txt).
