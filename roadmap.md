# Anmeldedaten teilen
- [ ] Primäres natives Teilen für neue, zurückgesetzte und aktive Ableser mit exakt begrenztem Text
- [ ] Kopier- und manuellen Fallback ohne Aktion bei Abbruch sowie Alias-/Sperrschutz ergänzen
- [ ] Mobil, Desktop, Tastatur, Payload, Erstellung und Reset ohne externe Nachrichten testen
- [ ] Commit, Builds, reguläre Veröffentlichung und Live-Abgleich abschließen

# QR-Handy-Einstieg und Team-End-to-End
- [x] Lokalen QR-Code für Übergabe nach Anlage/Reset und bestehende aktive Ableser ergänzen
- [x] Tastatur, Mobilansicht, Fehlerfall und tatsächlich decodierten QR-Inhalt testen
- [x] Vollständige Team-/Ableserkette ohne Kundenkonten oder Athos-Daten simuliert prüfen; echter isolierter Supabase-E2E blockiert: kein Docker und kein separates Testprojekt
- [ ] Builds, Produktionsveröffentlichung, Pages-Liveabgleich und Commit abschließen

# Härtung der Ableser-Kennwortfreigabe
- [x] Direkte authenticated-Freigabe entfernen; serverseitiger Hash-, Generations- und Sitzungsnachweis
- [x] Statischen Client auf geprüften Serverabschluss umstellen und Reset-Hinweis präzisieren
- [x] Direkte Datenzugriffe, alte Sitzungen und Rollen ohne reale Konten testen
- [ ] Migration, Produktiv-API und Pages-Build synchronisieren — Migration und Builds abgeschlossen; Veröffentlichung und Live-Abgleich offen

# Ableser-Team
- [x] Team-Navigation und /team für freigegebene Unternehmensleitungen
- [x] Sichere Ableser-Anlage, Startkennwort-Reset und bestätigten Entzug ohne Testkonten
- [x] Erstlogin-/Reset-Kennwortwechsel und filialgebundene mobile Erfassung/Verlauf
- [x] RLS/RPC/Auth-Provisionierung, Isolation und Fehlerfälle migrieren und testen
- [x] TNC-API veröffentlichen und mit CORS/Anmeldeschutz prüfen
- [ ] Pages-Asset `index-CpA6mXua.js` auf tnc-insights.de bestätigen — blockiert: GitHub-Synchronisierung und Pages-Deployment laufen nach dem Abschluss

# Phase 1
- [x] Login-Bestätigung, bewusster Neuversand und technische Reset-Fehler prüfen (Tests und simulierte Vorschau; echte Zustellung nicht geprüft)
- [x] Bestätigungsdialog nach der Registrierung mit Spam-Ordner-Hinweis (Tests und Vorschau mit simulierter Anmeldung; echte E-Mail-Zustellung nicht geprüft)
- [x] Zentrale 3-Schritt-Einrichtung für freigegebene Unternehmensleitungen am Dashboard-Einstieg (inkl. bestehendem Unternehmen Athos, DB-Migration mit RLS)
- [x] Einrichtung mit lokaler Entwurfsablage und Validierung
- [x] Demo-Startseite mit drei Studios und konsistenter Statuslogik
- [x] Übergänge und gekennzeichnete spätere Bereiche
- [x] Darstellung auf Mobilgeräten und Funktionstests

# Admin-Unternehmen
- [x] Echte Unternehmensliste mit Suche und Filialanzahl
- [x] Mandantengebundene Betreuung und protokollierte Korrektur
- [x] Tests und anonymer Zugriffsschutz; simulierte Unternehmenswechsel und Speicherabläufe
- [ ] Echte Admin-/Kundenprüfung mit zwei Testunternehmen und gespeicherter Korrektur — blockiert: keine verfügbare Testanmeldung und nur ein Unternehmen; keine Produktivdaten für Tests verändern
- [ ] Stellvertretung mit echter Sitzung prüfen — blockiert: externe Supabase stellt hier keine Testsitzung bereit
# Admin-Unternehmensdashboard
- [x] Globalen Admin-Dashboardpunkt entfernen; gemeinsamen Kundendashboard-Tab ergänzen
- [x] Vollständige mandantengebundene RPC-Daten, Migration und Tests prüfen
- [x] Desktop/Mobil, beide Admin-Rollen, Kundenpfad und Unternehmenswechsel simuliert prüfen; Vorschau und statischen Build prüfen
- [ ] Echte angemeldete Admin-/Kundenprüfung — blockiert: Testsitzung für externe Supabase nicht verfügbar
- [ ] Neues Asset auf tnc-insights.de bestätigen — blockiert: GitHub-Übertragung erfolgt erst nach Abschluss
