const fs = require('fs');
const path = require('path');

const URL_TO_FETCH = 'https://www.destinfire.gov/today-s-warning-condition-beach-flags';
const MAX_RETRIES = 3;
const TIMEOUT_MS = 20000;

function stripTags(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function getDetailedFlagDescription(rawStatus) {
  const text = rawStatus.toLowerCase();
  let description = '';

  if (text.includes('double red') || text.includes('water closed') || text.includes('closed')) {
    description = 'double red. The water is closed to the public.';
  } else if (text.includes('high hazard') || /\bred\b/.test(text)) {
    description = 'red. This color indicates strong surf and/or currents, and you should not enter the water above knee level.';
  } else if (text.includes('medium hazard') || text.includes('yellow')) {
    description = 'yellow. This color indicates medium hazard, moderate surf and/or strong currents.';
  } else if (text.includes('low hazard') || text.includes('green')) {
    description = 'green. This color indicates generally low hazard with calm conditions.';
  }

  if (text.includes('dangerous marine life') || text.includes('marine') || text.includes('jellyfish') || text.includes('purple')) {
    description += (description ? ' ' : '') + 'Purple flags are also flying on the beach, indicating dangerous marine life such as jellyfish are present.';
  }

  if (!description) {
    throw new Error(`Could not map Destin status "${rawStatus}" to a known flag color.`);
  }

  return `The beach safety flags in Destin are ${description}`;
}

function extractCurrentStatus(html) {
  // Primary: <h3>Current Status: ...</h3> on Destin Fire Control District page
  const headingMatch = html.match(/<h[1-6][^>]*>\s*Current Status:\s*([\s\S]*?)<\/h[1-6]>/i);
  if (headingMatch) {
    return stripTags(headingMatch[1]);
  }

  // Fallback: plain-text "Current Status: ..."
  const textMatch = html.match(/Current Status:\s*([^<\r\n]+)/i);
  if (textMatch) {
    return stripTags(textMatch[1]);
  }

  return '';
}

async function fetchHtmlWithRetry(url) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      console.log(`Fetching ${url} (attempt ${attempt}/${MAX_RETRIES})...`);
      const response = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }

      return await response.text();
    } catch (err) {
      lastError = err;
      console.warn(`Attempt ${attempt} failed: ${err.message}`);
      if (attempt < MAX_RETRIES) {
        const delayMs = attempt * 2000;
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
  throw lastError;
}

async function getFlagStatus() {
  try {
    const html = await fetchHtmlWithRetry(URL_TO_FETCH);
    const rawStatus = extractCurrentStatus(html);

    if (!rawStatus) {
      throw new Error('Could not find "Current Status:" on the Destin Fire Control District page.');
    }

    console.log(`Detected Destin status: "${rawStatus}"`);

    const result = getDetailedFlagDescription(rawStatus);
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
