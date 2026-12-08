# Vendored code

Third-party headers compiled into the helper, unmodified. Both are MIT licensed; the license
files sit next to this note and their text ships in the app's THIRD_PARTY_NOTICES.md.

| Path | Upstream | Version |
| --- | --- | --- |
| `signalsmith-stretch.h` | https://github.com/Signalsmith-Audio/signalsmith-stretch | tag 1.4.0 |
| `signalsmith-linear/` | https://github.com/Signalsmith-Audio/linear | tag 0.6.5 |

How I know the versions: I did not record them when I copied the files in, so I matched them
afterwards. Every vendored file, license files included, has the same git blob hash as the file
at that upstream tag (`git hash-object <file>` against the GitHub contents API).

Two things that look off but are upstream's doing:

- `signalsmith-stretch.h` declares `version[3] = {1, 3, 2}` although it is the file tagged 1.4.0.
  The header was not bumped for that tag.
- Stretch 1.4.0's own CMakeLists.txt pins Linear 0.6.4. I vendored 0.6.5, one patch release newer.

From Linear I only took the headers the Accelerate build needs (`SIGNALSMITH_USE_ACCELERATE`):
`approx.h`, `fft.h`, `linear.h`, `stft.h` and four files from `platform/`.

When updating: replace the files, update the versions here and in `packaging/notices.mjs`, then
run `node packaging/notices.mjs`.
