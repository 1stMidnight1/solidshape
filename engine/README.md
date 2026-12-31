# A faster engine for parts with many holes

SolidShape runs SolidCraft as it is released. `many-holes.patch` is a change to its source, for 0.76.0, that builds a plate with 1,900 holes in 0.3 seconds instead of 6:

- Many round holes that go straight through a part, all in one cut, are put into its two flat faces directly. The engine first proves that no hole touches anything else, and makes the cut as before when it can't.
- The lengths of many edges are measured on several cores.
- On a flat face, holes that already have their trim curves are left out when the size of the face is worked out.
- A hole that a vertex already places outside a new face is not evaluated.
- It uses [mimalloc](https://github.com/microsoft/mimalloc), as many small things are made and dropped.

The parts are the same: 949 designs were compared face by face with the released engine, with even single holes put in directly. A computer without it uses the released engine.

To build it, with [Rust](https://rustup.rs):

```sh
git clone --depth 1 --branch v0.76.0 https://github.com/tangency-labs/solidcraft
cd solidcraft
git apply ../solidshape/engine/many-holes.patch
cargo build --release -p solidcraft-cli
```

Put `target/release/solidcraft-cli` (`.exe` on Windows) into a folder in `bin` that is named like the one of the released engine with `+solidshape` at the end, such as `bin/solidcraft-cli-0.76.0-windows-x64+solidshape`. The desktop app keeps `bin` in its data folder. SolidShape uses it from the next start.
