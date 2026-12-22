# How to make it

A folder on Windows cannot hold these names. Zip the files in `input/files/` as `hostile-names.zip`, giving each the entry name `input/entries.json` states, exactly, backslashes included (a library that turns `\` into `/` must be told not to).

A backslash in an entry name is read as `/`, as Windows' own zip tools write it. So `drawings/..\..\evil (b2b2b2b2)/…` is a drawing several folders down, by way of `..`, and is not converted: it is not in a folder of its own. `drawings\Loft (b9b9b9b9)\Loft latest (v1).json` is a drawing in its own folder, zipped on Windows, and converts.
