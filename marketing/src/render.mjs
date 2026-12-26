// Run node marketing/src/render.mjs after editing the source fragments.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

import { practiceAssets } from './practice.mjs';
import { replayMarkup } from './replay.mjs';
import { addressMarkup } from './addresses.mjs';
import { scenarioMarkup, scenarioOptions } from './handover.mjs';

const source = (name) => readFileSync(new URL('./pages/' + name + '.html', import.meta.url), 'utf8').trim();
const labels = {
  ui_confirmation: 'Keyboard path and confirmation',
  receipt_alone: 'Receipt count alone',
  axe_alone: 'No axe violations',
  score_drop: 'No markup score drop',
  fixed_ui_axe_receipt: 'Fixed browser, axe and receipt checklist',
  journey: 'Lazynext release check',
};
const comparisonData = JSON.parse(readFileSync(new URL('../public/benchmark.json', import.meta.url), 'utf8'));
const counts = comparisonData.counts_per_run;
function comparisonValue(_match, key) {
  const cases = comparisonData.one_run;
  const values = {
    cases: cases.length,
    working: cases.filter(r => r.truth === 'good').length,
    broken: cases.filter(r => r.truth === 'broken').length,
    unresolved: cases.filter(r => r.truth === 'unresolved').length,
    excluded: cases.filter(r => r.truth === 'out_of_scope').length,
    unsupported: cases.filter(r => ['unresolved','out_of_scope'].includes(r.truth)).length,
    confirmationMisses: counts.ui_confirmation.false_approval[0],
    attempts: comparisonData.timing.attempts,
  };
  if (!Object.hasOwn(values, key) || !Number.isSafeInteger(values[key]) || values[key] < 0)
    throw new Error('Invalid benchmark figure');
  return String(values[key]);
}
function comparison() {
  return Object.entries(labels).map(([key, label]) => {
    const cells = ['false_approval','false_alarm','unknown_all','unjustified_pass'].map(metric => {
      const count = counts[key][metric][0];
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid published count');
      return '<td>' + count + '</td>';
    });
    return '<tr><th scope="row">' + label + '</th>' + cells.join('') + '</tr>';
  }).join('\n');
}

// Build only a catalogue of code paths. Never query live credentials, hosts,
// operator snapshots, customer data or the private readiness table.
export function connectorCatalogue() {
  const source = readFileSync(new URL('../../worker/src/services.ts', import.meta.url),'utf8');
  const list = source.match(/export const CONNECTOR_IDS\s*=\s*(\[[^\]]+\])/);
  if (!list) throw new Error('Could not identify the connector catalogue');
  const names = JSON.parse(list[1].replace(/,\s*\]$/,']'));
  if (!names.length || new Set(names).size !== names.length || names.some(n => !/^[a-z][a-z0-9_-]*$/.test(n))) {
    throw new Error('Unexpected connector identifier');
  }
  const methods = {
    x: 'Account identity via OAuth 1 or OAuth 2',
    linkedin: 'Member identity with OpenID Connect',
    meta: 'Ad account identifier',
    facebook: 'Page identifier',
    instagram: 'Business profile identifier',
    threads: 'Profile identifier',
    bluesky: 'Public profile only',
    mastodon: 'Account identity on supported instances',
    pinterest: 'Board identifier',
    vk: 'Account identity',
    youtube: 'Channel with read permission',
    tiktok: 'User identity with basic permission',
    gmb: 'Direct location identifier',
    snapchat: 'Public Profile with approved access',
    discord: 'Webhook identifier',
    slack: 'Bot identity',
    telegram: 'Bot identity',
    matrix: 'Account identity on Matrix.org',
    mattermost: 'Service availability only',
    zulip: 'Bot identity',
    viber: 'Bot account information',
    line: 'Bot identity',
    devto: 'Account profile',
    hashnode: 'Developer API account',
    wordpress: 'Current author on the company installation',
    github: 'Account profile',
    gitlab: 'Account profile',
    tumblr: 'Account and blog membership',
    ghost: 'Integration access to post metadata',
    beehiiv: 'Publication identifier',
    lemmy: 'Public profile only',
    listmonk: 'Configured mailing list',
    ayrshare: 'Linked accounts',
    postiz: 'Configured integrations',
    buffer: 'Organization access',
    letmepost: 'Configured accounts',
    twilio: 'Active account',
    whatsapp: 'Phone number identifier',
    brevo: 'Account details',
    signwell: 'Account identity',
  };
  return {
    scope:'Company OS source catalogue. No installation settings or live results.',
    purpose:'A read check cannot establish permission to write or prove an action was delivered.',
    connectors:names.sort().map(id=>({
      id, read_check: Object.hasOwn(methods,id) ? methods[id] : null,
      installation: 'unknown', delivery: 'unverified', included_in_pilot: false,
    })),
  };
}

