const { SlashCommandBuilder, PermissionsBitField } = require('discord.js');
const db = require('../db');
const { config, commandsConfig, isValidId, isStaff, getSupportRoles, formatTicketNumber } = require('../utils/config');
const { refreshControlMessage } = require('../utils/ticketManager');

const categoryKeys = Object.keys(config.Categories || {});
const enabled = commandsConfig.Ticket?.ChangeCategory?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('changecategory')
        .setDescription(commandsConfig.Ticket?.ChangeCategory?.Description || 'Move the current ticket to another category')
        .addStringOption((opt) => {
          opt.setName('category').setDescription('New category').setRequired(true);
          if (categoryKeys.length > 0 && categoryKeys.length <= 25) {
            opt.addChoices(...categoryKeys.map((k) => ({ name: config.Categories[k].Name || k, value: k })));
          }
          return opt;
        }),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id, 'open');
        if (!ticket) {
          return interaction.reply({ content: 'This command can only be used in an open ticket.', ephemeral: true });
        }
        if (!isStaff(interaction.member, ticket.categoryKey)) {
          return interaction.reply({ content: 'Only support staff can change ticket categories.', ephemeral: true });
        }

        const newKey = interaction.options.getString('category');
        const newCat = config.Categories?.[newKey];
        if (!newCat) {
          return interaction.reply({ content: 'Category not found in `addons/tickets/config.yml`.', ephemeral: true });
        }

        await interaction.deferReply();

        if (isValidId(newCat.CategoryChannelID)) {
          await interaction.channel.setParent(newCat.CategoryChannelID, { lockPermissions: false }).catch(() => {});
        }

        for (const roleId of getSupportRoles(newKey)) {
          await interaction.channel.permissionOverwrites.edit(roleId, {
            [PermissionsBitField.Flags.ViewChannel]: true,
            [PermissionsBitField.Flags.SendMessages]: true,
            [PermissionsBitField.Flags.AttachFiles]: true,
            [PermissionsBitField.Flags.ReadMessageHistory]: true,
          }).catch(() => {});
        }

        const updated = await db.updateTicket(ticket.id, {
          categoryKey: newKey,
          categoryName: newCat.Name,
        });

        const prefix = newCat.ChannelPrefix || 'ticket';
        const pinnedPrefix = updated.pinned ? '📌-' : '';
        await interaction.channel.setName(`${pinnedPrefix}${prefix}-${formatTicketNumber(updated.ticketId)}`.slice(0, 100)).catch(() => {});
        await refreshControlMessage(interaction.channel, updated);

        return interaction.editReply({ content: `Ticket moved to **${newCat.Name}**.` });
      },
    };
