const { ApifyClient } = require('apify-client');
const Tesseract = require('tesseract.js');
const fs = require('fs');
const path = require('path');

const FLAG_STATUS_DIR = path.join(__dirname, '..', '..', 'flag-status');
const DESTIN_STATUS_PATH = path.join(FLAG_STATUS_DIR, 'destin.txt');
const SOUTH_WALTON_STATUS_PATH = path.join(FLAG_STATUS_DIR, 'south-walton.txt');
const UNDETERMINED_MARKER = 'could not be determined from the latest post';

/**
 * Helper function to download an image and extract text via Tesseract OCR
 */
async function extractTextFromImage(imageUrl) {
    try {
        const response = await fetch(imageUrl, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
        });

        if (!response.ok) {
            throw new Error(`Failed to fetch image asset. Status: ${response.status}`);
        }

        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        const { data: { text } } = await Tesseract.recognize(buffer, 'eng');
        console.log(`[OCR Debug] Raw text extracted: "${text.replace(/\n/g, ' ').trim()}"`);
        return text;
    } catch (error) {
        console.error(`[OCR Error] Failed to process image (${imageUrl}):`, error.message);
        return '';
    }
}

/**
 * Parses raw text into { primary, hasPurple }.
 */
function parseFlagColors(rawText) {
    const text = (rawText || '').toLowerCase();
    let primary = null;

    // Check for "double red" first
    if (text.includes('double red') || text.includes('water closed') || text.includes('closed')) {
        primary = 'double red';
    }
    // Use regex \bred\b to match the word "red" exactly, ignoring words like "prepared"
    else if (/\bred\b/.test(text)) {
        primary = 'red';
    }
    else if (text.includes('yellow')) {
        primary = 'yellow';
    }
    else if (text.includes('green')) {
        primary = 'green';
    }

    const hasPurple =
        text.includes('marine') || text.includes('jellyfish') || text.includes('purple');

    return { primary, hasPurple };
}

/**
 * Converts raw extracted text into the standard Destin status message.
 */
async function getDetailedFlagDescription(flag_status) {
    const { primary, hasPurple } = parseFlagColors(flag_status);

    const descriptions = {
        'double red': 'double red. The water is closed to the public',
        red: 'red. This color indicates strong surf and/or currents, and you should not enter the water above knee level',
        yellow: 'yellow. This color indicates medium hazard, moderate surf and/or strong currents',
        green: 'green. This color indicates generally low hazard with calm conditions'
    };

    let description = primary
        ? descriptions[primary]
        : `the ${UNDETERMINED_MARKER}`;

    if (hasPurple) {
        description += '. Purple flags are also flying on the beach, indicating dangerous marine life such as jellyfish are present';
    }

    return `The beach safety flags in Destin are ${description}.`;
}

/**
 * Builds a fallback Destin status message from flag-status/south-walton.txt.
 * Format:
 *   Based on conditions nearby, beach safety flags in Destin are expected to be [COLOR(s)]. [DESCRIPTION OF COLOR(s).]
 */
function getSouthWaltonFallback() {
    if (!fs.existsSync(SOUTH_WALTON_STATUS_PATH)) {
        console.warn(`Fallback file not found: ${SOUTH_WALTON_STATUS_PATH}`);
        return null;
    }

    const southWaltonText = fs.readFileSync(SOUTH_WALTON_STATUS_PATH, 'utf8').trim();
    console.log(`[Fallback] Read South Walton status: "${southWaltonText}"`);

    const { primary, hasPurple } = parseFlagColors(southWaltonText);
    if (!primary && !hasPurple) {
        console.warn('[Fallback] Could not determine flag colors from South Walton status.');
        return null;
    }

    const singleDescriptions = {
        'double red': 'The water is closed to the public.',
        red: 'This color indicates strong surf and/or currents, and you should not enter the water above knee level.',
        yellow: 'This color indicates medium hazard, moderate surf and/or strong currents.',
        green: 'This color indicates generally low hazard with calm conditions.'
    };

    const dualDescriptions = {
        'double red': 'Double red means the water is closed to the public.',
        red: 'Red indicates strong surf and/or currents, and you should not enter the water above knee level.',
        yellow: 'Yellow indicates medium hazard, moderate surf and/or strong currents.',
        green: 'Green indicates generally low hazard with calm conditions.'
    };

    const purpleDescription =
        'Purple indicates dangerous marine life such as jellyfish are present.';

    if (primary && hasPurple) {
        return `Based on conditions nearby, beach safety flags in Destin are expected to be ${primary} and purple. ${dualDescriptions[primary]} ${purpleDescription}`;
    }

    if (primary) {
        return `Based on conditions nearby, beach safety flags in Destin are expected to be ${primary}. ${singleDescriptions[primary]}`;
    }

    return `Based on conditions nearby, beach safety flags in Destin are expected to be purple. ${purpleDescription}`;
}

