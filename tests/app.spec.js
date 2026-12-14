const { test, expect } = require('@playwright/test');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..', 'soil-moisture-heatmap');
const INDEX_URL = 'file://' + path.join(APP_DIR, 'index.html');
const CSV_PATH = path.join(APP_DIR, 'soil_moisture.csv');

const loadText = (page, text) =>
  page.setInputFiles('#file-input', { name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });

test.describe('po wczytaniu soil_moisture.csv', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(INDEX_URL);
    await page.setInputFiles('#file-input', CSV_PATH);
    await expect(page.locator('#status')).toContainText('70');
  });

  test('pasek statusu podaje zakres czasowy danych', async ({ page }) => {
    await expect(page.locator('#status')).toContainText('01.01.2017, 01:00');
    await expect(page.locator('#status')).toContainText('31.12.2024, 23:00');
  });

  test('pierwszy poprawny pomiar to 01.01.2017, 01:00 (24,30 %)', async ({ page }) => {
    await expect(page.locator('#datetime')).toHaveText('01.01.2017, 01:00');
    await expect(page.locator('#value-number')).toHaveText('24,30 %');
  });

  test('suwak obejmuje wszystkie 70 127 poprawnych pomiarów', async ({ page }) => {
    await expect(page.locator('#time-slider')).toHaveAttribute('max', '70126');
  });

  test('suwak ustawiony na koniec pokazuje ostatni pomiar (17,50 %)', async ({ page }) => {
    await page.locator('#time-slider').fill('70126');
    await expect(page.locator('#datetime')).toHaveText('31.12.2024, 23:00');
    await expect(page.locator('#value-number')).toHaveText('17,50 %');
  });

  test('legenda ma tytuł i pięć opisowych przedziałów', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Wilgotność gleby', level: 2 })).toBeVisible();
    await expect(page.locator('#legend-classes li')).toContainText([
      'Bardzo sucha', 'Sucha', 'Umiarkowana', 'Wilgotna', 'Bardzo wilgotna',
    ]);
  });

  test('legenda pokazuje minimum i maksimum całego szeregu', async ({ page }) => {
    await expect(page.locator('#legend-min')).toHaveText('1,80 %');
    await expect(page.locator('#legend-max')).toHaveText('38,10 %');
  });

  test('zakresy pięciu przedziałów legendy są równe', async ({ page }) => {
    await expect(page.locator('#legend-classes li')).toContainText([
      '1,80–9,06', '9,06–16,32', '16,32–23,58', '23,58–30,84', '30,84–38,10',
    ]);
  });

  test('bieżąca wartość 24,30 % wyróżnia przedział „Wilgotna”', async ({ page }) => {
    const current = page.locator('#legend-classes li.is-current');
    await expect(current).toHaveCount(1);
    await expect(current).toContainText('Wilgotna');
  });

  test('są przyciski „Wszystkie” oraz lat 2017–2024', async ({ page }) => {
    await expect(page.locator('#year-filters button')).toHaveText([
      'Wszystkie', '2017', '2018', '2019', '2020', '2021', '2022', '2023', '2024',
    ]);
  });

  test('na starcie aktywny jest filtr „Wszystkie”', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'Wszystkie' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('kliknięcie roku zmienia aktywny przycisk', async ({ page }) => {
    await page.getByRole('button', { name: '2020', exact: true }).click();
    await expect(page.getByRole('button', { name: '2020', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Wszystkie' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('rok 2020: skala 3,10–33,90 %, początek osi czasu 01.01.2020 (23,50 %)', async ({ page }) => {
    await page.getByRole('button', { name: '2020', exact: true }).click();
    await expect(page.locator('#legend-min')).toHaveText('3,10 %');
    await expect(page.locator('#legend-max')).toHaveText('33,90 %');
    await expect(page.locator('#datetime')).toHaveText('01.01.2020, 00:00');
    await expect(page.locator('#value-number')).toHaveText('23,50 %');
  });

  test('rok 2024: skala 1,80–27,30 %', async ({ page }) => {
    await page.getByRole('button', { name: '2024', exact: true }).click();
    await expect(page.locator('#legend-min')).toHaveText('1,80 %');
    await expect(page.locator('#legend-max')).toHaveText('27,30 %');
  });

  test('rok 2017: skala 9,20–37,80 %, suwak ma 8759 pomiarów', async ({ page }) => {
    await page.getByRole('button', { name: '2017', exact: true }).click();
    await expect(page.locator('#legend-min')).toHaveText('9,20 %');
    await expect(page.locator('#legend-max')).toHaveText('37,80 %');
    await expect(page.locator('#time-slider')).toHaveAttribute('max', '8758');
  });

  test('suwak w roku 2017 kończy się na 31.12.2017 (26,90 %)', async ({ page }) => {
    await page.getByRole('button', { name: '2017', exact: true }).click();
    await page.locator('#time-slider').fill('8758');
    await expect(page.locator('#datetime')).toHaveText('31.12.2017, 23:00');
    await expect(page.locator('#value-number')).toHaveText('26,90 %');
  });

  test('„Wszystkie” przywraca skalę całego szeregu', async ({ page }) => {
    await page.getByRole('button', { name: '2020', exact: true }).click();
    await page.getByRole('button', { name: 'Wszystkie' }).click();
    await expect(page.locator('#legend-min')).toHaveText('1,80 %');
    await expect(page.locator('#legend-max')).toHaveText('38,10 %');
  });

  test('lista głębokości ma pięć warstw gruntu', async ({ page }) => {
    await expect(page.locator('#depth-select option')).toHaveText([
      '0–1 cm', '1–3 cm', '3–9 cm', '9–27 cm', '27–81 cm',
    ]);
  });

  test('warstwa 27–81 cm: skala 4,20–28,10 %, pierwszy pomiar 24,80 %', async ({ page }) => {
    await page.selectOption('#depth-select', { label: '27–81 cm' });
    await expect(page.locator('#legend-min')).toHaveText('4,20 %');
    await expect(page.locator('#legend-max')).toHaveText('28,10 %');
    await expect(page.locator('#value-number')).toHaveText('24,80 %');
  });

  test('warstwa 27–81 cm w roku 2020: skala 8,10–26,60 %', async ({ page }) => {
    await page.selectOption('#depth-select', { label: '27–81 cm' });
    await page.getByRole('button', { name: '2020', exact: true }).click();
    await expect(page.locator('#legend-min')).toHaveText('8,10 %');
    await expect(page.locator('#legend-max')).toHaveText('26,60 %');
  });

  test('Play zmienia etykietę przycisku i przesuwa oś czasu', async ({ page }) => {
    const play = page.locator('#play-btn');
    await expect(play).toHaveAttribute('aria-label', 'Odtwórz animację');
    await play.click();
    await expect(play).toHaveAttribute('aria-label', 'Zatrzymaj animację');
    await expect(page.locator('#datetime')).not.toHaveText('01.01.2017, 01:00');
  });

  test('Pause zatrzymuje animację', async ({ page }) => {
    const play = page.locator('#play-btn');
    await play.click();
    await expect(page.locator('#datetime')).not.toHaveText('01.01.2017, 01:00');
    await play.click();
    const stopped = await page.locator('#datetime').innerText();
    await page.waitForTimeout(500);
    await expect(page.locator('#datetime')).toHaveText(stopped);
  });

  test('zmiana roku zatrzymuje trwającą animację', async ({ page }) => {
    await page.locator('#play-btn').click();
    await page.getByRole('button', { name: '2020', exact: true }).click();
    await expect(page.locator('#play-btn')).toHaveAttribute('aria-label', 'Odtwórz animację');
  });

  test('marker punktu pomiarowego nie ma dymka', async ({ page }) => {
    await expect(page.locator('.station-marker')).toHaveCount(1);
    await page.locator('.station-marker').click({ force: true });
    await expect(page.locator('.leaflet-popup')).toHaveCount(0);
  });

  test('są przyciski przybliżania i oddalania', async ({ page }) => {
    await expect(page.locator('.leaflet-control-zoom-in')).toBeVisible();
    await expect(page.locator('.leaflet-control-zoom-out')).toBeVisible();
  });

  test('wskaźnik wartości jest ostatnim elementem dolnego paska', async ({ page }) => {
    await expect(page.locator('.controls > :last-child')).toHaveId('value-box');
  });

  test('dokument ma język polski i tytuł strony', async ({ page }) => {
    await expect(page.locator('html')).toHaveAttribute('lang', 'pl');
    await expect(page).toHaveTitle('Wilgotność gleby – mapa cieplna');
  });
});

test.describe('własne pliki testowe', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(INDEX_URL);
  });

  test('bez wczytanego pliku widać panel z prośbą o wybór pliku', async ({ page }) => {
    await expect(page.locator('#empty-state')).toBeVisible();
    await expect(page.locator('#play-btn')).toBeDisabled();
  });

  test('po wczytaniu pliku panel „Brak danych” znika', async ({ page }) => {
    await page.setInputFiles('#file-input', CSV_PATH);
    await expect(page.locator('#empty-state')).toBeHidden();
  });

  test('separator ; i przecinek dziesiętny', async ({ page }) => {
    await loadText(page, 'time;soil_moisture\n2020-01-01T00:00;0,25\n2020-01-01T01:00;0,30\n');
    await expect(page.locator('#time-slider')).toHaveAttribute('max', '1');
    await expect(page.locator('#value-number')).toHaveText('25,00 %');
  });

  test('wartości już w procentach nie są mnożone przez 100', async ({ page }) => {
    await loadText(page, 'time,wilgotnosc\n2020-01-01T00:00,40\n2020-01-01T01:00,60\n');
    await expect(page.locator('#value-number')).toHaveText('40,00 %');
    await expect(page.locator('#legend-max')).toHaveText('60,00 %');
  });

  test('wiersze z NaN są pomijane', async ({ page }) => {
    await loadText(page, 'time,soil\n2020-01-01T00:00,NaN\n2020-01-01T01:00,0.2\n2020-01-01T02:00,0.3\n');
    await expect(page.locator('#time-slider')).toHaveAttribute('max', '1');
    await expect(page.locator('#datetime')).toHaveText('01.01.2020, 01:00');
  });

  test('blok metadanych przed nagłówkiem nie przeszkadza', async ({ page }) => {
    await loadText(page, 'latitude,longitude\n53.1,17.7\n\ntime,soil\n2020-01-01T00:00,0.2\n2020-01-01T01:00,0.3\n');
    await expect(page.locator('#time-slider')).toHaveAttribute('max', '1');
  });

  test('jeden pomiar (min = max) nie psuje skali', async ({ page }) => {
    await loadText(page, 'time,soil\n2020-01-01T00:00,0.5\n');
    await expect(page.locator('#value-number')).toHaveText('50,00 %');
    await expect(page.locator('#legend-min')).toHaveText('50,00 %');
    await expect(page.locator('#legend-max')).toHaveText('50,00 %');
  });

  test('plik bez kolumny z datą daje komunikat błędu', async ({ page }) => {
    await loadText(page, 'abc,def\n1,2\n');
    await expect(page.locator('#status')).toHaveClass(/is-error/);
    await expect(page.locator('#status')).toContainText('datą');
  });

  test('plik bez poprawnych wartości daje komunikat błędu', async ({ page }) => {
    await loadText(page, 'time,soil\n2020-01-01T00:00,NaN\n');
    await expect(page.locator('#status')).toHaveClass(/is-error/);
  });
});