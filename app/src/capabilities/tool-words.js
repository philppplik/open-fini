// What people call things, for the tool search (vibe/tool-search.js): each line is one idea, first the words of the tools, after
// the bar everyday words in English and German. A word may stand in several lines. Matching ignores case, accents and endings.
export const IDEAS = `
add insert create new | place draw build generate hinzufügen füge füg füg einfügen erstellen erstelle anlegen neu neue neues zeichnen zeichne baue bauen
delete remove | erase drop discard clear löschen lösche entfernen entferne weg wegmachen
move transform position | shift drag nudge verschieben verschiebe bewegen schieb schiebe versetzen
rotate | turn tilt drehen drehe rotieren kippen gedreht
resize size scale | bigger smaller larger enlarge shrink größe größer kleiner vergrößern verkleinern skalieren
crop trim | cut zuschneiden beschneiden schneide schneiden kürzen kürzer shorten
split | cut divide teilen trennen aufteilen schneiden zerschneiden
duplicate copy | clone repeat duplizieren kopieren kopiere verdoppeln kopie
group | gruppieren gruppiere zusammenfassen gruppe
align distribute | center centre middle line ausrichten zentrieren mitte mittig bündig verteilen anordnen untereinander nebeneinander aufreihen row line
reorder order | front back sort bring send reihenfolge vordergrund hintergrund sortieren umsortieren vorne hinten
export | save download render output exportieren exportiere speichern ausgeben herunterladen
import open | load bring importieren laden öffnen hochladen reinladen
publish deploy | online launch host live veröffentlichen hochladen stellen
share | invite teilen freigeben einladen
undo | revert back rückgängig zurück zurücknehmen
find search | look locate suchen suche finden finde
replace | swap exchange change ersetzen ersetze austauschen tauschen
rename name | umbenennen benennen
list show describe get | see what which overview anzeigen zeig zeige auflisten übersicht welche ansehen
edit update set change | modify adjust alter ändern ändere bearbeiten bearbeite anpassen
check lint validate | verify test problem error mistake prüfen prüfe kontrollieren fehler testen
fix repair | correct solve reparieren beheben korrigieren
background | backdrop hintergrund hintergründe
transparent alpha remove_background cutout | isolate freistellen freigestellt ausschneiden transparenter
select selection subject | pick person object mask auswählen auswahl markieren motiv maske person
content fill aware patch remove | erase object spot retouch heal blemish wegretuschieren retuschieren retusche fleck stören störend
brightness exposure adjustment levels curves histogram | bright brighter dark darker lighten light helligkeit heller hell dunkel dunkler aufhellen abdunkeln belichtung gradationskurve tonwert
contrast adjustment | punchy kontrast kontrastreicher
saturation grayscale hue adjustment | black white monochrome bw vivid gray sättigung schwarzweiß schwarzweiss graustufen farbton entsättigen
blur effect | blurry soft unscharf weichzeichnen weich verschwommen unschärfe
sharpen effect | sharp crisp schärfen schärfer scharf
effect filter | look stil style effekt effekte filter
shadow effect | schatten schlagschatten
horizon straighten | crooked skewed horizont gerade schief begradigen geraderücken
image picture | photo photograph foto bild bilder fotos grafik
generate image | ai paint imagine erzeugen generieren ki malen
fill style | color colour recolor red green blue yellow orange purple pink white black farbe färben einfärben farbig rot blau grün gelb lila weiß schwarz
palette colors | colours farben farbpalette farbklima
layer | object element thing item photo picture headline objekt element ding ebene ebenen foto bild
convert_colors cmyk color mode | print rgb druckfarben farbmodus vierfarbdruck
gradient fill | verlauf farbverlauf
stroke line border | outline frame rand rahmen linie kontur umrandung
opacity transparent | see-through deckkraft durchsichtig transparenz
shape rect ellipse | rectangle circle square box star form rechteck kreis quadrat viereck stern formen
path pen vector svg | curve bezier trace pfad kurve zeichenstift vektor
boolean combine union subtract intersect | merge weld cutout vereinigen abziehen verschmelzen kombinieren herausschneiden heraus ausstanzen stanzen cut
text | words write lettering caption label schrift schreiben schreibe wort beschriftung texte wörter
font typography format | bold italic typeface fett kursiv schriftart schriftgröße unterstrichen schriftschnitt
heading title style | headline überschrift überschriften titel
paragraph text | absatz absätze zeilenabstand
page pages | sheet seite seiten blatt
page setup | landscape portrait orientation paper margin querformat hochformat ausrichtung papier papierformat rand ränder
page number footer header master | numbering running seitenzahl seitenzahlen fußzeile kopfzeile seitennummer musterseite
master | template parent musterseite vorlage mustervorlage
template | starter preset vorlage vorlagen muster
column grid layout guides | columns raster spalten spalte hilfslinien gitter satzspiegel
table | grid tabelle tabellen
row column cell | zeile zeilen spalte zelle zellen
chart | graph diagram plot bar pie line diagramm diagramme balkendiagramm kreisdiagramm liniendiagramm säulendiagramm
formula | sum add total calculate average function formel formeln summe summieren berechnen rechnen mittelwert durchschnitt
pivot | summarize summary aggregate zusammenfassen auswerten pivottabelle auswertung
rule conditional validation | highlight dropdown bedingte formatierung regel auswahlliste hervorheben automatisch automatically above below greater less über unter
sheet spreadsheet | excel table workbook tabelle kalkulation tabellenkalkulation arbeitsblatt
number format | currency percent euro euros dollar währung prozent zahlenformat
document office | word letter report text dokument brief bericht word textdokument schreiben
toc contents | index inhaltsverzeichnis verzeichnis inhalt
footnote bibliography citation | quelle fußnote literaturverzeichnis quellen
track changes | revision suggest nachverfolgen änderungen verfolgen überarbeitungen
section | chapter part passage abschnitt abschnitte
rewrite section | reword rephrase umschreiben umformulieren schreib schreiben freundlicher kürzer
comment | note feedback remark kommentar kommentare anmerkung anmerken
slide slides presentation | powerpoint deck folie folien präsentation präsentationen
notes speaker | presenter notizen sprechernotizen redner
transition | fade wipe dissolve übergang übergänge blende überblendung überblenden
animate animation keyframe motion | moving movement animieren animation bewegung bewegen einfliegen nacheinander appear fly erscheinen
theme design | look style appearance dark design thema aussehen erscheinungsbild dunkel dunkelmodus
sticky board whiteboard | post-it note brainstorm haftnotiz zettel notizzettel klebezettel whiteboard
connector board | arrow connect link pfeil pfeile verbinden verbindungslinie verbindung
diagram board | flowchart mindmap org process flussdiagramm ablauf organigramm mindmap ablaufdiagramm
draw board | sketch freehand scribble freihand skizze skizzieren kritzeln
video scene clip | movie film footage timeline video videos clip clips zeitleiste
audio sound music volume | loud quiet song fade voice ton musik lautstärke leiser lauter klang
captions caption transcript | subtitles subtitle cc untertitel untertiteln beschriften
transcribe transcript speech | words spoken said transkribieren transkript abschrift gesprochen sprache
silence silences filler fillers | pause pauses um uh quiet stille pausen füllwörter ähm
speed | fast slow slowmo motion faster slower geschwindigkeit schneller langsamer zeitlupe zeitraffer tempo
reframe format | vertical portrait square tiktok reel shorts hochformat hochkant quadratisch seitenverhältnis querformat
title | opening intro headline vorspann anfang titel
lower_third | intro name banner bauchbinde titel einblendung vorspann abspann
beat rhythm music | drum takt rhythmus
website page html | site webpage landing homepage internetseite webseite website startseite
file files | code css html js javascript datei dateien
read file | contents source inhalt quelltext quellcode
write file | save neue datei
diagram | flowchart flow process steps workflow ablauf
update | change ändern färben color red blue green rot blau grün
check problems | error errors bug broken warning fehler kaputt warnung
link | url hyperlink verlinken verknüpfen
create component | button knopf schaltfläche menu menü card karte input formular
app application create_app | tool program software anwendung programm
preview viewport | mobile phone tablet responsive vorschau handy smartphone mobil
commit git | save version snapshot festschreiben
branch git | zweig
version versions checkpoint | history restore backup stand fassung wiederherstellen verlauf sicherung
library package | dependency npm framework bibliothek paket
latex math equation | formula mathe gleichung formel
component | reusable symbol button komponente baustein wiederverwendbar
variable variables token tokens | variablen
interaction prototype proto | click navigate link tap press screen interaktion prototyp klick klicken tippe tippen drücke bildschirm
responsive | breakpoint mobile adapt anpassungsfähig
light world | lamp sun lighting shine licht lampe sonne beleuchtung beleuchten
camera world | view shot lens angle kamera blickwinkel ansicht
material world | texture surface wood metal glass gold material oberfläche holz metall glas textur
mesh world object | 3d model cube sphere 3d-modell körper würfel kugel objekt modell
arrange world | scatter circle stack anordnen verstreuen stapeln
print preflight pdf | press bleed drucken druck druckerei druckfertig beschnitt druckdaten
pdf | pdf-datei
data merge | mail serial personalized names csv serienbrief datenzusammenführung serie
asset assets icon | stock symbol illustration icon icons symbole material
logo pattern asset | muster wappen
extract_palette palette | pick aus
web search | google internet news recherche internet recherchieren
fetch scrape | read page website lesen auslesen
download image | herunterladen
extension | plugin addon erweiterung erweiterungen
setting settings shortcut | preference option hotkey einstellung einstellungen tastenkürzel kürzel tastatur
accessibility alt | a11y contrast barrierefrei barrierefreiheit alternativtext
accessibility contrast lint | readable legible lesbar lesen leserlich
translate | language übersetzen übersetze übersetzung sprache
read | open view lesen lies vorlesen
write | type schreiben schreib
add text | write type words schreib schreibe schreiben
write range value | cell enter eintragen eintrag zelle wert werte trag trage
insert text | paragraph sentence absatz satz
join merge | combine unite zusammenführen verbinden
lock hide visible | invisible sperren ausblenden verstecken unsichtbar sichtbar
round corner radius style | rounded ecken abrunden abgerundet runde
spacing distribute gap | distance abstand abstände gleichmäßig
measure | distance width messen abmessung maße
screenshot | capture screen bildschirmfoto aufnahme
link chart refresh | update aktualisieren aktualisiere
`;

/** Words that say nothing about what is wanted. */
export const EMPTY = `make makes made making put set let give get use show me see mach mache machen macht setz setze stell stelle gib lass zeig zeige soll
a an the to of in on at by for from with into onto over under and or but is are be it its this that these those my me i we you your our us he she they them can could would should will please want need like some any all as so if then than do does did done have has had how there here just only also more very too up out off about which what who when where between after before every each other same one
ein eine einen einem einer eines der die das den dem des und oder aber ist sind sein es im in am an auf aus bei mit von vom zu zum zur für über unter in ins ich du er sie wir ihr mein meine meinen meinem meiner dein deine deinen unser unsere mir mich dir dich uns bitte kann kannst könntest soll sollen will möchte würde hätte gern gerne mal doch noch auch nur so wie was wer wo wenn dann als nicht kein keine alle alles jede jeden jedes jeder dieser diese dieses diesen diesem hier da dort sehr mehr man einmal etwas damit dass nach vor zwischen um the
zwei drei vier fünf beide beiden erste ersten zweite zweiten dritte dritten letzte letzten two three four five both first second third last genau ganz ganze ganzen exactly whole möchten brauche brauchen need lassen lasse want`;
