const { SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { commandsConfig, isStaff } = require('../utils/config');
const { generateTranscript } = require('../utils/transcript');

const enabled = commandsConfig.Ticket?.Transcript?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('transcript')
        .setDescription(commandsConfig.Ticket?.Transcript?.Description || 'Generate an HTML transcript of this ticket'),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id);
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used inside a ticket channel.', ephemeral: true });
        }
        if (!isStaff(interaction.member, ticket.categoryKey) && interaction.user.id !== ticket.userId) {
          return interaction.reply({ content: 'You do not have permission to generate a transcript here.', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const { html, messageCount, attachment } = await generateTranscript(interaction.channel, ticket);
        await db.updateTicket(ticket.id, { transcriptHtml: html, messageCount });

        return interaction.editReply({
          content: `Generated transcript (**${messageCount}** messages).`,
          files: [attachment],
        });
      },
    };
