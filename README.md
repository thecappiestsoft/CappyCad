# CappyCad

🌐 **Opis, zrzuty ekranu i wskazówki dla nauczycieli:** [CappyCad na CappySoft.pl](https://cappysoft.pl/2026/11/29/cappycad/)

Prosty program do modelowania 3D dla szkół w stylu Tinkercada, działający **w pełni offline**.
Wersje: Windows, macOS (Intel i Apple Silicon), Linux (Debian/Ubuntu, Arch, AppImage) oraz **jeden plik HTML** do przeglądarki.

© 2026 CappySoft.pl · [www.cappysoft.pl](https://www.cappysoft.pl) · thecappiestsoft@gmail.com · licencja [MIT](LICENSE)

---

## Szybki start dla programisty

Wymagany **Node.js 20 lub nowszy** (https://nodejs.org, wersja LTS).

```bash
npm install        # zależności (pobiera m.in. Electron)
npm start          # buduje interfejs i uruchamia program w trybie deweloperskim
```

Po zmianie kodu w `src/` zamknij okno i uruchom `npm start` ponownie (budowanie trwa ok. 1 s).
Narzędzia deweloperskie przeglądarki w oknie programu: **Ctrl+Shift+I**.

| Polecenie                | Co robi                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `npm start`              | buduje interfejs (`app/`) i uruchamia program                              |
| `npm run build`          | tylko buduje interfejs do `app/`                                           |
| `npm test`               | test interpretera OpenSCAD i test dymny całego programu (ok. 20 s)         |
| `npm run test:scad`      | tylko test interpretera OpenSCAD (bez okna programu)                       |
| `npm run check:mesh`     | sprawdza, czy wszystkie kształty dają szczelne siatki do druku 3D          |
| `npm run build:html`     | składa cały program w jeden plik `dist/CappyCad.html` i `index.html`       |
| `npm run dist:win`       | instalator i wersja przenośna Windows → `release/`                         |
| `npm run dist:mac`       | aplikacja macOS (Intel + Apple Silicon) → `release/`                       |
| `npm run dist:linux`     | `.deb`, `.AppImage`, `.tar.gz` → `release/`                                |
| `npm run dist:linux:arch`| pakiet Arch Linux (`.pkg.tar.xz`, wymaga programu `bsdtar`)                |
| `npm run dist:all`       | wszystko naraz z jednego Linuksa (wymaga wine — patrz `scripts/build-all.mjs`) |
| `npm run format`         | formatowanie kodu (Prettier)                                               |

## Budowanie automatyczne (GitHub Actions)

Wersje na Windows, macOS i Linux buduje GitHub ([`.github/workflows/build.yml`](.github/workflows/build.yml)), nie trzeba robić tego ręcznie.

1. Podnieś numer `version` w `package.json` i zapisz zmianę w `main`.
2. GitHub sam zbuduje paczki, doda tag i opublikuje wydanie w zakładce *Releases*. Bez kompletu paczek nic się nie opublikuje.

Budowanie bez wydania: zakładka *Actions* → *Budowanie aplikacji* → *Run workflow*. Skrypty opisane poniżej nadal działają lokalnie.

## Gotowe skrypty budowania (dla osób, które nie programują)

Skrypty same sprawdzają Node.js, instalują zależności, uruchamiają test i budują program.
Pierwsze uruchomienie wymaga internetu (pobranie zależności) i trwa kilka minut.

| System  | Wersja desktopowa                                     | Jeden plik HTML                         |
| ------- | ----------------------------------------------------- | --------------------------------------- |
| Windows | `build-windows.bat` (dwuklik)                         | `build-html.bat` (dwuklik)              |
| macOS   | `build-macos.command` (dwuklik)                       | `build-html.command` (dwuklik)          |
| Linux   | `./build-linux.sh`                                    | `./build-html.sh`                       |

- Wyniki: wersje desktopowe w `release/`, plik HTML w `dist/CappyCad.html`.
- `index.html` w katalogu głównym to ten sam program w jednym pliku — trzymany w repozytorium, żeby działał
  od razu jako strona (np. GitHub Pages: Settings → Pages → gałąź `main`, katalog `/`). Odśwież go poleceniem
  `npm run build:html` po każdej zmianie w `src/`.
- Test można pominąć: `build-windows.bat --skip-tests`, `./build-linux.sh --skip-tests`.
- Każdy system buduje wersję dla siebie (Windows → Windows, Mac → Mac, Linux → Linux).
  Wszystkie wersje z jednego komputera: `npm run dist:all` na Linuksie (opis w `scripts/build-all.mjs`).
- macOS: jeśli system nie pozwala uruchomić pliku `.command`, wykonaj w Terminalu `chmod +x *.command *.sh`.
- Linux: pakiet dla Archa powstaje tylko, gdy zainstalowany jest `bsdtar`
  (`sudo apt install libarchive-tools` lub `sudo pacman -S libarchive`).

## Struktura projektu

```
src/                    kod interfejsu (przeglądarka / okno Electrona)
  app.js                główny moduł: scena, obiekty, narzędzia, panele, pliki (spis treści na początku pliku)
  shapes.js             katalog kształtów (SHAPES) i ich generatory (makeRaw), import SVG
  mech.js               gwinty metryczne ISO, śruby, nakrętki, otwory normowe
  deform.js             wyginanie, skręcanie, zwężanie
  bones.js              kości (szkielet): obracanie części bryły w zasięgu kości
  csg.js                łączenie / wycinanie brył (Manifold, z zapasowym three-bvh-csg)
  solid.js              warstwa nad biblioteką Manifold (szczelne siatki do druku)
  geomutil.js           drobne narzędzia geometrii (orientacja trójkątów, czyszczenie atrybutów)
  scad.js               interpreter języka OpenSCAD i odczyt parametrów (Customizer)
  scad-geom.js          operacje OpenSCAD na bryłach (Manifold)
  scad-model.js         kod + parametry -> geometria Three.js
  scad-ui.js            panel parametrów i okno z kodem
  scad-samples.js       przykładowe modele OpenSCAD (dwujęzyczne)
  examples.js           przykładowe projekty i ćwiczenia (dane dwujęzyczne)
  capy.js               pomocnik Cappy: porady i podpowiedzi sytuacyjne
  help.js               okno pomocy (PL / EN)
  i18n.js, i18n-en.js   tłumaczenie interfejsu i słownik angielski
  icons.js              ikony SVG interfejsu
  qr.js                 generator kodów QR (ISO/IEC 18004) i odczyt kodu z obrazu
  threemf.js            zapis 3MF (osobne bryły z kolorami — druk wielokolorowy)
  zip.js                zapis archiwum ZIP (3MF, paczki STL, pobieranie w przeglądarce)
  index.html, style.css układ i wygląd (motyw jasny i ciemny)
  assets/               obrazy interfejsu (ikona, Cappy)
  data/                 dane generowane: czcionka (font.json), obrys kapibary (capy-outline.json)
electron/               proces główny Electrona (okno, systemowe okna plików) i preload
scripts/                budowanie: interfejs, jeden plik HTML, wszystkie wersje, podpis macOS
test/                   test dymny w oknie programu i test interpretera OpenSCAD
tools/                  narzędzia: konwersja czcionki, obrys kapibary z logo, kontrola siatek
assets/                 ikony aplikacji dla instalatorów (ico, icns, png) i ikona źródłowa
docs/                   dokumentacja: architektura, licencje; docs/user/ — instrukcje dla użytkowników
build-*.bat / .command / .sh   gotowe skrypty budowania
electron-builder.yml    konfiguracja instalatorów i paczek
index.html              gotowy program w jednym pliku (generowany: npm run build:html) — strona WWW
```

Foldery `app/`, `dist/`, `release/` i `node_modules/` powstają podczas budowania — nie trzymaj ich w repozytorium.

## Jak to działa — w skrócie

Szczegóły: **[docs/ARCHITEKTURA.md](docs/ARCHITEKTURA.md)**.

- **Jeden kod, trzy postacie.** Interfejs (`src/`) jest pakowany esbuildem do jednego pliku JS. Electron wyświetla go
  w oknie programu, a `scripts/build-html.mjs` osadza go razem ze stylami i obrazami w jednym pliku HTML.
- **Kształty** to funkcje generujące geometrię (`makeRaw`) z parametrów. Każda geometria jest normalizowana
  (środek podstawy w punkcie 0,0,0) i zapamiętywana; obiekt na scenie to ta geometria przeskalowana do wymiarów w mm.
- **Grupowanie** wykonuje operacje logiczne (suma brył, odjęcie otworów) silnikiem **Manifold**, który zawsze zwraca
  szczelną siatkę — wymóg slicerów drukarek 3D. Eksport STL łączy wszystkie bryły w jedną szczelną bryłę.
- **Dzielenie modelu** (menu *Podziel*): kształtem, płaszczyzną, na osobne bryły i **Auto-Split** dla modeli
  większych niż drukarka. Wyniki są grupami, więc można je rozgrupować. **Pędzel** koloruje obiekty lub zakreślone
  obszary, a **eksport 3MF** zachowuje kolory i części dla druku wielokolorowego.
- **Modele OpenSCAD** (*Wstaw → Model OpenSCAD*): program sam wykonuje kod `.scad`, a zmienne z początku kodu pokazuje
  w panelu obiektu jako suwaki, listy i pola, tak jak OpenSCAD Customizer. Model z ustawionymi parametrami można zapisać do `.scad`.
- **Projekt** (`.cappycad`) to JSON: lista obiektów z parametrami i położeniem. Grupy przechowują swoje części,
  więc można je rozgrupować także po ponownym otwarciu.
- **Offline i prywatność:** program nie wykonuje żadnych połączeń sieciowych; Electron blokuje nawigację i nowe okna.

## Licencja

**MIT** — © 2026 CappySoft.pl ([www.cappysoft.pl](https://www.cappysoft.pl)). Pełny tekst: [LICENSE](LICENSE).
Możesz używać, zmieniać i rozpowszechniać program (także komercyjnie), pod warunkiem dołączenia informacji
o prawach autorskich i tekstu licencji.

Biblioteki zewnętrzne i ich licencje: [docs/LICENCJE-ZEWNETRZNE.md](docs/LICENCJE-ZEWNETRZNE.md).
Informacje licencyjne bibliotek są zachowywane w zbudowanym kodzie (`legalComments: 'eof'` w `scripts/esbuild-options.mjs`),
a tekst licencji programu trafia do każdej wersji (`app/LICENSE.txt`, strona licencji w instalatorze Windows).

## Kontakt

[www.cappysoft.pl](https://www.cappysoft.pl) · thecappiestsoft@gmail.com

## Dostępność

Stan dostępności (WCAG 2.2 AA) opisuje [DOSTEPNOSC.md](DOSTEPNOSC.md).
