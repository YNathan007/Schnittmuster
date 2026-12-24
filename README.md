# Schnittmuster

Ein kleines Programm im Browser, mit dem du Schnittmuster **von Hand zeichnen und bearbeiten** kannst.
Alle Längen werden in Zentimetern angezeigt.

> Das ist ein erster Prototyp. Drucken auf A4-Seiten kommt später.

## Was das Programm schon kann

- Zeichenfläche mit Zentimeter-Raster (Zahlen am Rand alle 10 cm)
- **Gerade Linien** zeichnen: Punkt für Punkt klicken
- **Kurven** zeichnen: beim Setzen eines Punktes die Maus gedrückt halten und ziehen
- **Formen schließen**: auf den ersten Punkt klicken
- **Bearbeiten**: Punkte und Kurven-Anfasser mit der Maus verschieben, ganze Linien verschieben
- **Länge jeder Linie** in cm direkt an der Linie, Gesamtlänge bzw. Umfang unten rechts
- **Nahtzugabe** für geschlossene Formen (Breite in cm frei einstellbar), wird als Schnittkante außen herum angezeigt
- **Eigene Nahtzugabe pro Kante**, z. B. breiter Saum
- **Abnäher** und **Passzeichen** auf jeder Kante
- Rückgängig (Strg+Z) und Wiederholen (Strg+Umschalt+Z)
- **Speichern und Öffnen** (Datei `*.schnitt.json`) zum Weiterbearbeiten
- **Export als SVG** im Maßstab 1:1 (z. B. für Inkscape oder zum Drucken): Schnittkante durchgezogen, Nählinie gestrichelt

## Schnittmuster aus Maßen erzeugen (Generator)

Eine zweite Seite: <https://ynathan007.github.io/Schnittmuster/generator.html>

- Kleidungsstück wählen: **Hose, T-Shirt, Pulli, Kapuzenpulli, Hemd oder Jacke**
- Maße eingeben (jedes Feld erklärt kurz, wie man misst; Beispielwerte sind vorausgefüllt)
- **Extras** anbauen: Halsabschluss (Bündchen, Stehkragen, Hemdkragen oder Kapuze) und Taschen (Brust-, Känguru-, Gesäß-, aufgesetzte oder Seitennahttaschen), je nach Kleidungsstück. Die gestrichelten Umrisse zeigen, wo eine Tasche aufgenäht wird.
- **Bund unten** und **Bund an den Ärmeln** (alle Oberteile): zieht das Teil am Ende zusammen.
  - **Dehnbar:** Bündchenstoff, beim Annähen gleichmäßig dehnen. **Fest (geknöpft):** fester Stoff mit Einlage, der Stoff darüber wird eingekräuselt oder in Falten gelegt (nur Hemd und Jacke).
  - **Weite:** „Liegt am Körper an“ richtet sich nach Hüfte und Handgelenk (beim T-Shirt nach dem Oberarm), egal wie weit das Teil darüber ist. „Selbst einstellen“ zeigt oben bei den Maßen ein Feld für die Weite in cm.
  - **Mehr Weite an der Hüfte** macht nur das Teil unten weiter, der anliegende Bund zieht es wieder zusammen.
  - Die Höhe steht oben bei den Maßen. Gesamtlänge und Ärmellänge bleiben gleich, der Stoff darüber wird um die Bundhöhe kürzer. Nur der Jackenärmel endet mit Bund am Handgelenk statt 2 cm darunter.
  - Die Tabelle „Sitz“ in der 3D-Ansicht zeigt, ob der Bund noch über Hüfte und Handgelenk passt.
