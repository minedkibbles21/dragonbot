const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ChannelType,
  PermissionsBitField,
} = require('discord.js');
const db = require('../db');
const { config, isValidId, getSupportRoles, isStaff, formatTicketNumber } = require('./config');
const { generateTranscript } = require('./transcript');

async function sendLog(guild, embed) {
  const channelId = config.TicketSettings?.LogsChannelID;
  if (!isValidId(channelId)) return;
  const logChannel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
  if (logChannel?.isTextBased()) {
    await logChannel.send({ embeds: [embed] }).catch(() => { });
  }
}

async function isBlacklisted(guildId, member) {
  const roleIds = [...member.roles.cache.keys()];
  return db.findBlacklistForMember(guildId, member.id, roleIds);
}

function buildTicketControls(ticket) {
  if (ticket.status === 'closed') {
    return new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('ticket_reopen').setLabel('Reopen').setEmoji('🔓').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId('ticket_transcript').setLabel('Transcript').setEmoji('📄').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('ticket_delete').setLabel('Delete').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    );
  }

  const row = new ActionRowBuilder();
  if (config.Claiming?.Enabled) {
    row.addComponents(
      new ButtonBuilder()
        .setCustomId('ticket_claim')
        .setLabel(ticket.claimedBy ? 'Unclaim' : 'Claim')
        .setEmoji('🙋')
        .setStyle(ticket.claimedBy ? ButtonStyle.Secondary : ButtonStyle.Primary)
    );
  }
  row.addComponents(
    new ButtonBuilder().setCustomId('ticket_close').setLabel('Close').setEmoji('🔒').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('ticket_transcript').setLabel('Transcript').setEmoji('📄').setStyle(ButtonStyle.Secondary)
  );
  return row;
}

function buildWelcomeEmbed(ticket, category) {
  const descriptionLines = (category.WelcomeMessage || ['Welcome {user}! Staff will assist you shortly.']).map((line) =>
    line.replace(/\{user\}/g, `<@${ticket.userId}>`)
  );

  const embed = new EmbedBuilder()
    .setColor(config.EmbedColor || '#5865F2')
    .setTitle(`${category.Emoji || '🎫'} ${category.WelcomeTitle || category.Name} (#${formatTicketNumber(ticket.ticketId)})`)
    .setDescription(descriptionLines.join('\n'))
    .addFields(
      { name: 'Opened By', value: `<@${ticket.userId}>`, inline: true },
      { name: 'Priority', value: ticket.priority, inline: true },
      { name: 'Claimed By', value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : 'Unclaimed', inline: true }
    )
    .setTimestamp(ticket.createdAt ? new Date(ticket.createdAt) : new Date());

  for (const qa of ticket.questions || []) {
    embed.addFields({ name: qa.question, value: qa.answer || 'No response provided', inline: false });
  }

  return embed;
}

function buildChannelTopic(user, categoryName, priority) {
  const template = config.TicketSettings?.ChannelTopic || 'Creator: {username} | Category: {category} | Priority: {priority}';
  return template
    .replace(/\{username\}/g, user.username)
    .replace(/\{category\}/g, categoryName)
    .replace(/\{priority\}/g, priority);
}

async function checkUserCanOpenTicket(interaction) {
  const maxTickets = config.TicketSettings?.MaxTicketsPerUser || 2;
  const [blacklisted, openCount] = await Promise.all([
    isBlacklisted(interaction.guild.id, interaction.member),
    db.countTickets({
      guildId: interaction.guild.id,
      userId: interaction.user.id,
      status: 'open',
    }),
  ]);

  if (blacklisted) {
    return `You are blacklisted from opening tickets. Reason: **${blacklisted.reason}**`;
  }
  if (openCount >= maxTickets) {
    return `You already have **${openCount}/${maxTickets}** open tickets. Please close an existing ticket first.`;
  }
  return null;
}