function connectorRows() {
  const {connectors}=connectorCatalogue();
  const read=connectors.filter(c=>c.read_check);
  const other=connectors.filter(c=>!c.read_check);
  return `<p>The company software lists ${connectors.length} connectors. The pilot uses a separate test inbox. Connections to these services fall outside the pilot.</p>
    <details><summary>Read checks implemented for ${read.length} connectors</summary>
    <ul>${read.map(c=>`<li><code>${c.id}</code> · ${c.read_check}.</li>`).join('')}</ul>
    <p>What you can read depends on the account, host, keys and access rights. The owner dashboard shows when a service accepts your key. A public profile or a page that loads tells you less. No read check proves where a message, purchase or record went.</p></details>
    <details><summary>${other.length} connectors without a read check here</summary>
    <p>${other.map(c=>'<code>'+c.id+'</code>').join(' · ')}</p>
    <p>This list gives no proof of account access, consent or delivery.</p></details>`;
}

const pages = {
  practice: ["Practice a complete handover", "Describe a problem, review several invented checks together and save a practice handover. No account, messages or payments."],
  outcomes: ["Review a business result", "Compare a plan with separate test records in twelve invented examples. Check a repair or see how a later reading can reopen a decision."],
  retry: ['Find a signup error that a final count misses', 'Try a failed retry, replay the repair and save the shortest test order on your device. Choose up to three invented forms.'],
  handover: ['Can you trust six signup records?', 'Compare the address entered with the one saved. Spot a mix-up and try seven handover decisions with invented signups.'],
  replay: ['Try a signup repair', 'See how two test signups can produce an unsafe handover. Compare eight invented outcomes, from a missing record to a late duplicate. No account needed.'],
  index: ['Form release checks for web agencies', 'See how a repaired form can save the wrong address in the right test list. Try an invented review. Customer access is closed.'],
  sample: ['A newsletter release report', 'Compare a missing test receipt with a verified retest at two widths. Both show a confirmation. Synthetic demonstration.'],
  pilot: ['Plan a signup review', 'Check whether a private signup review fits your agency. Save a preparation checklist on your device. Customer access is closed.'],
  pricing: ['Pilot scope and pricing', 'Review the proposed one-time pilot fee, support boundaries and free tools. No recurring charges or paid self-service plans.'],
  docs: ['How the checks work', 'Run a local example, understand the evidence rules, explore the workspace and find the separate checker APIs.'],
  benchmark: ['What the fixtures show', 'Compare six decision rules on published synthetic examples. See the misses, unknowns and limits of the comparison.'],
  legal: ['Terms and privacy', 'How the preview, checkers and company tools handle information and how to request deletion.'],
  terms: ['Terms of service', 'Scope and terms of use for Lazynext.'],
  privacy: ['Privacy policy', 'Information handled by Lazynext and how to request deletion.'],
};
function link(href, text, current) {
  return `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${text}</a>`;
}
function pageAssets(name) {
  if (name === 'practice') return practiceAssets();
  return `<link rel="stylesheet" href="/site.css">${name === 'outcomes' ? '\n<link rel="stylesheet" href="/outcomes.css">\n<script type="module" src="/outcomes.js"></script>' : ''}
${name === 'retry' ? '<link rel="stylesheet" href="/retry.css">\n<script type="module" src="/retry.js"></script>\n' : ''}${name === 'handover' ? '<link rel="stylesheet" href="/handover.css">\n<script type="module" src="/handover.js"></script>' : ''}
<script defer src="/site.js"></script>${name === 'replay' ? '\n<script type="module" src="/replay.js"></script>' : ''}${name === 'pilot' ? '\n<script type="module" src="/planner.js"></script>' : ''}`;
}