- **Bund unter der Taille** (Hose): So tief sitzt der Bund. Voreingestellt sind 4 cm, also knapp unterhalb vom Bauchnabel; 0 ergibt eine hohe Hose. Alle Maße misst du weiter ab der Taille, das Programm zieht den Rest selbst ab.
- **Bundfalten** (Hose vorne): 1 bis 3 je Bein, gelegt zur Seitennaht, zur vorderen Mitte oder als Kellerfalte.
  - Tiefe, zugenähte Länge, Abstand zur Bügelfalte und Abstand untereinander stehen danach oben bei den Maßen.
  - Die Vorderhose bekommt oben Mehrweite, die bis zum Knie ausläuft (bei kurzen Hosen bis zum Saum). Bund, Seitennaht und Innennaht passen weiter zusammen.
  - Im Schnitt: Die beiden Linien einer Falte in Pfeilrichtung aufeinanderlegen und bis zum Querstrich zunähen.
  - Passen nicht alle Falten in die Hose, macht das Programm es mit weniger oder flacheren und sagt dazu Bescheid.
- **Bügelfalte** (Hose vorne und hinten): wird eingezeichnet und in 3D als Kante gezeigt.
- Die Schnittteile erscheinen sofort mit Name, Zuschnitt-Anzahl, Fadenlauf und Nahtzugabe
- **Als SVG herunterladen** (1:1, mit 10-cm-Kontrollquadrat) oder **Im Editor öffnen**, um von Hand weiterzuarbeiten

Es sind einfache Grundschnitte ohne Abnäher (Konstruktion in `src/generator/garments.ts`, Extras in `src/generator/extras.ts`).
Die Bequemlichkeitszugaben und Formeln sind Erfahrungswerte: vorher ein Probeteil nähen.

### Am Körper ansehen (3D)

Im Generator oben auf **„🧍 Am Körper ansehen (3D)“** klicken. Die Schnittteile werden virtuell zusammengenäht und einer Puppe angezogen.

- **Drehen:** mit der Maus (oder dem Finger) ziehen. **Zoomen:** Mausrad oder zwei Finger. Knöpfe für Vorne, Seite, Hinten.
- **Stoff ziehen:** Kleidung anfassen und ziehen, zum Beispiel die Hose am Bund höher oder tiefer. Neben der Kleidung ziehen dreht die Ansicht. „Neu anziehen“ setzt alles zurück, ohne das Häkchen „✋ Stoff ziehen“ dreht jedes Ziehen die Ansicht. Das Schnittmuster ändert sich dabei nicht.
- **Körper verstellen:** rechts Größe, Umfänge und Form (Busen, Bauch, Po) schieben oder einen Beispielkörper wählen.
- **„Deine Maße von links übernehmen“** gibt der Puppe die Maße aus dem Formular. Ohne Häkchen siehst du, wie dasselbe Teil an einem anderen Körper sitzt.
- **„Sitz einfärben“:** Rot = Stoff spannt, Blau = Stoff steht weit ab. Die Tabelle „Sitz“ zeigt die Weiten in cm.

- **Stoff:** Stoffart wählen (z. B. Jersey, Seide, Jeans, Wollstoff) oder Dicke und Dehnbarkeit selbst einstellen. Dünner Stoff wirft viele kleine Falten, dicker wenige große. Auch die Oberfläche ändert sich: Strick zeigt Maschen, Jeans die schräge Webart, Seide glänzt.
- Beim Verstellen erscheint der Körper kurz als grobe Vorschau und wird fein, sobald die Kleidung sitzt.

Der Faltenwurf ist eine vereinfachte Berechnung und ersetzt kein Probeteil.

### Selbst gezeichnete Schnitte anziehen

Im Editor oben auf **„🧍 Anziehen (3D)“** klicken.

- Das Programm **vermutet**, welche Form welches Teil ist (Vorderteil, Rücken, Ärmel, Hose, Rock …). Links kannst du es ändern.
- Ist nur eine Hälfte gezeichnet (Stoffbruch), „halbes Teil“ ankreuzen: die andere Seite wird gespiegelt.
- Die **roten Punkte** sind die Ecken, an denen genäht wird (Schulter, Achsel, Saum …). Sitzt einer falsch, einfach verschieben.
- **Bund:** ein Rechteck in doppelter Bundhöhe zeichnen (es wird der Länge nach gefaltet) und als „Bund unten am Oberteil“ oder „Bund am Ärmel“ zuordnen. Mit Übertritt gilt er als fester, geknöpfter Bund, ohne als dehnbar.
- Fehlt der Rücken, wird das Vorderteil für beide Seiten benutzt. Passen Nahtlängen nicht zusammen, steht dort ein Hinweis.
- Die Zuordnung wird mit „Speichern“ in der Datei abgelegt.

