const fs = require('fs');
const path = require('path');
const { AttachmentBuilder } = require('discord.js');
const { ROOT_DIR, config, formatTicketNumber } = require('./config');

function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimestamp(date) {
  return new Date(date).toLocaleString('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: config.Timezone || 'UTC',
  });
}

/**
 * Fetches up to `maxMessages` messages in a ticket channel in chronological order.
 */
async function fetchChannelMessages(channel, maxMessages = 1000) {
  const collected = [];
  let beforeId;

  while (collected.length < maxMessages) {
    const batch = await channel.messages.fetch({
      limit: Math.min(100, maxMessages - collected.length),
      ...(beforeId ? { before: beforeId } : {}),
    });
    if (batch.size === 0) break;
    collected.push(...batch.values());
    beforeId = batch.last().id;
    if (batch.size < 100) break;
  }

  return collected.reverse();
}

function renderEmbedHtml(embed) {
  const color = embed.hexColor || '#5865F2';
  const title = embed.title ? `<div class="embed-title">${escapeHtml(embed.title)}</div>` : '';
  const desc = embed.description ? `<div class="embed-desc">${escapeHtml(embed.description).replace(/\n/g, '<br>')}</div>` : '';
  const fields = (embed.fields || [])
    .map(
      (f) => `<div class="embed-field">
        <div class="embed-field-name">${escapeHtml(f.name)}</div>
        <div class="embed-field-val">${escapeHtml(f.value).replace(/\n/g, '<br>')}</div>
      </div>`
    )
    .join('');

  return `<div class="embed" style="border-left-color: ${escapeHtml(color)}">${title}${desc}${fields}</div>`;
}

function renderMessageHtml(msg) {
  const avatar = msg.author?.displayAvatarURL({ extension: 'png', size: 64 }) || '';
  const username = msg.member?.displayName || msg.author?.username || 'Unknown User';
  const botBadge = msg.author?.bot ? '<span class="badge">BOT</span>' : '';
  const content = msg.content ? `<div class="msg-text">${escapeHtml(msg.content).replace(/\n/g, '<br>')}</div>` : '';

  const attachments = [...msg.attachments.values()]
    .map((att) => {
      if (att.contentType?.startsWith('image/')) {
        return `<div class="attachment"><a href="${escapeHtml(att.url)}" target="_blank" rel="noopener"><img src="${escapeHtml(att.url)}" alt="${escapeHtml(att.name)}"></a></div>`;
      }
      return `<div class="attachment"><a href="${escapeHtml(att.url)}" target="_blank" rel="noopener">📎 ${escapeHtml(att.name)}</a></div>`;
    })
    .join('');

  const embeds = (msg.embeds || []).map(renderEmbedHtml).join('');

  return `<div class="msg">
    <img class="avatar" src="${escapeHtml(avatar)}" alt="">
    <div class="msg-body">
      <div class="msg-header">
        <span class="author">${escapeHtml(username)}</span>${botBadge}
        <span class="time">${escapeHtml(formatTimestamp(msg.createdAt))}</span>
      </div>
      ${content}
      ${attachments}
      ${embeds}
    </div>
  </div>`;
}

/**
 * Generates a self-contained HTML transcript for a ticket channel, optionally writes it to disk,
 * and returns the HTML string, message count, and Discord AttachmentBuilder.
 */
async function generateTranscript(channel, ticket) {
  const messages = await fetchChannelMessages(channel);
  const ticketNum = formatTicketNumber(ticket.ticketId);

  const qaHtml = (ticket.questions || [])
    .map(
      (q) => `<div class="qa-item"><strong>${escapeHtml(q.question)}:</strong> ${escapeHtml(q.answer)}</div>`
    )
    .join('');

  const messagesHtml = messages.map(renderMessageHtml).join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Ticket #${ticketNum} Transcript</title>
<style>
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #1e1f22; color: #dbdee1; }
  .header { background: #2b2d31; padding: 20px 28px; border-bottom: 1px solid #3f4147; }
  .header h1 { margin: 0 0 8px; font-size: 20px; color: #fff; }
  .meta { display: flex; flex-wrap: wrap; gap: 16px; font-size: 13px; color: #949ba4; }
  .qa { margin-top: 14px; background: #1e1f22; padding: 12px 16px; border-radius: 8px; font-size: 13px; }
  .qa-item { margin: 4px 0; }
  .messages { max-width: 960px; margin: 20px auto; padding: 0 16px 40px; }
  .msg { display: flex; gap: 14px; padding: 10px 8px; border-radius: 6px; }
  .msg:hover { background: #26282c; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; object-fit: cover; flex-shrink: 0; background: #313338; }
  .msg-body { flex: 1; min-width: 0; }
  .msg-header { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
  .author { font-weight: 600; color: #fff; font-size: 14px; }
  .badge { background: #5865f2; color: #fff; font-size: 10px; font-weight: 700; padding: 2px 5px; border-radius: 4px; }
  .time { font-size: 12px; color: #949ba4; }
  .msg-text { font-size: 14px; line-height: 1.45; word-break: break-word; }
  .attachment { margin-top: 8px; }
  .attachment img { max-width: 400px; max-height: 300px; border-radius: 6px; border: 1px solid #3f4147; }
  .attachment a { color: #00a8fc; text-decoration: none; }
  .embed { margin-top: 8px; background: #2b2d31; border-left: 4px solid #5865f2; border-radius: 4px; padding: 10px 14px; max-width: 520px; }
  .embed-title { font-weight: 600; color: #fff; margin-bottom: 4px; font-size: 14px; }
  .embed-desc { font-size: 13px; color: #dbdee1; line-height: 1.4; }
  .embed-field { margin-top: 8px; }
  .embed-field-name { font-size: 12px; font-weight: 600; color: #fff; }
  .embed-field-val { font-size: 13px; color: #b5bac1; }
</style>
</head>
<body>
  <div class="header">
    <h1>Ticket #${ticketNum} — ${escapeHtml(ticket.categoryName)}</h1>
    <div class="meta">
      <span><strong>Opened By:</strong> ${escapeHtml(ticket.userTag || ticket.userId)}</span>
      <span><strong>Status:</strong> ${escapeHtml(ticket.status)}</span>
      <span><strong>Priority:</strong> ${escapeHtml(ticket.priority)}</span>
      <span><strong>Messages:</strong> ${messages.length}</span>
      <span><strong>Created:</strong> ${escapeHtml(formatTimestamp(ticket.createdAt))}</span>
    </div>
    ${qaHtml ? `<div class="qa">${qaHtml}</div>` : ''}
  </div>
  <div class="messages">
    ${messagesHtml || '<p style="color:#949ba4;">No messages recorded.</p>'}
  </div>
</body>
</html>`;

  if (config.TicketSettings?.SaveTranscriptsToDisk) {
    const dir = path.join(ROOT_DIR, 'transcripts');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `ticket-${ticketNum}.html`), html, 'utf8');
  }

  const attachment = new AttachmentBuilder(Buffer.from(html, 'utf8'), {
    name: `transcript-ticket-${ticketNum}.html`,
  });

  return { html, messageCount: messages.length, attachment };
}

module.exports = {
  generateTranscript,
  escapeHtml,
};
