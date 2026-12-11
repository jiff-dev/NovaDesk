// Posts a new release to the NovaDesk Discord channel (webhook URL in the DISCORD_WEBHOOK secret).
// Uses the matching changelog entry when there is one, otherwise the commit message.
const url = process.env.DISCORD_WEBHOOK;
const version = process.env.VERSION;
if (!url) { console.log('No DISCORD_WEBHOOK secret, skipping'); process.exit(0); }

const changelog = require('../../app/src/renderer/changelog.js');
const entry = changelog.find((e) => e.version === version);
const commit = (process.env.COMMIT_MSG || '').split('\n')[0].replace(/\s*\[skip ci\]/i, '').trim();

const fields = entry
  ? entry.items.slice(0, 10).map((i) => ({ name: i.title, value: i.text.slice(0, 1024) }))
  : [];
const embed = {
  title: `NovaDesk ${version}: ${entry ? entry.title : commit || 'new update'}`,
  url: 'https://novadesk.download/changelog',
  color: 0x6a4dff,
  description: 'Installed apps update by themselves. New here? Download it at https://novadesk.download',
  fields,
  footer: { text: 'NovaDesk Updates' },
  timestamp: new Date().toISOString(),
};

(async () => {
  const res = await fetch(url + (url.includes('?') ? '&' : '?') + 'wait=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'NovaDesk Updates', embeds: [embed], allowed_mentions: { parse: [] } }),
  });
  if (!res.ok) { console.log('Discord said', res.status, await res.text()); process.exit(0); }
  console.log('Posted to Discord');
})().catch((e) => { console.log('Discord post failed:', e.message); });