Eine Form = ein Stück Stoff. Abnäher, Taschen, Kragen und Oberteile aus mehr als Vorderteil, Rücken und Ärmeln werden noch nicht zusammengenäht.

## Online öffnen (ohne Installation)

Das Programm wird automatisch auf **GitHub Pages** veröffentlicht, sobald sich etwas im Hauptzweig `main` ändert:

👉 <https://ynathan007.github.io/Schnittmuster/>

(Einmalig muss dafür in GitHub unter **Settings → Pages → Source** „GitHub Actions“ eingestellt sein.)

## Auf dem eigenen Computer starten (für Entwickler)

Du brauchst dafür einmalig **Node.js** (kostenlos): auf <https://nodejs.org> die Version „LTS“ herunterladen und installieren.

Dann:

1. Dieses Repository herunterladen: auf GitHub oben auf den grünen Knopf **„Code“** → **„Download ZIP“** klicken und die ZIP-Datei entpacken.
   (Wer Git kennt: `git clone https://github.com/YNathan007/Schnittmuster.git`)
2. Ein Terminal im entpackten Ordner öffnen:
   - **Windows:** Ordner im Explorer öffnen, oben in die Adresszeile `cmd` tippen und Enter drücken.
   - **Mac:** Rechtsklick auf den Ordner → „Neues Terminal beim Ordner“.
3. Einmalig die benötigten Bausteine installieren:
   ```
   npm install
   ```
4. Das Programm starten:
   ```
   npm run dev
   ```
5. Im Terminal erscheint eine Adresse wie `http://localhost:5173`. Diese im Browser öffnen. Fertig!

Zum Beenden im Terminal **Strg+C** drücken. Beim nächsten Mal reichen die Schritte 2, 4 und 5.

## Stoffverbrauch berechnen

Im Editor oder im Generator auf **„🧵 Stoffverbrauch“** klicken. Das Programm legt alle Teile platzsparend auf den Stoff und zeigt, wie viel Meter du brauchst.

- **Stoffbreite** eintragen (steht am Stoffballen), dazu Rand, Abstand und Reserve fürs Einlaufen.
- Bei jedem Teil stehen **Anzahl**, **gegengleich** (jedes zweite Stück gespiegelt) und **Fadenlauf**. Aus dem Generator ist das schon ausgefüllt, im Editor gilt zuerst 1 Stück mit senkrechtem Fadenlauf.
- **„Stoff hat eine Richtung“** ankreuzen, wenn kein Teil auf dem Kopf stehen darf.
- Der Plan gilt für **einlagig** ausgebreiteten Stoff und lässt sich ausdrucken.

Das Programm probiert viele Anordnungen durch und nimmt die kürzeste, die es findet. Mit Geduld von Hand geht es manchmal noch etwas knapper.

## Bedienung

| Was | Wie |
| --- | --- |
| Werkzeug **Zeichnen** | Knopf „Zeichnen“ oder Taste **Z** |
| Punkt setzen (gerade Linie) | Klicken |
| Kurvenpunkt setzen | Klicken und mit gedrückter Maus ziehen |
| Form schließen | Auf den ersten Punkt klicken |
| Linie beenden | **Enter** oder **Esc** |
| Werkzeug **Bearbeiten** | Knopf „Bearbeiten“ oder Taste **B** |
| Punkt oder Anfasser verschieben | Anklicken und ziehen |
| Ganze Linie verschieben | Auf die Linie (nicht auf einen Punkt) klicken und ziehen |
| Punkt einfügen | Doppelklick auf die Linie |
| Ecke ↔ runder Punkt | **Alt** + Klick auf den Punkt |
| Anfasser einzeln knicken | **Umschalt** gedrückt halten beim Ziehen eines Anfassers |
| Punkt oder Linie löschen | Auswählen, dann **Entf** |
| Zoomen | Mausrad |
| Ansicht verschieben | Rechte (oder mittlere) Maustaste gedrückt halten und ziehen |
| Rückgängig / Wiederholen | **Strg+Z** / **Strg+Umschalt+Z** |

