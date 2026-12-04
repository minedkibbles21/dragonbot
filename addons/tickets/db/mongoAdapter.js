const mongoose = require('mongoose');
const DragonTicketSchema = require('../models/Ticket');
const DragonTicketCounterSchema = require('../models/TicketCounter');
const DragonTicketBlacklistSchema = require('../models/Blacklist');

function normalizeTicket(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    ...obj,
    id: String(obj._id),
    addedUsers: Array.isArray(obj.addedUsers) ? obj.addedUsers : [],
    questions: Array.isArray(obj.questions) ? obj.questions : [],
  };
}

function normalizeBlacklist(doc) {
  if (!doc) return null;
  const obj = typeof doc.toObject === 'function' ? doc.toObject() : { ...doc };
  return {
    ...obj,
    id: String(obj._id),
  };
}

function buildTicketFilter(filter = {}) {
  const query = {};
  if (filter.guildId) query.guildId = filter.guildId;
  if (filter.channelId) query.channelId = filter.channelId;
  if (filter.userId) query.userId = filter.userId;
  if (filter.claimedBy) query.claimedBy = filter.claimedBy;
  if (filter.status && filter.status !== 'all') query.status = filter.status;

  if (filter.search) {
    const search = String(filter.search).trim();
    const numeric = Number(search.replace(/^#/, ''));
    query.$or = [
      { userTag: { $regex: search, $options: 'i' } },
      { categoryName: { $regex: search, $options: 'i' } },
      { userId: search },
      ...(Number.isInteger(numeric) && numeric > 0 ? [{ ticketId: numeric }] : []),
    ];
  }
  return query;
}

class MongoAdapter {
  constructor(uri) {
    this.uri = uri;
    this.conn = null;
    this.ownsConnection = false;
    this.Ticket = null;
    this.TicketCounter = null;
    this.Blacklist = null;
  }

  bindModels(conn) {
    this.Ticket = conn.models.DragonTicket || conn.model('DragonTicket', DragonTicketSchema);
    this.TicketCounter = conn.models.DragonTicketCounter || conn.model('DragonTicketCounter', DragonTicketCounterSchema);
    this.Blacklist = conn.models.DragonTicketBlacklist || conn.model('DragonTicketBlacklist', DragonTicketBlacklistSchema);
  }

  async connect() {
    // If Dragon Bot's default mongoose connection is already active and no separate URI was provided, reuse it.
    if ((!this.uri || this.uri === 'MONGO_URI') && (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2)) {
      this.conn = mongoose.connection;
      this.ownsConnection = false;
      this.bindModels(this.conn);
      return;
    }

    if (!this.uri || this.uri === 'MONGO_URI') {
      throw new Error('MongoDB connection URI is missing in addons/tickets/config.yml.');
    }

    this.conn = mongoose.createConnection(this.uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      socketTimeoutMS: 15000,
    });
    try {
      await this.conn.asPromise();
    } catch (err) {
      await this.conn.close().catch(() => {});
      this.conn = null;
      throw err;
    }
    this.ownsConnection = true;
    this.bindModels(this.conn);
  }

  async close() {
    if (this.ownsConnection && this.conn) {
      await this.conn.close();
      this.conn = null;
    }
  }

  async getNextTicketId(guildId) {
    const doc = await this.TicketCounter.findOneAndUpdate(
      { guildId },
      { $inc: { count: 1 } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return doc.count;
  }

  async createTicket(data) {
    const doc = await this.Ticket.create(data);
    return normalizeTicket(doc);
  }

  async findTicketByChannel(channelId, status = null) {
    const query = { channelId };
    if (status) query.status = status;
    const doc = await this.Ticket.findOne(query).lean();
    return normalizeTicket(doc);
  }

  async findTicketById(id) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await this.Ticket.findById(id).lean();
    return normalizeTicket(doc);
  }

  async updateTicket(id, patch) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await this.Ticket.findByIdAndUpdate(id, { $set: patch }, { new: true }).lean();
    return normalizeTicket(doc);
  }

  async countTickets(filter = {}) {
    return this.Ticket.countDocuments(buildTicketFilter(filter));
  }

  async findTickets(filter = {}, { limit = 100 } = {}) {
    const docs = await this.Ticket.find(buildTicketFilter(filter))
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    return docs.map(normalizeTicket);
  }

  async findBlacklistForMember(guildId, userId, roleIds = []) {
    const doc = await this.Blacklist.findOne({
      guildId,
      $or: [
        { targetId: userId, targetType: 'user' },
        ...(roleIds.length > 0 ? [{ targetId: { $in: roleIds }, targetType: 'role' }] : []),
      ],
    }).lean();
    return normalizeBlacklist(doc);
  }

  async listBlacklist(guildId, limit = 100) {
    const docs = await this.Blacklist.find({ guildId }).sort({ createdAt: -1 }).limit(limit).lean();
    return docs.map(normalizeBlacklist);
  }

  async upsertBlacklist({ guildId, targetId, targetType, reason, moderatorId }) {
    const doc = await this.Blacklist.findOneAndUpdate(
      { guildId, targetId },
      { guildId, targetId, targetType, reason, moderatorId },
      { upsert: true, new: true }
    ).lean();
    return normalizeBlacklist(doc);
  }

  async removeBlacklistByTarget(guildId, targetId) {
    const doc = await this.Blacklist.findOneAndDelete({ guildId, targetId }).lean();
    return normalizeBlacklist(doc);
  }

  async removeBlacklistById(id, guildId) {
    if (!mongoose.Types.ObjectId.isValid(id)) return null;
    const doc = await this.Blacklist.findOneAndDelete({ _id: id, guildId }).lean();
    return normalizeBlacklist(doc);
  }
}

module.exports = MongoAdapter;
