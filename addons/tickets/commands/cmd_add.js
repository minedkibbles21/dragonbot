const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const db = require('../db');
const { commandsConfig, isStaff } = require('../utils/config');

const enabled = commandsConfig.Ticket?.Add?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('add')
        .setDescription(commandsConfig.Ticket?.Add?.Description || 'Add a user to the current ticket')
        .addUserOption((opt) => opt.setName('user').setDescription('User to add').setRequired(true)),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id, 'open');
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true });
        }

        const allowEveryone = commandsConfig.Ticket?.Add?.AllowEveryoneToUse;
        if (!allowEveryone && !isStaff(interaction.member, ticket.categoryKey) && interaction.user.id !== ticket.userId) {
          return interaction.reply({ content: 'You do not have permission to add users to this ticket.', ephemeral: true });
        }

        const target = interaction.options.getUser('user');
        await interaction.channel.permissionOverwrites.edit(target.id, {
          [PermissionsBitField.Flags.ViewChannel]: true,
          [PermissionsBitField.Flags.SendMessages]: true,
          [PermissionsBitField.Flags.AttachFiles]: true,
          [PermissionsBitField.Flags.ReadMessageHistory]: true,
        });

        if (!ticket.addedUsers.includes(target.id)) {
          await db.updateTicket(ticket.id, { addedUsers: [...ticket.addedUsers, target.id] });
        }

        return interaction.reply({ content: `<@${target.id}> has been added to this ticket.` });
      },
    };
