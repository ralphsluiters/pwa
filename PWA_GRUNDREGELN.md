# Allgemeine Regeln für die Erstellung von PWAs

Diese Regeln dienen als gemeinsame Grundlage für neue PWAs in diesem Projekt. Sie leiten sich aus den Requirements der [Karteikarten-PWA](./karteikarten/requirements.md) und von [Square Eyes](./square_eyes/requirements.md) ab. App-spezifische Anforderungen werden zusätzlich in der jeweiligen `requirements.md` festgehalten.

Die Begriffe **MUSS**, **SOLL** und **KANN** kennzeichnen verbindliche Anforderungen, empfohlene Anforderungen und optionale Anforderungen.

## 1. Plattform und Bedienung

- Die App MUSS für Smartphones und eine Bedienung mit Touch ausgelegt sein; Android mit Chrome ist ein verbindliches Zielgerät. Desktop-Browser KÖNNEN zusätzlich unterstützt werden.
- Die Oberfläche SOLL mobile-first gestaltet sein: gut lesbare Schrift, ausreichende Kontraste, große Touch-Ziele, sinnvolle Darstellung im Hochformat und möglichst wenige Schritte für häufige Aktionen.
- Die App MUSS grundlegende Bedienhilfen unterstützen: verständliche Beschriftungen, Tastaturbedienbarkeit, skalierbare Schrift und zugängliche Namen für interaktive Elemente.
- Installations- und Offline-Funktionen MÜSSEN über ein gültiges Web-App-Manifest, passende Icons, einen Service Worker und HTTPS beziehungsweise einen geeigneten sicheren Kontext bereitgestellt werden.
- Die App SOLL im installierten Modus ohne Browser-Chrome funktionieren und auch im Browser nutzbar bleiben.

## 2. Offline-Betrieb

- Nach dem ersten erfolgreichen Laden MUSS die PWA auf Android auch ohne Netzwerkverbindung starten.
- Mindestens App-Shell, Navigation und alle zentralen Funktionen, die mit lokal gespeicherten Daten arbeiten, MÜSSEN offline verfügbar sein.
- Lokale Daten MÜSSEN offline gelesen und – soweit fachlich passend – erstellt, bearbeitet und gelöscht werden können.
- Funktionen, die externe Dienste benötigen, etwa Suche, Synchronisierung oder entfernte Bilder, MÜSSEN ihren Online-Bedarf kenntlich machen. Ein Ausfall darf lokale Funktionen nicht blockieren.
- Service-Worker-Updates und Cache-Bereinigungen DÜRFEN keine Benutzerdaten löschen. Es dürfen nur nicht mehr benötigte zwischengespeicherte App-Ressourcen entfernt werden.
- Der Offline-Zustand und Fehler bei Netzwerkzugriffen SOLLEN verständlich angezeigt werden; fehlgeschlagene Anfragen dürfen nicht wie erfolgreiche Aktionen erscheinen.

## 3. Lokale Daten und Datenschutz

- Wenn die App Daten lokal speichert, MUSS sie eine geeignete persistente Browser-Speicherung verwenden, zum Beispiel IndexedDB für strukturierte Daten.
- Die App SOLL auf die begrenzte und möglicherweise entziehbare Browser-Speicherung hinweisen. Wo unterstützt, SOLL sie persistenten Speicher anfragen.
- Personenbezogene oder vertrauliche Daten DÜRFEN nicht ohne klare fachliche Notwendigkeit an externe Dienste übertragen werden.
- API-Schlüssel und andere Zugangsdaten DÜRFEN nicht als vertrauliche Werte fest in den Client-Quellcode oder ein öffentliches Repository eingebaut werden.
- Externe Datenquellen, Berechtigungen, Nutzungslimits und mögliche Kosten MÜSSEN dokumentiert sein. Scraping oder nicht genehmigte Zugriffe dürfen nicht als Ersatz verwendet werden.
- Externe Fehler, ungültige Antworten, Nutzungslimits und fehlende Datensätze MÜSSEN sichtbar und unterscheidbar behandelt werden. Lokale Daten bleiben dabei erhalten.

## 4. Backup, Wiederherstellung und Datenmigration

- Jede PWA, die Benutzerdaten speichert, MUSS in den Einstellungen eine Möglichkeit zum vollständigen Backup-Export und zur Wiederherstellung anbieten.
- Ein vollständiges Backup MUSS alle für die Wiederherstellung notwendigen Benutzerdaten enthalten, einschließlich fachlicher Datensätze, Beziehungen, Status, Historie und nutzerseitiger Einstellungen, sofern diese exportierbar sind. Geheimnisse wie API-Schlüssel SOLLEN standardmäßig ausgeschlossen werden.
- Das Backup MUSS ein eigenes, explizites Format- beziehungsweise Schema-Versionsfeld enthalten. Diese Version ist unabhängig von der App-Version und von der IndexedDB-Schema-Version.
- Bei jeder inkompatiblen Änderung am Backupformat MUSS dessen Versionsnummer erhöht und eine Migration für alle weiterhin unterstützten älteren Backupversionen ergänzt werden.
- Backups der letzten veröffentlichten Version MÜSSEN nach einem App-Update weiterhin importierbar sein. Die Migration MUSS Daten erhalten; fehlende neue Felder dürfen mit dokumentierten, sicheren Standardwerten ergänzt werden.
- Backups mit unbekannten zukünftigen Formatversionen MÜSSEN abgelehnt werden, ohne den vorhandenen Datenbestand zu verändern.
- Vor einer Wiederherstellung MUSS die App Datei und Daten validieren. Sie SOLL eine Vorschau mit Inhalt und Änderungswirkung zeigen und MUSS vor dem Ersetzen vorhandener Daten bestätigen lassen.
- Eine ungültige oder fehlgeschlagene Wiederherstellung DARF den bestehenden lokalen Datenbestand nicht teilweise überschreiben. Der Austausch muss atomar erfolgen oder durch eine sichere Rollback-Strategie geschützt sein.
- App-Updates MÜSSEN lokale Datenbankschemata explizit migrieren, falls sich diese ändern. Ein App-Update darf vorhandene Daten nicht stillschweigend zurücksetzen.
- Export und Import SOLLEN direkt im Einstellungs- oder Datenverwaltungsbereich erreichbar sein; Erfolg und Fehler MÜSSEN eindeutig gemeldet werden.

