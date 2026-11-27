const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../db');
const { config, commandsConfig } = require('../utils/config');

const enabled = commandsConfig.General?.TicketStats?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('ticketstats')
        .setDescription(commandsConfig.General?.TicketStats?.Description || 'View server ticket statistics'),
      async execute(interaction) {
        await interaction.deferReply({ ephemeral: true });
        const guildId = interaction.guild.id;

        const [total, open, closed, deleted] = await Promise.all([
          db.countTickets({ guildId }),
          db.countTickets({ guildId, status: 'open' }),
          db.countTickets({ guildId, status: 'closed' }),
          db.countTickets({ guildId, status: 'deleted' }),
        ]);

        const embed = new EmbedBuilder()
          .setColor(config.EmbedColor || '#5865F2')
          .setTitle(`${interaction.guild.name} — Ticket Statistics`)
          .addFields(
            { name: 'Total Tickets', value: String(total), inline: true },
            { name: 'Open', value: String(open), inline: true },
            { name: 'Closed', value: String(closed), inline: true },
            { name: 'Deleted / Archived', value: String(deleted), inline: true }
          )
          .setTimestamp();

        return interaction.editReply({ embeds: [embed] });
      },
    };
