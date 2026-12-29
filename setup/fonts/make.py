"""Makes the three font files of the setup from the Inter that the app ships (SIL OFL 1.1, app/vendor/fonts/Inter-OFL.txt).
Run it in this folder with fontTools and brotli: python make.py"""
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

for weight, name in ((400, "Regular"), (600, "SemiBold"), (700, "Bold")):
    font = instancer.instantiateVariableFont(TTFont("../../app/vendor/fonts/inter-latin-wght-normal.woff2"), {"wght": weight})
    font.flavor = None
    font["OS/2"].usWeightClass = weight
    names = font["name"]
    for r in list(names.names):
        if r.nameID in (1, 16):
            names.setName("OpenFini Setup", r.nameID, r.platformID, r.platEncID, r.langID)
        if r.nameID in (2, 17):
            names.setName(name, r.nameID, r.platformID, r.platEncID, r.langID)
    missing = [c for c in "äöüÄÖÜß„“”→…" if ord(c) not in font.getBestCmap()]
    font.save(f"{name}.ttf")
    print(name, "missing:", missing)
