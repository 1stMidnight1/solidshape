# An engine with changes of our own

SolidShape runs SolidCraft as it is released. `many-holes.patch` is a change to its source, for 0.76.0. SolidShape works without it, only slower in places.

**Parts with many holes.** A plate with 1,900 holes is built in 0.3 seconds instead of 6:

- Many round holes that go straight through a part, all in one cut, are put into its two flat faces directly. The engine first proves that no hole touches anything else, and makes the cut as before when it can't.
- The lengths of many edges are measured on several cores.
- On a flat face, holes that already have their trim curves are left out when the size of the face is worked out.
- A hole that a vertex already places outside a new face is not evaluated.
- It uses [mimalloc](https://github.com/microsoft/mimalloc), as many small things are made and dropped.

**Looking back in the history.** Opening a design takes over what was built for the one that was open before, feature by feature. Older states that differ in the middle then build only what differs and what depends on it. This also goes for shapes that came from a file: the released engine puts those into its memory under keys it never asks for, as it leaves out the names that are reserved.

**The loading bar.** While a change is built, the engine tells which feature it is at (`notifications/progress` with the message `feature`), and the bar in the feature list goes along. Without it the bar stays at the feature that was changed.

The parts are the same: 949 designs were compared face by face with the released engine, with even single holes put in directly. A computer without it uses the released engine.

To build it, with [Rust](https://rustup.rs):

```sh
git clone --depth 1 --branch v0.76.0 https://github.com/tangency-labs/solidcraft
cd solidcraft
git apply ../solidshape/engine/many-holes.patch
cargo build --release -p solidcraft-cli
```

Files with saved shapes are only taken by an engine whose source for building parts is the same. After a change that gives the same parts, set `SOLIDCRAFT_EVALUATION_SOURCE_AS` to the digest of the engine before it (the part before the `/` of `evaluation` in `cache/model.json`), so that files it saved still open quickly.

Put `target/release/solidcraft-cli` (`.exe` on Windows) into a folder in `bin` that is named like the one of the released engine with `+solidshape2` at the end, such as `bin/solidcraft-cli-0.76.0-windows-x64+solidshape2`. The number goes up with each of our changes; `+solidshape` is one that only has the first. The desktop app keeps `bin` in its data folder. SolidShape uses it from the next start.
