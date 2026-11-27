const { SlashCommandBuilder } = require('discord.js');
const { config, commandsConfig } = require('../utils/config');
const { setPriority } = require('../utils/ticketManager');

const priorityKeys = Object.keys(config.Priority?.Levels || {});
const enabled = commandsConfig.Ticket?.Priority?.Enabled !== false && config.Priority?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('priority')
        .setDescription(commandsConfig.Ticket?.Priority?.Description || 'Set the priority of the current ticket')
        .addStringOption((opt) => {
          opt.setName('level').setDescription('Priority level').setRequired(true);
          if (priorityKeys.length > 0 && priorityKeys.length <= 25) {
            opt.addChoices(...priorityKeys.map((k) => ({ name: `${config.Priority.Levels[k].Emoji || ''} ${k}`.trim(), value: k })));
          }
          return opt;
        }),
      async execute(interaction) {
        const level = interaction.options.getString('level');
        return setPriority(interaction, level);
      },
    };
