# Dostępność: CappyCad

Cel: WCAG 2.2, poziom AA. Wzorzec: cappy-a11y v1.
Ostatni przegląd: 2026-12-27 (axe-core w Chrome, klawiatura sprawdzona skryptem, szerokość 320 px czyli powiększenie 400%, czytanie kodu).

Czytnik ekranu (NVDA) i test ręczny: jeszcze nie wykonane.

Błędy WCAG w axe przed i po poprawkach: 878 → 0. Liczone łącznie na 76 ekranach, po polsku i angielsku, przy 1280 i 320 px. Test automatyczny wykrywa tylko część problemów.

## Spełnione

- [x] Link „Przejdź do treści”, główny obszar strony, nagłówek i nazwa ekranu w tytule karty (1.3.1, 2.4.1, 2.4.2)
- [x] Język strony zmienia się razem z PL/EN (3.1.1)
- [x] Okna mają nazwę, zatrzymują w sobie fokus, zamyka je Esc, a fokus wraca na przycisk (2.1.2, 2.4.3, 4.1.2)
- [x] Pola, listy i przyciski mają nazwy, a wybrane przyciski mają stan (1.3.1, 4.1.2)
- [x] Kontrast tekstu co najmniej 4,5 : 1 na sprawdzonych ekranach (1.4.3)
- [x] Komunikaty są ogłaszane czytnikowi (4.1.3)
- [x] Wskaźnik z klawiatury: na obszarze rysowania Enter go włącza, strzałki prowadzą, spacja przytrzymuje, więc da się rysować i przeciągać bez myszy (2.1.1, 2.5.7). Kształty z palety dodaje Enter, a położenie i wymiary wpisuje się w pola
- [x] Napisy, przyciski i odznaki poziomów mają czytelny kontrast

## Do zrobienia

- [ ] Test z NVDA i ręczny test klawiaturą.

## Znane ograniczenia

- Model 3D nie ma opisu słowami.

## Zgłaszanie problemów

Problemy z dostępnością: zakładka Issues w tym repozytorium albo kontakt przez cappysoft.pl.