function saveDestinStatus(message) {
    if (!fs.existsSync(FLAG_STATUS_DIR)) {
        fs.mkdirSync(FLAG_STATUS_DIR, { recursive: true });
    }
    fs.writeFileSync(DESTIN_STATUS_PATH, `${message}\n`, 'utf8');
    console.log('File saved successfully with status:', message);
}

async function getFlagStatus() {
    const API_TOKEN = process.env.APIFY_TOKEN;

    try {
        if (!API_TOKEN) {
            throw new Error('APIFY_TOKEN environment variable is missing.');
        }

        const client = new ApifyClient({ token: API_TOKEN });
        console.log('Triggering Apify Facebook Scraper...');

        const input = {
            startUrls: [{ url: 'https://www.facebook.com/destinbeachsafety/' }],
            resultsLimit: 3
        };

        const run = await client.actor('apify/facebook-posts-scraper').call(input);
        console.log('Apify run finished. Fetching results...');

        const { items } = await client.dataset(run.defaultDatasetId).listItems();

        if (!items || items.length === 0) {
            throw new Error('Apify returned no posts.');
        }

        let selectedText = '';

        for (const item of items) {
            const postText = item.text || item.message || '';
            let ocrText = '';

            const imageUrl =
                item.media?.[0]?.photo_image?.uri ||
                item.mediaUrl ||
                (item.images && item.images[0]) ||
                (item.attachments && item.attachments[0]?.media?.image?.src);

            if (imageUrl) {
                console.log(`Running OCR on post image: ${imageUrl}`);
                ocrText = await extractTextFromImage(imageUrl);
            } else {
                console.log('No image asset detected on this specific post object.');
            }

            const combinedContent = `${postText}\n${ocrText}`.trim();
            const lowerCombined = combinedContent.toLowerCase();

            if (
                lowerCombined.includes('flag') ||
                lowerCombined.includes('closed') ||
                lowerCombined.includes('surf') ||
                lowerCombined.includes('yellow') ||
                lowerCombined.includes('red') ||
                lowerCombined.includes('green') ||
                lowerCombined.includes('purple')
            ) {
                console.log('Found matching flag updates in this post block.');
                selectedText = combinedContent;
                break;
            }

            console.log('Post did not contain flag updates. Checking older post...');
        }

        if (!selectedText) {
            console.log('Warning: No recent posts matched flag keywords. Falling back to newest post text.');
            selectedText = items[0].text || items[0].message || '';
        }

        console.log('--- DEBUG: Final Text Selected for Processing ---');
        console.log(selectedText);
        console.log('-------------------------------------------------');

        let result = await getDetailedFlagDescription(selectedText);

        if (result.toLowerCase().includes(UNDETERMINED_MARKER)) {
            console.log('[Fallback] Destin status could not be determined. Checking South Walton status...');
            const fallback = getSouthWaltonFallback();
            if (fallback) {
                result = fallback;
            }
        }

        saveDestinStatus(result);
    } catch (error) {
        console.error('Failed to retrieve Destin flag status:', error.message);
        console.log('[Fallback] Attempting South Walton fallback due to error...');

        const fallback = getSouthWaltonFallback();
        if (fallback) {
            saveDestinStatus(fallback);
            return;
        }

        process.exit(1);
    }
}

getFlagStatus();
