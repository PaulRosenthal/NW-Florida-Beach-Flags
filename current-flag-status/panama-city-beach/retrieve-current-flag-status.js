const fs = require('fs');
const path = require('path');

const URL_TO_FETCH = 'https://www.visitpanamacitybeach.com/stay-pcb-current/';
const MAX_RETRIES = 3;
const TIMEOUT_MS = 20000;

function stripTags(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function describeFlagColor(rawLabel) {
  const text = rawLabel.toLowerCase();
  let description = '';

  if (text.includes('double red')) {
    description = 'double red. The water is closed to the public.';
  } else if (/\bred\b/.test(text)) {
    description = 'red. This color indicates strong surf and/or currents, and you should not enter the water above knee level.';
  } else if (text.includes('yellow')) {
    description = 'yellow. This color indicates medium hazard, moderate surf and/or strong currents.';
  } else if (text.includes('green')) {
    description = 'green. This color indicates generally low hazard with calm conditions.';
  }

  if (text.includes('purple') || text.includes('marine')) {
    description += (description ? ' ' : '') + 'Purple flags are also flying on the beach, indicating dangerous marine life such as jellyfish are present.';
  }

  return description;
}

function extractRawLabel(html) {
  // Primary: server-rendered <div class="beach-condition flag-description">...</div>
  const conditionMatch = html.match(/<div[^>]*class=["'][^"']*\bbeach-condition\b[^"']*\bflag-description\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
  if (conditionMatch) {
    const label = stripTags(conditionMatch[1]);
    if (label) {
      return { rawLabel: label, source: '.beach-condition.flag-description' };
    }
  }

  // Secondary: element immediately after "Current Beach Conditions:" heading
  const headingMatch = html.match(/Current Beach Conditions:?<\/[^>]+>\s*<[^>]+>([\s\S]*?)<\/[^>]+>/i);
  if (headingMatch) {
    const label = stripTags(headingMatch[1]);
    if (label) {
      return { rawLabel: label, source: 'Current Beach Conditions heading sibling' };
    }
  }

  // Fallback: weather flag image filename (e.g., yellow_weather_flag_2x_...)
  const imageMatch = html.match(/\/([a-z_]+?)_weather_flag_/i);
  if (imageMatch) {
    const label = imageMatch[1].replace(/_/g, ' ').trim();
    if (label) {
      return { rawLabel: label, source: '_weather_flag_ image src' };
    }
  }

  return { rawLabel: '', source: 'none' };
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

async function getFlagDescription() {
  const html = await fetchHtmlWithRetry(URL_TO_FETCH);
  const { rawLabel, source } = extractRawLabel(html);

  if (!rawLabel) {
    throw new Error('Could not find current flag condition on the page.');
  }

  console.log(`Detected raw label "${rawLabel}" (via ${source})`);

  const flagStatusDescription = describeFlagColor(rawLabel);
  if (!flagStatusDescription) {
    throw new Error(`Could not map label "${rawLabel}" to a known flag color.`);
  }

  return `The beach safety flags in Panama City Beach are ${flagStatusDescription}`;
}

async function main() {
  try {
    const result = await getFlagDescription();
    console.log(result);

    const outputFilePath = path.join(__dirname, '..', '..', 'flag-status', 'panama-city-beach.txt');
    fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });
    fs.writeFileSync(outputFilePath, result);
    console.log('Flag status saved successfully to:', outputFilePath);
  } catch (err) {
    console.error('Failed to retrieve Panama City Beach flag status:', err.message);
    process.exitCode = 1;
  }
}

main();