async function openTicketFlow(interaction, categoryKey) {
  const category = config.Categories?.[categoryKey];
  if (!category) {
    return interaction.reply({ content: 'This ticket category is no longer configured.', ephemeral: true });
  }

  const questions = Array.isArray(category.Questions) ? category.Questions.slice(0, 5) : [];
  if (questions.length > 0) {
    // Discord enforces a strict 3s deadline for showModal; cap pre-modal DB checks at 1.4s
    // and enforce authoritatively after deferReply in handleModalCreate.
    const denialMessage = await Promise.race([
      checkUserCanOpenTicket(interaction).catch((err) => {
        console.error('[TICKETS ADDON] Pre-modal ticket check failed:', err?.message || err);
        return null;
      }),
      new Promise((resolve) => setTimeout(() => resolve(null), 1400)),
    ]);
    if (denialMessage) {
      return interaction.reply({ content: denialMessage, ephemeral: true });
    }

    const modal = new ModalBuilder()
      .setCustomId(`ticket_modal:${categoryKey}`)
      .setTitle(category.Name.slice(0, 45));

    for (const q of questions) {
      const input = new TextInputBuilder()
        .setCustomId(q.Id)
        .setLabel(q.Label.slice(0, 45))
        .setStyle(q.Style === 'Paragraph' ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setRequired(Boolean(q.Required));

      if (q.Placeholder) input.setPlaceholder(q.Placeholder.slice(0, 100));
      if (q.MinLength) input.setMinLength(q.MinLength);
      if (q.MaxLength) input.setMaxLength(q.MaxLength);

      modal.addComponents(new ActionRowBuilder().addComponents(input));
    }

    return interaction.showModal(modal);
  }

  await interaction.deferReply({ ephemeral: true });
  const denialMessage = await checkUserCanOpenTicket(interaction);
  if (denialMessage) {
    return interaction.editReply({ content: denialMessage });
  }
  return createTicket(interaction, categoryKey, []);
}

async function handleModalCreate(interaction, categoryKey) {
  const category = config.Categories?.[categoryKey];
  if (!category) {
    return interaction.reply({ content: 'Ticket category not found.', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });

  const denialMessage = await checkUserCanOpenTicket(interaction);
  if (denialMessage) {
    return interaction.editReply({ content: denialMessage });
  }
  const questions = Array.isArray(category.Questions) ? category.Questions.slice(0, 5) : [];
  const answers = questions.map((q) => ({
    question: q.Label,
    answer: interaction.fields.getTextInputValue(q.Id) || 'No response provided',
  }));

  return createTicket(interaction, categoryKey, answers);
}

async function createTicket(interaction, categoryKey, answers) {
  const category = config.Categories[categoryKey];
  const guild = interaction.guild;
  const ticketId = await db.getNextTicketId(guild.id);
  const ticketNum = formatTicketNumber(ticketId);
  const channelName = `${category.ChannelPrefix || 'ticket'}-${ticketNum}`.toLowerCase().slice(0, 100);

  const supportRoles = getSupportRoles(categoryKey);
  const overwrites = [
    {
      id: guild.roles.everyone.id,
      deny: [PermissionsBitField.Flags.ViewChannel],
    },
    {
      id: interaction.user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.EmbedLinks,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    },
    {
      id: interaction.client.user.id,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.ManageChannels,
        PermissionsBitField.Flags.ManageMessages,
      ],
    },
  ];

  for (const roleId of supportRoles) {
    overwrites.push({
      id: roleId,
      allow: [
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.SendMessages,
        PermissionsBitField.Flags.AttachFiles,
        PermissionsBitField.Flags.ReadMessageHistory,
      ],
    });
  }

  const parentId = isValidId(category.CategoryChannelID) ? category.CategoryChannelID : null;
  const defaultPriority = config.Priority?.DefaultPriority || 'Low';

  const channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: parentId,
    topic: buildChannelTopic(interaction.user, category.Name, defaultPriority),
    permissionOverwrites: overwrites,
  });

  const ticket = await db.createTicket({
    ticketId,
    guildId: guild.id,
    channelId: channel.id,
    userId: interaction.user.id,
    userTag: interaction.user.tag,
    categoryKey,
    categoryName: category.Name,
    status: 'open',
    priority: defaultPriority,
    questions: answers,
  });

  const mentions = [`<@${interaction.user.id}>`];
  if (category.MentionSupportRoles) {
    for (const r of supportRoles) mentions.push(`<@&${r}>`);
  }

  const welcomeMsg = await channel.send({
    content: mentions.join(' '),
    embeds: [buildWelcomeEmbed(ticket, category)],
    components: [buildTicketControls(ticket)],
  });

  await db.updateTicket(ticket.id, { controlMessageId: welcomeMsg.id });

  await sendLog(
    guild,
    new EmbedBuilder()
      .setColor(config.SuccessColor || '#2ECC71')
      .setTitle(`Ticket Opened (#${ticketNum})`)
      .addFields(
        { name: 'User', value: `<@${interaction.user.id}> (\`${interaction.user.id}\`)`, inline: true },
        { name: 'Category', value: category.Name, inline: true },
        { name: 'Channel', value: `<#${channel.id}>`, inline: true }
      )
      .setTimestamp()
  );

  return interaction.editReply({ content: `Your ticket has been created: <#${channel.id}>` });
}

