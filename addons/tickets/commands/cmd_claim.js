const { SlashCommandBuilder } = require('discord.js');
const { commandsConfig } = require('../utils/config');
const { claimTicket } = require('../utils/ticketManager');

const enabled = commandsConfig.Ticket?.Claim?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('claim')
        .setDescription(commandsConfig.Ticket?.Claim?.Description || 'Claim or unclaim the current ticket'),
      async execute(interaction) {
        return claimTicket(interaction);
      },
    };
