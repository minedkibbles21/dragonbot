const { ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } = require('discord.js');
const colors = require('ansi-colors');
const db = require('./db');
const { config, isStaff } = require('./utils/config');
const {
  openTicketFlow,
  handleModalCreate,
  claimTicket,
  closeTicket,
  reopenTicket,
  deleteTicket,
} = require('./utils/ticketManager');
const { generateTranscript } = require('./utils/transcript');
const { startDashboard } = require('./dashboard/server');

const TICKET_BUTTON_IDS = new Set([
  'ticket_claim',
  'ticket_close',
  'ticket_reopen',
  'ticket_delete',
  'ticket_transcript',
]);

async function handleTicketInteraction(interaction) {
  if (interaction.isButton()) {
    const id = interaction.customId;
    if (!id.startsWith('ticket_open:') && !TICKET_BUTTON_IDS.has(id)) return;

    if (id.startsWith('ticket_open:')) {
      return await openTicketFlow(interaction, id.split(':')[1]);
    }
    if (id === 'ticket_claim') return await claimTicket(interaction);
    if (id === 'ticket_reopen') return await reopenTicket(interaction);
    if (id === 'ticket_delete') return await deleteTicket(interaction);

    if (id === 'ticket_transcript') {
      const ticket = await db.findTicketByChannel(interaction.channel.id);
      if (!ticket) {
        return interaction.reply({ content: 'Ticket record not found.', ephemeral: true });
      }
      if (!isStaff(interaction.member, ticket.categoryKey) && interaction.user.id !== ticket.userId) {
        return interaction.reply({ content: 'No permission to export transcript.', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const { html, messageCount, attachment } = await generateTranscript(interaction.channel, ticket);
      await db.updateTicket(ticket.id, { transcriptHtml: html, messageCount });
      return interaction.editReply({ content: `Transcript generated (${messageCount} messages).`, files: [attachment] });
    }

    if (id === 'ticket_close') {
      if (config.TicketSettings?.CloseReasonModal) {
        const modal = new ModalBuilder()
          .setCustomId('ticket_close_modal')
          .setTitle('Close Ticket');
        const reasonInput = new TextInputBuilder()
          .setCustomId('close_reason')
          .setLabel('Reason for closing')
          .setStyle(TextInputStyle.Paragraph)
          .setPlaceholder('Issue resolved, no response, etc.')
          .setRequired(false)
          .setMaxLength(500);
        modal.addComponents(new ActionRowBuilder().addComponents(reasonInput));
        return interaction.showModal(modal);
      }
      return await closeTicket(interaction, 'Closed via button');
    }
  }

  if (interaction.isStringSelectMenu() && interaction.customId === 'ticket_select') {
    return await openTicketFlow(interaction, interaction.values[0]);
  }

  if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('ticket_modal:')) {
      return await handleModalCreate(interaction, interaction.customId.split(':')[1]);
    }
    if (interaction.customId === 'ticket_close_modal') {
      const reason = interaction.fields.getTextInputValue('close_reason') || 'No reason provided';
      return await closeTicket(interaction, reason);
    }
  }
}

function isTicketInteraction(interaction) {
  if (interaction.isButton()) {
    const id = interaction.customId;
    return id.startsWith('ticket_open:') || TICKET_BUTTON_IDS.has(id);
  }
  if (interaction.isStringSelectMenu()) {
    return interaction.customId === 'ticket_select';
  }
  if (interaction.isModalSubmit()) {
    return interaction.customId.startsWith('ticket_modal:') || interaction.customId === 'ticket_close_modal';
  }
  return false;
}

function sanitizeDbError(err) {
  const raw = err?.message || String(err || 'database disconnected');
  return raw
    .replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://***@')
    .replace(/postgres(ql)?:\/\/[^@\s]+@/gi, 'postgres$1://***@')
    .slice(0, 300);
}

module.exports.run = async (client) => {
  let dbReady = false;
  let lastDbError = null;
  let connectPromise = null;

  const ensureDbConnected = () => {
    if (dbReady && (!db.conn || db.conn.readyState === 1)) {
      return Promise.resolve(true);
    }
    if (!connectPromise) {
      connectPromise = (async () => {
        try {
          await db.connect();
          dbReady = true;
          lastDbError = null;
          const dbType = config.Database?.Type || 'sqlite';
          console.log(colors.green(`[TICKETS ADDON] Database connected (${dbType}).`));
          return true;
        } catch (err) {
          dbReady = false;
          lastDbError = err;
          const dbType = config.Database?.Type || 'sqlite';
          console.error(colors.red(`[TICKETS ADDON] Database connection failed (${dbType}):`), err);
          return false;
        } finally {
          connectPromise = null;
        }
      })();
    }
    return connectPromise;
  };

  if (config.Dashboard?.Enabled) {
    client.once('ready', () => {
      startDashboard(client);
    });
  }

  client.on('interactionCreate', async (interaction) => {
    if (!isTicketInteraction(interaction)) return;

    if ((!dbReady || (db.conn && db.conn.readyState !== 1)) && connectPromise) {
      await Promise.race([
        connectPromise,
        new Promise((resolve) => setTimeout(resolve, 1200)),
      ]);
    }

    if (!dbReady || (db.conn && db.conn.readyState !== 1)) {
      const dbType = config.Database?.Type || 'sqlite';
      const reason = lastDbError ? sanitizeDbError(lastDbError) : 'connection still initializing';
      console.error(colors.red(`[TICKETS ADDON] Ticket interaction "${interaction.customId}" failed (${dbType}): ${reason}`));
      ensureDbConnected().catch(() => {});

      const errMsg = isStaff(interaction.member)
        ? `Tickets database (${dbType}) is not connected: \`${reason}\``
        : 'Tickets are temporarily unavailable because the Tickets database is not connected. Please ask an admin to check the bot console.';
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content: errMsg, ephemeral: true }).catch(() => {});
      }
      return;
    }

    try {
      await handleTicketInteraction(interaction);
    } catch (err) {
      console.error(colors.red(`[TICKETS ADDON] interactionCreate error (${interaction.customId}):`), err);
      const replyPayload = { content: 'An unexpected error occurred while processing that ticket action.', ephemeral: true };
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp(replyPayload).catch(() => {});
      } else {
        await interaction.reply(replyPayload).catch(() => {});
      }
    }
  });

  await ensureDbConnected();
};