async function refreshControlMessage(channel, ticket) {
  if (!ticket.controlMessageId) return;
  const msg = await channel.messages.fetch(ticket.controlMessageId).catch(() => null);
  const category = config.Categories?.[ticket.categoryKey] || { Name: ticket.categoryName };
  if (msg) {
    await msg.edit({
      embeds: [buildWelcomeEmbed(ticket, category)],
      components: [buildTicketControls(ticket)],
    }).catch(() => { });
  }
}

async function claimTicket(interaction) {
  if (!config.Claiming?.Enabled) {
    return interaction.reply({ content: 'Ticket claiming is disabled.', ephemeral: true });
  }

  const ticket = await db.findTicketByChannel(interaction.channel.id, 'open');
  if (!ticket) {
    return interaction.reply({ content: 'This is not an active open ticket.', ephemeral: true });
  }

  if (!isStaff(interaction.member, ticket.categoryKey)) {
    return interaction.reply({ content: 'Only support staff can claim tickets.', ephemeral: true });
  }

  const supportRoles = getSupportRoles(ticket.categoryKey);

  if (ticket.claimedBy) {
    const isAdmin = interaction.member.permissions.has(PermissionsBitField.Flags.Administrator);
    if (ticket.claimedBy !== interaction.user.id && !isAdmin) {
      return interaction.reply({ content: `This ticket is already claimed by <@${ticket.claimedBy}>.`, ephemeral: true });
    }

    if (config.Claiming.HideFromOtherStaff) {
      for (const roleId of supportRoles) {
        await interaction.channel.permissionOverwrites.edit(roleId, { SendMessages: true }).catch(() => { });
      }
    }
    const updated = await db.updateTicket(ticket.id, { claimedBy: null });
    await refreshControlMessage(interaction.channel, updated);
    return interaction.reply({ content: `Ticket unclaimed by <@${interaction.user.id}>.` });
  }

  const maxClaims = config.Claiming.MaxClaimsPerStaff || 0;
  if (maxClaims > 0) {
    const activeClaims = await db.countTickets({
      guildId: interaction.guild.id,
      claimedBy: interaction.user.id,
      status: 'open',
    });
    if (activeClaims >= maxClaims) {
      return interaction.reply({ content: `You have reached the max concurrent claims limit (${maxClaims}).`, ephemeral: true });
    }
  }

  if (config.Claiming.HideFromOtherStaff) {
    for (const roleId of supportRoles) {
      await interaction.channel.permissionOverwrites.edit(roleId, { SendMessages: false }).catch(() => { });
    }
    await interaction.channel.permissionOverwrites.edit(interaction.user.id, {
      ViewChannel: true,
      SendMessages: true,
      AttachFiles: true,
      ReadMessageHistory: true,
    }).catch(() => { });
  }

  const updated = await db.updateTicket(ticket.id, { claimedBy: interaction.user.id });
  await refreshControlMessage(interaction.channel, updated);
  return interaction.reply({ content: `Ticket claimed by <@${interaction.user.id}>.` });
}

