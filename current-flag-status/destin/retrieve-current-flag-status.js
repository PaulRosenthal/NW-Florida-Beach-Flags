const { chromium } = require('playwright');
const Tesseract = require('tesseract.js');
const fs = require('fs');
const path = require('path');

const PAGE_URL = 'https://www.facebook.com/destinbeachsafety/';
const MAX_POSTS_TO_CHECK = 5;

const FLAG_KEYWORDS = [
  'flag',
  'closed',
  'surf',
  'yellow',
  'red',
  'green',
  'purple',
  'marine',
  'jellyfish',
];

/**
 * Download an image asset and extract text via Tesseract OCR.
 */
async function extractTextFromImage(imageUrl) {
  try {
    const response = await fetch(imageUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch image asset. Status: ${response.status}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    const {
      data: { text },
    } = await Tesseract.recognize(buffer, 'eng');
    console.log(`[OCR Debug] Raw text extracted: "${text.replace(/\n/g, ' ').trim()}"`);
    return text;
  } catch (error) {
    console.error(`[OCR Error] Failed to process image (${imageUrl}):`, error.message);
    return '';
  }
}

/**
 * Parse raw post/OCR text into the detailed Destin beach flag description.
 */
function getDetailedFlagDescription(flagStatus) {
  const text = flagStatus.toLowerCase();
  let description = 'the current flag status could not be determined from the latest post';

  if (text.includes('double red') || text.includes('water closed') || text.includes('closed')) {
    description = 'double red. The water is closed to the public';
  } else if (/\bred\b/.test(text)) {
    description =
      'red. This color indicates strong surf and/or currents, and you should not enter the water above knee level';
  } else if (text.includes('yellow')) {
    description = 'yellow. This color indicates medium hazard, moderate surf and/or strong currents';
  } else if (text.includes('green')) {
    description = 'green. This color indicates generally low hazard with calm conditions';
  }

  if (text.includes('marine') || text.includes('jellyfish') || text.includes('purple')) {
    description +=
      '. Purple flags are also flying on the beach, indicating dangerous marine life such as jellyfish are present';
  }

  return `The beach safety flags in Destin are ${description}.`;
}

/**
 * Attempt to dismiss Facebook's logged-out login modal overlay.
 */
async function dismissLoginOverlay(page) {
  try {
    const closeSelectors = [
      'div[aria-label="Close"]',
      'div[role="button"][aria-label="Close"]',
      'button[aria-label="Close"]',
    ];

    for (const selector of closeSelectors) {
      const btn = page.locator(selector).first();
      if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) {
        await btn.click();
        await page.waitForTimeout(800);
        return true;
      }
    }

    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
  } catch {
    // Ignore overlay dismissal errors and continue extracting
  }
  return false;
}

/**
 * Scrape recent public posts and candidate photo URLs from Destin Beach Safety's Facebook page.
 */
async function scrapeFacebookPosts() {
  let browser;
  try {
    console.log('Launching Playwright Chromium browser...');
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });

    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 900 },
      locale: 'en-US',
    });

    const page = await context.newPage();

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
    });

    console.log(`Navigating to ${PAGE_URL}...`);
    await page.goto(PAGE_URL, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    await page.waitForTimeout(4000);
    await dismissLoginOverlay(page);

    // Scroll gently to trigger lazy-loaded posts and images
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.scrollBy(0, 900));
      await page.waitForTimeout(1500);
    }

    const posts = await page.evaluate((limit) => {
      const results = [];
      const articles = Array.from(document.querySelectorAll('div[role="article"]'));

      for (const article of articles) {
        const text = (article.innerText || '').trim();
        const images = Array.from(article.querySelectorAll('img'))
          .map((img) => ({
            src: img.getAttribute('src') || '',
            width: img.naturalWidth || img.width || 0,
            height: img.naturalHeight || img.height || 0,
          }))
          .filter(
            (img) =>
              img.src.startsWith('http') &&
              (img.src.includes('scontent') || img.src.includes('fbcdn')) &&
              img.width >= 150 &&
              img.height >= 150
          )
          .map((img) => img.src);

        if (text || images.length > 0) {
          results.push({ text, imageUrl: images[0] || '' });
        }
        if (results.length >= limit) break;
      }

      return results;
    }, MAX_POSTS_TO_CHECK);

    if (posts.length === 0) {
      const bodySnippet = await page.evaluate(() =>
        (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1000)
      );
      console.log('No article blocks found. Page text snippet:', bodySnippet);
      throw new Error(
        'No public posts could be extracted from Facebook. A login wall or anti-bot block may have been served.'
      );
    }

    return posts;
  } finally {
    if (browser) await browser.close();
  }
}

async function getFlagStatus() {
  try {
    const items = await scrapeFacebookPosts();
    console.log(`Extracted ${items.length} post block(s) from Facebook.`);

    let selectedText = '';

    for (const item of items) {
      const postText = item.text || '';
      let ocrText = '';

      if (item.imageUrl) {
        console.log(`Running OCR on post image: ${item.imageUrl}`);
        ocrText = await extractTextFromImage(item.imageUrl);
      } else {
        console.log('No eligible image asset detected on this post.');
      }

      const combinedContent = `${postText}\n${ocrText}`.trim();
      const lowerCombined = combinedContent.toLowerCase();

      if (FLAG_KEYWORDS.some((kw) => lowerCombined.includes(kw))) {
        console.log('Found matching flag update in post block.');
        selectedText = combinedContent;
        break;
      }

      console.log('Post did not contain flag keywords. Checking older post...');
    }

    if (!selectedText) {
      console.log('Warning: No recent posts matched flag keywords. Falling back to newest post.');
      selectedText = items[0].text || '';
    }

    console.log('--- DEBUG: Final Text Selected for Processing ---');
    console.log(selectedText);
    console.log('-------------------------------------------------');

    const result = getDetailedFlagDescription(selectedText);
    const outputFilePath = path.join(__dirname, '..', '..', 'flag-status', 'destin.txt');
    fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });
    fs.writeFileSync(outputFilePath, result);

    console.log('File saved successfully with parsed status:', result);
  } catch (error) {
    console.error('Failed to retrieve Destin flag status:', error.message);
    process.exitCode = 1;
  }
}

getFlagStatus();
