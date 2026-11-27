const { SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { commandsConfig, isStaff } = require('../utils/config');

const enabled = commandsConfig.Ticket?.Pin?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('pin')
        .setDescription(commandsConfig.Ticket?.Pin?.Description || 'Pin or unpin the current ticket'),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id);
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used in a ticket channel.', ephemeral: true });
        }
        if (!isStaff(interaction.member, ticket.categoryKey)) {
          return interaction.reply({ content: 'Only support staff can pin tickets.', ephemeral: true });
        }

        const pinned = !ticket.pinned;
        await db.updateTicket(ticket.id, { pinned });

        const currentName = interaction.channel.name;
        if (pinned && !currentName.startsWith('📌-')) {
          await interaction.channel.setName(`📌-${currentName}`.slice(0, 100)).catch(() => {});
          await interaction.channel.setPosition(0).catch(() => {});
        } else if (!pinned && currentName.startsWith('📌-')) {
          await interaction.channel.setName(currentName.replace(/^📌-/, '')).catch(() => {});
        }

        return interaction.reply({ content: pinned ? '📌 Ticket pinned.' : 'Ticket unpinned.' });
      },
    };
