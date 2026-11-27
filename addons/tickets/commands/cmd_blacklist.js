const { SlashCommandBuilder, EmbedBuilder, PermissionsBitField } = require('discord.js');
const db = require('../db');
const { config, commandsConfig, isStaff } = require('../utils/config');

const enabled = commandsConfig.Utility?.Blacklist?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('blacklist')
        .setDescription(commandsConfig.Utility?.Blacklist?.Description || 'Manage users or roles blacklisted from opening tickets')
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Blacklist a user or role from opening tickets')
            .addMentionableOption((opt) =>
              opt.setName('target').setDescription('User or role to blacklist').setRequired(true)
            )
            .addStringOption((opt) =>
              opt.setName('reason').setDescription('Reason for the blacklist').setRequired(false)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Remove a user or role from the blacklist')
            .addMentionableOption((opt) =>
              opt.setName('target').setDescription('User or role to unblacklist').setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub.setName('list').setDescription('List all blacklisted users and roles')
        ),
      async execute(interaction) {
        if (!isStaff(interaction.member) && !interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
          return interaction.reply({ content: 'You do not have permission to manage the ticket blacklist.', ephemeral: true });
        }

        const sub = interaction.options.getSubcommand();
        const guildId = interaction.guild.id;

        if (sub === 'list') {
          const entries = await db.listBlacklist(guildId, 25);
          const lines = entries.map((e) => {
            const mention = e.targetType === 'role' ? `<@&${e.targetId}>` : `<@${e.targetId}>`;
            return `• ${mention} — **${e.reason}** (by <@${e.moderatorId}>)`;
          });
          const embed = new EmbedBuilder()
            .setColor(config.EmbedColor || '#5865F2')
            .setTitle('Ticket Blacklist')
            .setDescription(lines.join('\n') || 'No blacklisted users or roles.')
            .setTimestamp();
          return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        const target = interaction.options.getMentionable('target');
        if (!target) {
          return interaction.reply({ content: 'Invalid user or role.', ephemeral: true });
        }

        const targetType = target.user || target.username ? 'user' : 'role';
        const targetId = target.id;

        if (sub === 'add') {
          const reason = interaction.options.getString('reason') || 'No reason provided';
          await db.upsertBlacklist({ guildId, targetId, targetType, reason, moderatorId: interaction.user.id });
          const mention = targetType === 'role' ? `<@&${targetId}>` : `<@${targetId}>`;
          return interaction.reply({ content: `${mention} has been blacklisted. Reason: **${reason}**`, ephemeral: true });
        }

        const removed = await db.removeBlacklistByTarget(guildId, targetId);
        if (!removed) {
          return interaction.reply({ content: 'That user or role is not blacklisted.', ephemeral: true });
        }
        const mention = targetType === 'role' ? `<@&${targetId}>` : `<@${targetId}>`;
        return interaction.reply({ content: `${mention} has been removed from the blacklist.`, ephemeral: true });
      },
    };
