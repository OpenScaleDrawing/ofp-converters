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
| `llm-cc-beverley-hills-8-61.ofp.json` | `cc-beverley-hills-8-61`, <https://commons.wikimedia.org/wiki/File:Beverley_Hills-Apartment_8-61.jpg> | CC BY-SA 3.0 | Josh.Michael.Wilson, "Beverley Hills-Apartment 8-61", Wikimedia Commons, CC BY-SA 3.0, <https://commons.wikimedia.org/wiki/File:Beverley_Hills-Apartment_8-61.jpg> | `232035b2fdb6b02617c2c22a170a2c79ae06478ab21f289b4ae1657a5c763ebb` | `claude-sonnet-5-5` | [Prompt](#prompt) |
| `llm-cc0-30by35-home-plan.ofp.json` | `cc0-30by35-home-plan`, <https://commons.wikimedia.org/wiki/File:30BY35_home_plan_by_ER._AYUSH_TOMAR_9997233546.jpg> | MIT (source is CC0) | Courtesy credit: Erayushtomar, Wikimedia Commons, <https://commons.wikimedia.org/wiki/File:30BY35_home_plan_by_ER._AYUSH_TOMAR_9997233546.jpg> | `b2fc9e847995f3631282a8d519081c985300a400e27a1c1af3385da0ee7d840d` | `claude-sonnet-5-5` | [Prompt](#prompt) |
| `llm-cc0-gosschalk-house-sketch.ofp.json` | `cc0-gosschalk-house-sketch`, <https://commons.wikimedia.org/wiki/File:Plattegrond_van_een_woning,_RP-T-1942-163-21(R).jpg> | MIT (source is CC0) | Courtesy credit: Isaac Gosschalk, Rijksmuseum Amsterdam (RP-T-1942-163-21(R)), via Wikimedia Commons, CC0, <https://commons.wikimedia.org/wiki/File:Plattegrond_van_een_woning,_RP-T-1942-163-21(R).jpg> | `c67ac64aee48e461b72fc521b655829f0e745996cd2b1b1c4f3166f40fd99c4c` | `claude-sonnet-5-5` | [Prompt](#prompt) |
| `llm-pd-sample-floorplan.ofp.json` | `pd-sample-floorplan`, <https://commons.wikimedia.org/wiki/File:Sample_Floorplan.jpg> | MIT (source is public domain) | Courtesy credit: Boereck, Wikimedia Commons, <https://commons.wikimedia.org/wiki/File:Sample_Floorplan.jpg> | `917a5753feceb65f8401381894bfb0809bd43194879002d2aa2acb74ee80df08` | `claude-sonnet-5-5` | [Prompt](#prompt) |
| `llm-cc-tva-rum-och-kok-1970.ofp.json` | `cc-tva-rum-och-kok-1970`, <https://commons.wikimedia.org/wiki/File:Två_rum_och_kök_1970.jpg> | CC BY-SA 3.0 | Holger.Ellgaard, "Två rum och kök 1970", Wikimedia Commons, CC BY-SA 3.0, <https://commons.wikimedia.org/wiki/File:Två_rum_och_kök_1970.jpg> | `f97d8f188bcced8f0a240a7f643e5c57ab66ace63ba644397e3585d2fa9ab138` | `claude-sonnet-5-5` | [Prompt](#prompt) |
| `llm-own-sketch-2.ofp.json` | `own-sketch-2`, the project owner's own hand sketch on squared paper, photographed 2026-12-11 (no URL) | MIT (source is CC0 1.0) | Courtesy credit: Diarmid, hand sketch | `fc2192d0beab010d919ae10f5c52aed5f08e24e57adfaaa8a617472ca1c73e8b` | `claude-sonnet-5-5` | [Prompt](#prompt) |

## Prompt

Every file was written from this one prompt. `{IMAGE}` stood for the image being
converted and `{OUTPUT}` for the file to write. The specification, schema and validator
were given as file paths on the writer's machine; they are shown here by name.

```text
Convert the floor plan image at {IMAGE} into an Open Floor Plan (OFP) 0.0.1 file.

You have: the image; the OFP specification (openfloorplan.md); its JSON schema
(openfloorplan-0.0.1.schema.json); and a validator, run on your file as
`validate-ofp-files <your file>`.
Read nothing else: no other file in that workspace, and nothing about any other floor plan software.

Draw what the image shows: walls, doors, windows, stairs, rooms and their names, fixtures and
furniture you can identify, and any written dimensions, at a scale you infer from the image
(written dimensions, door widths or typical room sizes). Where the image is unclear, make your
best reading and move on. Validate your file and fix what the validator reports, as you would
before handing the file to someone.

Write the file to {OUTPUT}. Write nothing else, and run no git command.
Reply with: the file path, the validator's final output, and in a few lines how you chose the
scale and what you could not read.
```
