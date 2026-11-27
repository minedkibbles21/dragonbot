const { SlashCommandBuilder } = require('discord.js');
const { commandsConfig } = require('../utils/config');
const { deleteTicket } = require('../utils/ticketManager');

const enabled = commandsConfig.Ticket?.Delete?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('delete')
        .setDescription(commandsConfig.Ticket?.Delete?.Description || 'Permanently delete the current ticket'),
      async execute(interaction) {
        return deleteTicket(interaction);
      },
    };
