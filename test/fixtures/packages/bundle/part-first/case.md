# A first part of a split download

SimpleDraw splits a large "Download all my data" into parts, and every part but the last
has a `part-{n}.txt` at its root. This one holds the latest version of one drawing, whose
picture is not in it, and only an older version of another, whose latest is not in it
either. The drawing converts, its picture linked, and the summary says the picture is
probably in another part; the other is not converted, and the summary says its latest
version is probably in another part. The part file's text is made up.