## 5. Versionierung und Aktualisierungen

- Jede App MUSS eine sichtbare Versionsnummer besitzen.
- Die App-Version MUSS an einer zentralen Stelle verwaltet und in der App angezeigt werden. Änderungen an dieser Versionsquelle MÜSSEN beim Release konsistent mit Manifest, Service Worker und Release-Metadaten gehalten werden.
- Eine Änderung am ausgelieferten App-Code SOLL die App-Version erhöhen, damit Nutzer und Service Worker neue Dateien eindeutig erkennen können.
- App-Version, lokale Datenbankschema-Version und Backupformat-Version MÜSSEN als getrennte Versionen behandelt werden.
- Service-Worker-Updates MÜSSEN sicher aktiviert werden, ohne laufende Benutzereingaben oder lokal gespeicherte Daten zu verlieren.

## 6. Splashscreen und App-Informationen

- Die App MUSS einen kurzen, zur App passenden Start-/Titelscreen mit App-Namen, Icon und Versionsnummer enthalten.
- Der Splashscreen SOLL nach kurzer Zeit automatisch verschwinden und jederzeit überspringbar sein, damit die App-Bedienung nicht unnötig verzögert wird.
- Der Splashscreen MUSS über einen Bereich wie „Über die App“ oder das Hauptmenü erneut aufrufbar sein.
- Falls eine Attribution oder Urheberangabe erforderlich ist, MUSS diese korrekt und sichtbar eingebunden werden.

## 7. Fehlerbehandlung und Datenintegrität

- Eingaben MÜSSEN vor dem Speichern validiert und Fehler verständlich erklärt werden.
- Lösch- oder Ersetzungsaktionen mit Datenverlust MÜSSEN eine Bestätigung verlangen und den betroffenen Umfang benennen.
- Fehler dürfen nicht verschluckt oder als Erfolg dargestellt werden. Wo eine Aktion teilweise erfolgreich war, MUSS die App kenntlich machen, welche Daten verarbeitet wurden und was noch fehlt.
- Wiederholte Aktionen dürfen keine unbeabsichtigten Duplikate oder Datenverluste erzeugen; fachlich erlaubte Wiederholungen müssen ausdrücklich unterstützt werden.
- Metadaten oder externe Vorschläge DÜRFEN nutzerseitig geänderte Werte nicht ungefragt überschreiben.
- Nicht verfügbare optionale Funktionen oder Daten dürfen die Kernfunktion der App nicht verhindern.

## 8. Einstellungen und Navigation

- Einstellungen MÜSSEN über einen nachvollziehbaren, konsistenten Navigationsweg erreichbar sein.
- Datenverwaltung, Backup und Wiederherstellung MÜSSEN ohne versteckte oder nur für Entwickler erreichbare Schritte auffindbar sein.
- Einstellungen für optionale externe Dienste MÜSSEN erklären, wofür sie verwendet werden und ob Daten an Dritte übertragen werden.
- Nicht verfügbare Apps oder externe Ziele MÜSSEN eine sinnvolle Web- oder lokale Alternative anbieten, sofern möglich.

## 9. Qualitätssicherung und Abnahmekriterien

Vor einem Release SOLLEN mindestens folgende Fälle getestet werden:

1. Erststart online, Installation beziehungsweise Start im PWA-Modus und anschließender Start im Flugmodus auf Android.
2. Zentrale lokale Lese- und Schreibabläufe offline sowie nach App-Neustart.
3. Update des Service Workers und Erhalt vorhandener lokaler Daten.
4. Backup exportieren, Datenbestand zurücksetzen oder leere Installation verwenden und Backup vollständig wiederherstellen.
5. Import eines Backups aus der vorherigen App-Version einschließlich Versionsmigration.
6. Ablehnung eines ungültigen oder zukünftigen Backups, ohne bestehende Daten zu verändern.
7. Netzwerkfehler, fehlende externe Treffer und nicht verfügbare optionale Dienste.
8. Bedienbarkeit auf einem kleinen Smartphone-Display sowie grundlegende Tastatur- und Screenreader-Bedienung.

Jede projektspezifische `requirements.md` SOLL daraus prüfbare Akzeptanzkriterien ableiten und zusätzliche app-spezifische Daten-, Sicherheits- und Offline-Anforderungen ergänzen.

## 10. Projektübersicht und Veröffentlichung

- Jede PWA MUSS in einem eigenen Unterverzeichnis im Projekt-Root liegen und über GitHub Pages erreichbar sein.
- Beim Hinzufügen einer PWA MUSS die Root-`index.html` um einen Eintrag mit Name, Kurzbeschreibung und relativem Link zur App ergänzt werden.
- Links und App-Assets in der Übersicht SOLLEN relativ angegeben werden, damit die Seite sowohl unter einer eigenen Domain als auch unter einem GitHub-Pages-Unterpfad funktioniert.
