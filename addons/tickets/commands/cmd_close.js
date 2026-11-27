const { SlashCommandBuilder } = require('discord.js');
const { commandsConfig } = require('../utils/config');
const { closeTicket } = require('../utils/ticketManager');

const enabled = commandsConfig.Ticket?.Close?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('close')
        .setDescription(commandsConfig.Ticket?.Close?.Description || 'Close the current ticket')
        .addStringOption((opt) =>
          opt.setName('reason').setDescription('Reason for closing the ticket').setRequired(false)
        ),
      async execute(interaction) {
        const reason = interaction.options.getString('reason') || 'No reason provided';
        return closeTicket(interaction, reason);
      },
    };
