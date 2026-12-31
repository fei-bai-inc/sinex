"""Build a reproducible optional Simplified Chinese fallback. No network I/O."""
import pathlib
import sys
from fontTools import subset

source = pathlib.Path(sys.argv[1])
target = pathlib.Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)

# GB 2312 rows 16–87 cover its two levels of Han characters.
han = ''.join(bytes((a, b)).decode("gb2312", errors="ignore")
              for a in range(0xB0, 0xF8) for b in range(0xA1, 0xFF))
assert len(set(han)) == 6763
codepoints = set(map(ord, han))
codepoints.update(range(0x3000, 0x3040))
codepoints.update(range(0xFF01, 0xFF61))
codepoints.update(map(ord, '〇·“”‘’…—￥'))
options = subset.Options()
options.layout_features = []
options.hinting = False
font = subset.load_font(str(source / "400Regular" / "NotoSansSC_400Regular.ttf"), options)
font.recalcTimestamp = False
builder = subset.Subsetter(options=options)
builder.populate(unicodes=codepoints)
builder.subset(font)
missing = set(map(ord, han)).difference(font.getBestCmap())
assert not missing, missing
for flavor in (None, "woff2"):
    font.flavor = flavor
    name = target / ("SinexSC." + (flavor or "ttf"))
    font.save(name)
    print(name, name.stat().st_size, len(font.getBestCmap()), 'characters')
(target / 'NotoSansSC-OFL.txt').write_bytes((source / 'LICENSE_FONT').read_bytes())
