const { SlashCommandBuilder } = require('discord.js');
const db = require('../db');
const { commandsConfig, isStaff } = require('../utils/config');

const enabled = commandsConfig.Ticket?.Remove?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('remove')
        .setDescription(commandsConfig.Ticket?.Remove?.Description || 'Remove a user from the current ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to remove').setRequired(true)),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id, 'open');
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true });
        }

        const allowEveryone = commandsConfig.Ticket?.Remove?.AllowEveryoneToUse;
        if (!allowEveryone && !isStaff(interaction.member, ticket.categoryKey) && interaction.user.id !== ticket.userId) {
          return interaction.reply({ content: 'You do not have permission to remove users from this ticket.', ephemeral: true });
        }

        const target = interaction.options.getUser('user');
        if (target.id === ticket.userId) {
          return interaction.reply({ content: 'You cannot remove the ticket creator.', ephemeral: true });
        }

        await interaction.channel.permissionOverwrites.delete(target.id).catch(() => {});
        await db.updateTicket(ticket.id, {
          addedUsers: ticket.addedUsers.filter((id) => id !== target.id),
        });

        return interaction.reply({ content: `<@${target.id}> has been removed from this ticket.` });
      },
    };
