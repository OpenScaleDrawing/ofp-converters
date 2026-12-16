# LLM-written OFP files

Import fixtures: OFP files written by a language model from floor-plan images, kept
exactly as written, faults included. Each image comes from a licence-tracked corpus;
`corpus.json` here is a copy of that corpus's machine-readable record; the
`cc0-gosschalk-house-sketch` entry is from floor-plan-corpus commit `ec9d2ad`. The images
themselves are not in this repo; their SHA-256 is.

How each file was written: one model run per image, given that image and the OFP
specification, schema and validator only.

## Licences

Each file carries its source image's licence. A file traced from a CC BY-SA image is
under CC BY-SA, the same version, with the attribution below. A file traced from a CC0
or public-domain image is under this repo's MIT licence, with a courtesy credit.

| File | Source (slug, URL) | Licence | Attribution | Image SHA-256 | Model | Prompt |
|---|---|---|---|---|---|---|
