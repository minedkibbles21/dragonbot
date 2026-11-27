const mongoose = require('mongoose');

const QuestionAnswerSchema = new mongoose.Schema({
  question: { type: String, required: true },
  answer: { type: String, default: 'No response provided' },
}, { _id: false });

const DragonTicketSchema = new mongoose.Schema({
  ticketId: { type: Number, required: true, index: true },
  guildId: { type: String, required: true, index: true },
  channelId: { type: String, required: true, unique: true, index: true },
  userId: { type: String, required: true, index: true },
  userTag: { type: String, default: '' },
  categoryKey: { type: String, required: true },
  categoryName: { type: String, required: true },
  status: {
    type: String,
    enum: ['open', 'closed', 'deleted'],
    default: 'open',
    index: true,
  },
  priority: { type: String, default: 'Low' },
  claimedBy: { type: String, default: null },
  pinned: { type: Boolean, default: false },
  controlMessageId: { type: String, default: null },
  addedUsers: [{ type: String }],
  questions: [QuestionAnswerSchema],
  closeReason: { type: String, default: '' },
  closedBy: { type: String, default: null },
  closedAt: { type: Date, default: null },
  transcriptHtml: { type: String, default: '' },
  messageCount: { type: Number, default: 0 },
}, { timestamps: true });

DragonTicketSchema.index({ guildId: 1, ticketId: 1 }, { unique: true });

module.exports = DragonTicketSchema;
