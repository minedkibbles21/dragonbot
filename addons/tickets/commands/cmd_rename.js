const { SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { commandsConfig, isStaff } = require('../utils/config');

const enabled = commandsConfig.Ticket?.Rename?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('rename')
        .setDescription(commandsConfig.Ticket?.Rename?.Description || 'Rename the current ticket channel')
        .addStringOption((opt) =>
          opt.setName('name').setDescription('New channel name').setRequired(true).setMaxLength(100)
        ),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id);
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used in a ticket channel.', ephemeral: true });
        }
        if (!isStaff(interaction.member, ticket.categoryKey)) {
          return interaction.reply({ content: 'Only support staff can rename tickets.', ephemeral: true });
        }

        const newName = interaction.options.getString('name').trim().toLowerCase().replace(/\s+/g, '-');
        await interaction.channel.setName(newName);
        return interaction.reply({ content: `Channel renamed to \`#${newName}\`.` });
      },
    };
