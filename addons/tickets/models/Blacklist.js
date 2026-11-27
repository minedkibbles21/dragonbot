const mongoose = require('mongoose');

const DragonTicketBlacklistSchema = new mongoose.Schema({
  guildId: { type: String, required: true, index: true },
  targetId: { type: String, required: true },
  targetType: { type: String, enum: ['user', 'role'], required: true },
  reason: { type: String, default: 'No reason provided' },
  moderatorId: { type: String, required: true },
}, { timestamps: true });

DragonTicketBlacklistSchema.index({ guildId: 1, targetId: 1 }, { unique: true });

module.exports = DragonTicketBlacklistSchema;