### Nahtzugabe

Die Linie, die du zeichnest, ist die **Nählinie**. Sobald eine Form geschlossen ist, zeichnet das Programm außen herum die **Schnittkante** (orange), also Nählinie plus Nahtzugabe.

- Das Feld **„Nahtzugabe … cm“** oben gilt für **neue Formen**, solange nichts ausgewählt ist (Standard: 1 cm).
- Wählst du mit „Bearbeiten“ eine Form aus, zeigt und ändert das Feld die Nahtzugabe **dieser Form**. Mit 0 hat die Form keine Nahtzugabe.
- Offene Linien (nicht geschlossen) bekommen keine Nahtzugabe.
- **Eigene Breite für eine Kante** (z. B. 3 cm am Saum): mit „Bearbeiten“ auf die Kante klicken und rechts im Kästchen die Nahtzugabe eintragen. „Wie ganze Form“ nimmt den eigenen Wert wieder weg. Mit 0 bekommt die Kante keine Zugabe, z. B. am Stoffbruch.

### Abnäher

Werkzeug **„Abnäher“** (Taste **A**) wählen und auf die Kante einer geschlossenen Form klicken. Breite, Tiefe und Abstand zur eingekreisten Ecke stellst du rechts im Kästchen ein, oder du ziehst an der Spitze (Tiefe) oder an einem Schenkel (Lage). An der Kante steht danach auch die **genähte Länge**, also die Länge mit geschlossenem Abnäher.

Die Spitze liegt immer genau über der Mitte, damit beide Schenkel gleich lang sind. Schräge Abnäher gehen noch nicht.

### Passzeichen

Werkzeug **„Passzeichen“** (Taste **P**) wählen und auf die Kante klicken. Damit zwei Teile zusammenpassen, setzt du auf beiden Teilen ein Passzeichen mit dem **gleichen Abstand** zur Ecke. Ein doppeltes Passzeichen ist üblich, um die hintere Seite zu kennzeichnen.

Abnäher und Passzeichen werden mitgespeichert und stehen auch im SVG.

Mit „Am Raster einrasten“ springen Punkte auf das 0,5-cm-Raster. Zum freien Zeichnen das Häkchen entfernen.

## Für Entwickler

- [Vite](https://vite.dev) + TypeScript
- [Paper.js](http://paperjs.org) für Linien, Bézier-Kurven und Anfasser
- [clipper-lib](https://www.npmjs.com/package/clipper-lib) (Clipper von Angus Johnson) für die Nahtzugabe
- Stoffverbrauch: `src/fabric/nest.ts` legt die Teile aus (No-Fit-Polygone mit clipper-lib), `src/fabric/worker.ts` rechnet im Hintergrund, `src/fabric/main.ts` Oberfläche
- `src/edges.ts` Angaben pro Kante (eigene Nahtzugabe, Abnäher, Passzeichen), `src/marks.ts` Zeichnen von Abnähern und Passzeichen
- Intern ist 1 Einheit = 1 mm; angezeigt wird in cm.
- `src/main.ts` Werkzeuge und Bedienung, `src/grid.ts` Raster, `src/storage.ts` Speichern/SVG, `src/history.ts` Rückgängig, `src/seam.ts` Nahtzugabe
- 3D-Ansicht mit [three.js](https://threejs.org): `src/body/body.ts` Körper aus Maßen, `src/body/anatomy.ts` Kopf, Hände und Füße, `src/body/cloth.ts` Zusammennähen und Stoffsimulation, `src/body/pattern.ts` nähfertiger Schnitt, `src/body/drawn.ts` gezeichnete Formen erkennen, `src/body/fabric.ts` Stoffarten, `src/body/textile.ts` Stoffoberfläche, `src/body/clothmesh.ts` feines Stoffnetz zum Zeichnen, `src/body/fit.ts` Passform-Tabelle, `src/body/view.ts` Szene und Regler, `src/dress.ts` „Anziehen“ im Editor
- `npm run build` prüft die Typen und baut eine fertige Version in `dist/`