export function render(name) {
  const [subject, description] = pages[name];
  const canonical = ['terms','privacy'].includes(name) ? 'legal' : name;
  const path = canonical === 'index' ? '/' : '/' + canonical;
  const url = 'https://lazynext.com' + path;
  const title = subject + ' | Lazynext';
  // A new URL keeps the signup sample separate from historical campaign artwork.
  const preview = canonical !== 'legal';
  const image = 'https://lazynext.com/' + (preview ? 'signup-review.png' : 'favicon.png');
  const alt = preview
    ? 'Sample signup report. The first check found no test records. After repair, both arrived and the result is ready for review.'
    : 'Lazynext';
  const body = source(canonical).replace('{{shop}}', () => source('shop')).replaceAll('{{report}}', source('report')).replaceAll('{{legal-title}}', subject)
    .replace('{{addresses}}', addressMarkup)
    .replace('{{scenarios}}', scenarioMarkup).replace('{{scenarioOptions}}', scenarioOptions)
    .replace('{{replay}}', replayMarkup).replace('{{comparison}}', comparison).replace('{{connectors}}', connectorRows)
    .replace('{{engineVersion}}', comparisonData.chromium)
    .replace('{{axeVersion}}', comparisonData.one_run[0].axe['390'].version)
    .replace('{{checkerRevision}}', comparisonData.checker_revision.slice(0,7))
    .replace(/\{\{count-([A-Za-z]+)\}\}/g, comparisonValue);
  const logo = '<a class="wordmark" href="/" aria-label="Lazynext home"><img src="/favicon.svg" alt="" width="34" height="34">Lazynext</a>';
  return `<!doctype html>
<!-- Generated by marketing/src/render.mjs. Edit the source fragments in marketing/src/pages. -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="apple-touch-icon" href="/favicon.png">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${preview ? 1200 : 128}">
<meta property="og:image:height" content="${preview ? 630 : 128}">
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="${preview ? 'summary_large_image' : 'summary'}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${alt}">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
${pageAssets(name)}
${name === 'index' ? '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","name":"Lazynext","url":"https://lazynext.com/","logo":"https://lazynext.com/favicon.png"},{"@type":"WebSite","name":"Lazynext","url":"https://lazynext.com/","publisher":{"@type":"Organization","name":"Lazynext"}}]}</script>' : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="wrap top">${logo}
  <nav aria-label="Main">
    ${link('/sample','Sample report',path)}
    ${link('/pricing','Pricing',path)}
    ${link('/docs','How it works',path)}
    ${link('/pilot','Check pilot fit',path)}
    <a href="https://dashboard.lazynext.com/workspace">Owner sign-in</a>
  </nav>
</header>
<main class="wrap" id="main" tabindex="-1">
${body}
</main>
<footer>
<div class="wrap foot">
  <div>${logo}<p>Release checks for web agencies.</p><a href="mailto:support@lazynext.com">support@lazynext.com</a></div>
  <nav aria-label="Checks"><strong>Checks</strong>
    <a href="/sample">Sample report</a><a href="/replay">Try a repair</a><a href="/handover">Handover exercise</a><a href="/benchmark">Test results</a><a href="/pricing">Pricing</a><a href="/pilot">Supervised pilot</a>
  </nav>
  <nav aria-label="Tools"><strong>Tools</strong>
    <a href="https://checker.lazynext.com/">Accessibility Checker</a><a href="https://slop.lazynext.com/">AI Slop Checker</a>
    <a href="/docs">Company OS and APIs</a><a href="https://dashboard.lazynext.com/workspace">Owner dashboard</a>
  </nav>
  <nav aria-label="Company"><strong>Company</strong>
    <a href="/blog/three-times-our-own-metrics-lied-to-us/">Field notes</a><a href="/changelog">Changelog</a>
    <a href="/status">Service status</a><a href="/accessibility">Accessibility</a>
  </nav>
</div>
<div class="wrap bottom"><span>Lazynext</span><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/legal#deletion">Data deletion</a><a href="/sitemap.xml">Sitemap</a></div>
</footer>
</body>
</html>
`;
}
export const pageNames = Object.keys(pages);
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [src, dest] of [['check','engine'], ['examples','examples'], ['input','input']]) {
    const code = readFileSync(new URL('../../verification/outcomes/' + src + '.mjs', import.meta.url),'utf8');
    writeFileSync(new URL('../public/outcome-' + dest + '.js', import.meta.url),code.replace('./check.mjs','./outcome-engine.js'));
  }
  writeFileSync(new URL('../public/goals.js',import.meta.url), readFileSync(new URL('../../workspace/public/goals.js',import.meta.url)));
  writeFileSync(new URL('../public/brief.js',import.meta.url), readFileSync(new URL('../../workspace/public/brief.js',import.meta.url)));
  writeFileSync(new URL('../public/connectors.json', import.meta.url), JSON.stringify(connectorCatalogue(),null,2)+'\n');
  for (const page of pageNames) writeFileSync(new URL('../public/' + page + '.html', import.meta.url), render(page));
}
