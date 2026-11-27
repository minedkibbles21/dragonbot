const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../db');
const { config, commandsConfig, isStaff } = require('../utils/config');

const tagKeys = Object.keys(config.Tags || {});
const enabled = commandsConfig.Ticket?.Tag?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('tag')
        .setDescription(commandsConfig.Ticket?.Tag?.Description || 'Send a predefined support tag embed')
        .addStringOption((opt) => {
          opt.setName('name').setDescription('Tag name').setRequired(true);
          if (tagKeys.length > 0 && tagKeys.length <= 25) {
            opt.addChoices(...tagKeys.map((k) => ({ name: config.Tags[k].Title || k, value: k })));
          }
          return opt;
        }),
      async execute(interaction) {
        const ticket = await db.findTicketByChannel(interaction.channel.id);
        if (ticket && !isStaff(interaction.member, ticket.categoryKey)) {
          return interaction.reply({ content: 'Only support staff can send tags.', ephemeral: true });
        }

        const key = interaction.options.getString('name');
        const tag = config.Tags?.[key];
        if (!tag) {
          return interaction.reply({ content: `Tag \`${key}\` not found in \`addons/tickets/config.yml\`.`, ephemeral: true });
        }

        const embed = new EmbedBuilder()
          .setColor(tag.Color || config.EmbedColor || '#5865F2')
          .setTitle(tag.Title || key)
          .setDescription(tag.Description || '');

        return interaction.reply({ embeds: [embed] });
      },
    };
