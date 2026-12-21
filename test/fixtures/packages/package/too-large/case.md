# How to make them

`input/plan.json` and `input/assets/photo.png` are a good small package. `many/` is only for `total.zip`. Every zip has forward slashes in its names.

1. `archive.zip`: the small package, plus one entry `filler.bin` of 268,435,456 zero bytes, **stored, not compressed**, so the archive itself is over 268,435,456 bytes.
2. `entries.zip`: `plan.json` and 1,000 files `assets/x0001.png` to `assets/x1000.png`, each a copy of `photo.png`: 1,001 entries.
3. `plan.zip`: the small package with spaces added after the end of `plan.json` until it is 52,428,801 bytes. It is still good JSON.
4. `total.zip`: convert `many/21-pictures.json` to a package, giving `many/picture.png` as the picture of each of its 21 image ids (`images/<imageId>.png`). In that package add zero bytes to the end of every asset until each is 10,000,000 bytes, and leave `plan.json` alone. 21 x 10,000,000 is 210,000,000, over 209,715,200. It may be compressed: limits count inflated bytes.
5. `image.zip`: `package/round-trip`'s output with zero bytes added to the end of `assets/529bf518-907a-433e-80b5-3fd88cd43ca1.png` until it is 10,485,761 bytes.
