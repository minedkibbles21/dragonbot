const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  StringSelectMenuBuilder,
  PermissionsBitField,
  ChannelType,
} = require('discord.js');
const { config, commandsConfig, getButtonStyle } = require('../utils/config');

const panelKeys = Object.keys(config.Panels || {});
const enabled = commandsConfig.Ticket?.Panel?.Enabled !== false;

module.exports = !enabled
  ? {}
  : {
      data: new SlashCommandBuilder()
        .setName('panel')
        .setDescription(commandsConfig.Ticket?.Panel?.Description || 'Send a ticket creation panel')
        .addStringOption((opt) => {
          opt.setName('name').setDescription('Panel to send (from config.yml)').setRequired(true);
          if (panelKeys.length > 0 && panelKeys.length <= 25) {
            opt.addChoices(...panelKeys.map((k) => ({ name: config.Panels[k].Title || k, value: k })));
          }
          return opt;
        })
        .addChannelOption((opt) =>
          opt
            .setName('channel')
            .setDescription('Target channel (defaults to current channel)')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(false)
        ),
      async execute(interaction) {
        if (!interaction.member.permissions.has(PermissionsBitField.Flags.ManageGuild)) {
          return interaction.reply({ content: 'You need **Manage Server** permission to send ticket panels.', ephemeral: true });
        }

        const panelKey = interaction.options.getString('name');
        const panel = config.Panels?.[panelKey];
        if (!panel) {
          return interaction.reply({ content: `Panel \`${panelKey}\` not found in \`addons/tickets/config.yml\`.`, ephemeral: true });
        }

        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;
        const categoryKeys = (panel.Categories || []).filter((k) => config.Categories?.[k]);
        if (categoryKeys.length === 0) {
          return interaction.reply({ content: 'No valid categories configured for this panel.', ephemeral: true });
        }

        const embed = new EmbedBuilder()
          .setColor(panel.Color || config.EmbedColor || '#5865F2')
          .setTitle(panel.Title || 'Support Tickets')
          .setDescription((panel.Description || []).join('\n') || 'Click below to open a ticket.');

        if (panel.Footer) embed.setFooter({ text: panel.Footer });
        if (panel.Thumbnail) embed.setThumbnail(panel.Thumbnail);

        const components = [];
        if (config.TicketSettings?.SelectMenu) {
          const menu = new StringSelectMenuBuilder()
            .setCustomId('ticket_select')
            .setPlaceholder('Select a ticket category...')
            .addOptions(
              categoryKeys.slice(0, 25).map((key) => {
                const cat = config.Categories[key];
                return {
                  label: cat.Name.slice(0, 100),
                  description: (cat.Description || '').slice(0, 100) || undefined,
                  emoji: cat.Emoji || undefined,
                  value: key,
                };
              })
            );
          components.push(new ActionRowBuilder().addComponents(menu));
        } else {
          for (let i = 0; i < categoryKeys.length; i += 5) {
            const row = new ActionRowBuilder();
            for (const key of categoryKeys.slice(i, i + 5)) {
              const cat = config.Categories[key];
              const btn = new ButtonBuilder()
                .setCustomId(`ticket_open:${key}`)
                .setLabel(cat.Name.slice(0, 80))
                .setStyle(getButtonStyle(cat.ButtonStyle));
              if (cat.Emoji) btn.setEmoji(cat.Emoji);
              row.addComponents(btn);
            }
            components.push(row);
          }
        }

        await interaction.deferReply({ ephemeral: true });
        try {
          await targetChannel.send({ embeds: [embed], components });
          return interaction.editReply({ content: `Ticket panel **${panelKey}** sent to <#${targetChannel.id}>.` });
        } catch (err) {
          console.error('[TICKETS ADDON] /panel send error:', err);
          return interaction.editReply({
            content: `Failed to send panel to <#${targetChannel.id}>: ${err.message || 'Check bot channel permissions (View Channel, Send Messages, Embed Links).'}`
          });
        }
      },
    };
