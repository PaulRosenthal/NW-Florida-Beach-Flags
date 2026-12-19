const axios = require('axios');
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const URL_TO_FETCH = 'https://southwaltonfire.gov/';

async function getFlagDescription(url) {
  const response = await axios.get(url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    },
    timeout: 20000,
  });

  const dom = new JSDOM(response.data);
  const document = dom.window.document;

  const alertElement =
    document.querySelector('.alertContainer a.alert') ||
    document.querySelector('.alertToolbar a[href*="Flag-Status"]') ||
    document.querySelector('#1_spnAlertContainer');

  if (!alertElement) {
    throw new Error('No flag description found in the flag status text that was retrieved.');
  }

  const rawStatus = alertElement.textContent.replace(/Read On\.*/i, '').replace(/\s+/g, ' ').trim();
  console.log(`Detected raw status: "${rawStatus}"`);

  const statusText = rawStatus.toLowerCase();
  let flagStatusDescription = '';

  if (statusText.includes('closed') || statusText.includes('double red')) {
    flagStatusDescription = 'double red. The water is closed to the public.';
  } else if (statusText.includes('strong') || /\bred\b/.test(statusText) || statusText.includes('high')) {
    flagStatusDescription =
      'red. This color indicates strong surf and/or currents, and you should not enter the water above knee level.';
  } else if (statusText.includes('medium') || statusText.includes('yellow')) {
    flagStatusDescription = 'yellow. This color indicates medium hazard, moderate surf and/or strong currents.';
  } else if (statusText.includes('low') || statusText.includes('green')) {
    flagStatusDescription = 'green. This color indicates generally low hazard with calm conditions.';
  }

  if (statusText.includes('marine') || statusText.includes('purple') || statusText.includes('jellyfish')) {
    flagStatusDescription +=
      (flagStatusDescription ? ' ' : '') +
      'Purple flags are also flying on the beach, indicating dangerous marine life such as jellyfish are present.';
  }

  if (!flagStatusDescription) {
    throw new Error(`The script could not determine the current flag color from: "${rawStatus}"`);
  }

  return `The beach safety flags in Walton County are ${flagStatusDescription}`;
}

async function main() {
  const result = await getFlagDescription(URL_TO_FETCH);
  console.log(result);

  const outputFilePath = path.join(__dirname, '..', '..', 'flag-status', 'south-walton.txt');
  fs.mkdirSync(path.dirname(outputFilePath), { recursive: true });
  fs.writeFileSync(outputFilePath, result);
  console.log('The flag status has been saved to the file:', outputFilePath);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
