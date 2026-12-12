// Синхронізація Flora24 → CRM у хмарі GitHub, без комп'ютера.
// Відкриває my.flora24.online у браузері без вікна, входить логіном і паролем із секретів GitHub,
// запускає той самий flora-sync.js, що й раніше на комп'ютері, і чекає на результат.
// Flora24 лише читається. Репозиторій публічний, тому в журнал пишемо тільки стан і лічильники, без даних клієнтів.
// Секрети (Settings → Secrets and variables → Actions): FLORA_LOGIN, FLORA_PASSWORD, FLORA_SYNC_KEY.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const { FLORA_LOGIN, FLORA_PASSWORD, FLORA_SYNC_KEY } = process.env;
const BASE = 'https://my.flora24.online';
if (!FLORA_LOGIN || !FLORA_PASSWORD || !FLORA_SYNC_KEY) { console.log('Немає секретів FLORA_LOGIN, FLORA_PASSWORD або FLORA_SYNC_KEY: синхронізацію пропущено'); process.exit(0); }

// Стан браузера (вхід і пристрій) між запусками: шифруємо AES-256-GCM ключем із FLORA_SYNC_KEY,
// бо кеш публічного репозиторію не має бути читабельним без секретів.
const STATE = '.flora-state.enc', AES = createHash('sha256').update('flora-state:' + FLORA_SYNC_KEY).digest();
const loadState = () => {
  if (!existsSync(STATE)) return undefined;
  try {
    const b = readFileSync(STATE), d = createDecipheriv('aes-256-gcm', AES, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { console.log('Збережений стан не прочитався, починаємо з нуля'); return undefined; }
};
const saveState = async () => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', AES, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(await ctx.storageState()), 'utf8'), c.final()]);
  writeFileSync(STATE, Buffer.concat([iv, c.getAuthTag(), enc]));
};
const saved = loadState();
console.log(saved ? 'Є збережений вхід' : 'Збереженого входу немає');

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'en-US', timezoneId: 'Europe/Kyiv', viewport: { width: 1440, height: 900 }, storageState: saved });
const page = await ctx.newPage();
const diag = async label => { // лише службові ознаки сторінки, без даних клієнтів
  try {
    const d = await page.evaluate(() => {
      const t = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/\d{3,}/g, '…').slice(0, 50);
      const main = document.body.innerText || '';
      return {
        path: location.pathname,
        h: [...document.querySelectorAll('h1,h2,h3,[role=heading]')].slice(0, 5).map(e => t(e.innerText)),
        inputs: [...document.querySelectorAll('input')].slice(0, 6).map(i => (i.type || '') + ':' + t(i.name || i.placeholder || i.getAttribute('aria-label'))),
        table: !!document.querySelector('table'),
        showing: /Showing:/.test(main),
        code: /verification|code|код|OTP/i.test(main),
        lang: document.documentElement.lang,
        buttons: [...document.querySelectorAll('button')].slice(0, 8).map(b => t(b.innerText)),
      };
    });
    console.log('[' + label + ']', JSON.stringify(d));
  } catch (e) { console.log('[' + label + '] не вдалося прочитати сторінку'); }
};
const done = async code => { await browser.close(); process.exit(code); };

try {
  await page.goto(BASE + '/orders', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  await diag('старт');
  const pass = page.locator('input[type=password]');
  if (await pass.count()) {
    console.log('Вхід у Flora24');
    const login = page.locator('input[type=email], input[type=tel], input[name*=mail i], input[name*=login i], input[name*=phone i], input[type=text]').first();
    await login.fill(FLORA_LOGIN);
    await pass.first().fill(FLORA_PASSWORD);
    await pass.first().press('Enter');
    await page.waitForTimeout(8000);
    await diag('після входу');
    if (await page.locator('input[type=password]').count()) {
      console.log('Flora24 не прийняла вхід (неправильний логін чи пароль, або просить код підтвердження)');
      await done(2);
    }
    if (!/\/orders/.test(new URL(page.url()).pathname)) await page.goto(BASE + '/orders', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
  }
  // Флора пускає лише зареєстровані пристрої. Власник дозволив один пристрій «CRM облако» з доступом до White Flo (12.12.2026).
  if (await page.getByText('This device needs to be registered').count()) {
    const boxes = page.locator('input[type=checkbox]');
    const labels = await page.evaluate(() => [...document.querySelectorAll('input[type=checkbox]')].map(i => ((i.closest('label') || i.parentElement || {}).innerText || '').trim()));
    console.log('Реєстрація пристрою «CRM облако», місця:', JSON.stringify(labels));
    if (await boxes.count() !== 1 || !/White Flo/i.test(labels[0] || '')) { console.log('Місця не такі, як очікувалось: пристрій не реєструю'); await done(5); }
    await page.locator('input[type=text]').first().fill('CRM облако');
    if (!(await boxes.first().isChecked())) await boxes.first().check({ force: true });
    await page.getByRole('button', { name: 'Register Device' }).click();
    await page.waitForTimeout(8000);
    await diag('після реєстрації');
    if (await page.getByText('This device needs to be registered').count()) { console.log('Флора не прийняла реєстрацію пристрою'); await done(5); }
    await saveState();
    if (!/\/orders/.test(new URL(page.url()).pathname)) await page.goto(BASE + '/orders', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
  }
  await diag('перед синхронізацією');
  console.log('Ключі сховища сторінки:', JSON.stringify(await page.evaluate(() => Object.keys(localStorage))));
  const code = readFileSync(new URL('../flora-sync.js', import.meta.url), 'utf8');
  console.log(await page.evaluate(code));
  console.log(await page.evaluate(k => window.__floraSyncStart(k), FLORA_SYNC_KEY));
  const t0 = Date.now(); let b = null, lastStep = '';
  while (Date.now() - t0 < 25 * 60000) {
    await page.waitForTimeout(10000);
    b = await page.evaluate(() => window.__floraSyncBrief());
    if (b.step !== lastStep) { lastStep = b.step; console.log(Math.round((Date.now() - t0) / 1000) + 's · ' + String(b.step).replace(/\d{5,}/g, '…').slice(0, 60)); }
    if (b.status !== 'running') break;
  }
  if (b && b.status !== 'done') await diag('після помилки');
  const r = b && b.result || {};
  const counts = Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean'));
  console.log('Стан:', b && b.status, '· тривалість, с:', b && b.took, '· помилок у розділах:', (b && b.errors || []).length, '· результат:', JSON.stringify(counts));
  await saveState();
  await done(b && b.status === 'done' ? 0 : 3);
} catch (e) {
  console.log('Помилка запуску:', String(e && e.message || e).split('\n')[0].slice(0, 200));
  await done(4);
}
