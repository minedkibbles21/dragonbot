const mongoose = require('mongoose');

const DragonTicketCounterSchema = new mongoose.Schema({
  guildId: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
});

module.exports = DragonTicketCounterSchema;