async function closeTicket(interaction, reason = 'No reason provided') {
  const ticket = await db.findTicketByChannel(interaction.channel.id);
  if (!ticket || ticket.status !== 'open') {
    return interaction.reply({ content: 'This ticket is not currently open.', ephemeral: true });
  }

  if (config.TicketSettings?.RestrictCloseToStaff && !isStaff(interaction.member, ticket.categoryKey)) {
    return interaction.reply({ content: 'Only staff members can close tickets.', ephemeral: true });
  }

  if (!interaction.deferred && !interaction.replied) {
    await interaction.deferReply();
  }

  for (const uid of [ticket.userId, ...(ticket.addedUsers || [])]) {
    await interaction.channel.permissionOverwrites.edit(uid, { ViewChannel: false }).catch(() => { });
  }

  const category = config.Categories?.[ticket.categoryKey];
  if (category && isValidId(category.ClosedCategoryChannelID)) {
    await interaction.channel.setParent(category.ClosedCategoryChannelID, { lockPermissions: false }).catch(() => { });
  }

  const { html, messageCount } = await generateTranscript(interaction.channel, ticket);

  const updated = await db.updateTicket(ticket.id, {
    status: 'closed',
    closeReason: reason,
    closedBy: interaction.user.id,
    closedAt: new Date(),
    transcriptHtml: html,
    messageCount,
  });

  await refreshControlMessage(interaction.channel, updated);

  const closedEmbed = new EmbedBuilder()
    .setColor(config.WarningColor || '#F39C12')
    .setTitle(`Ticket Closed (#${formatTicketNumber(ticket.ticketId)})`)
    .setDescription(`Closed by <@${interaction.user.id}>\n**Reason:** ${reason}`)
    .setTimestamp();

  await interaction.editReply({ embeds: [closedEmbed], components: [buildTicketControls(updated)] });

  await sendLog(
    interaction.guild,
    new EmbedBuilder()
      .setColor(config.WarningColor || '#F39C12')
      .setTitle(`Ticket Closed (#${formatTicketNumber(ticket.ticketId)})`)
      .addFields(
        { name: 'Closed By', value: `<@${interaction.user.id}>`, inline: true },
        { name: 'Owner', value: `<@${ticket.userId}>`, inline: true },
        { name: 'Reason', value: reason, inline: false }
      )
      .setTimestamp()
  );
}

async function reopenTicket(interaction) {
  const ticket = await db.findTicketByChannel(interaction.channel.id, 'closed');
  if (!ticket) {
    return interaction.reply({ content: 'This ticket is not closed.', ephemeral: true });
  }

  if (!isStaff(interaction.member, ticket.categoryKey)) {
    return interaction.reply({ content: 'Only support staff can reopen tickets.', ephemeral: true });
  }

  for (const uid of [ticket.userId, ...(ticket.addedUsers || [])]) {
    await interaction.channel.permissionOverwrites.edit(uid, {
      ViewChannel: true,
      SendMessages: true,
      AttachFiles: true,
      ReadMessageHistory: true,
    }).catch(() => { });
  }

  const category = config.Categories?.[ticket.categoryKey];
  if (category && isValidId(category.CategoryChannelID)) {
    await interaction.channel.setParent(category.CategoryChannelID, { lockPermissions: false }).catch(() => { });
  }

  const updated = await db.updateTicket(ticket.id, {
    status: 'open',
    closedBy: null,
    closedAt: null,
  });

  await refreshControlMessage(interaction.channel, updated);
  return interaction.reply({ content: `Ticket reopened by <@${interaction.user.id}>.` });
}

