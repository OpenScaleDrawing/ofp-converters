# How to make it

1. Zip `input/` as `damaged.zip`: `plan.json`, then `assets/photo.png`. The whole zip is a good OFP package.
2. Keep only its first half (`floor(length / 2)` bytes). The directory, at the end of a zip, is lost.