async function deleteTicket(interaction) {
  const ticket = await db.findTicketByChannel(interaction.channel.id);
  if (!ticket) {
    return interaction.reply({ content: 'This channel is not a ticket.', ephemeral: true });
  }

  if (!isStaff(interaction.member, ticket.categoryKey)) {
    return interaction.reply({ content: 'Only support staff can delete tickets.', ephemeral: true });
  }

  const delay = Math.max(1, config.TicketSettings?.DeleteTimeSeconds || 5);
  await interaction.reply({ content: `Saving transcript and deleting ticket in **${delay}s**...` });

  const { html, messageCount, attachment } = await generateTranscript(interaction.channel, ticket);
  await db.updateTicket(ticket.id, {
    status: 'deleted',
    transcriptHtml: html,
    messageCount,
    closedAt: ticket.closedAt || new Date(),
    closedBy: ticket.closedBy || interaction.user.id,
  });

  const ticketNum = formatTicketNumber(ticket.ticketId);
  const transcriptEmbed = new EmbedBuilder()
    .setColor(config.ErrorColor || '#E74C3C')
    .setTitle(`Ticket #${ticketNum} Deleted`)
    .addFields(
      { name: 'Owner', value: `<@${ticket.userId}> (\`${ticket.userId}\`)`, inline: true },
      { name: 'Category', value: ticket.categoryName, inline: true },
      { name: 'Deleted By', value: `<@${interaction.user.id}>`, inline: true },
      { name: 'Messages', value: String(messageCount), inline: true }
    )
    .setTimestamp();

  const transcriptChannelId = config.TicketSettings?.TranscriptChannelID;
  if (isValidId(transcriptChannelId)) {
    const ch = interaction.guild.channels.cache.get(transcriptChannelId)
      || await interaction.guild.channels.fetch(transcriptChannelId).catch(() => null);
    if (ch?.isTextBased()) {
      await ch.send({ embeds: [transcriptEmbed], files: [attachment] }).catch(() => { });
    }
  }

  await sendLog(interaction.guild, transcriptEmbed);

  setTimeout(() => {
    interaction.channel.delete(`Ticket #${ticketNum} deleted by ${interaction.user.tag}`).catch(() => { });
  }, delay * 1000);
}

async function setPriority(interaction, level) {
  const ticket = await db.findTicketByChannel(interaction.channel.id, 'open');
  if (!ticket) {
    return interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true });
  }
  if (!isStaff(interaction.member, ticket.categoryKey)) {
    return interaction.reply({ content: 'Only support staff can change ticket priority.', ephemeral: true });
  }

  const levelCfg = config.Priority?.Levels?.[level];
  if (!levelCfg) {
    return interaction.reply({ content: 'Invalid priority level.', ephemeral: true });
  }

  const updated = await db.updateTicket(ticket.id, { priority: level });
  await refreshControlMessage(interaction.channel, updated);

  const creator = await interaction.client.users.fetch(ticket.userId).catch(() => null);
  if (creator) {
    await interaction.channel.setTopic(buildChannelTopic(creator, ticket.categoryName, level)).catch(() => { });
  }

  if (levelCfg.MoveTop) {
    await interaction.channel.setPosition(0).catch(() => { });
  }

  const tagRoles = (levelCfg.TagRoles || []).filter(isValidId).map((id) => `<@&${id}>`);
  return interaction.reply({
    content: `${levelCfg.Emoji || '⚡'} Priority set to **${level}**${tagRoles.length ? ` ${tagRoles.join(' ')}` : ''}.`,
  });
}

module.exports = {
  sendLog,
  isBlacklisted,
  buildTicketControls,
  openTicketFlow,
  handleModalCreate,
  claimTicket,
  closeTicket,
  reopenTicket,
  deleteTicket,
  setPriority,
  refreshControlMessage,
};
