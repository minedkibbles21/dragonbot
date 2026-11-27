const fs = require('fs');
const path = require('path');
const { Sequelize, DataTypes, Op } = require('sequelize');

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeTicket(row) {
  if (!row) return null;
  const obj = typeof row.get === 'function' ? row.get({ plain: true }) : { ...row };
  return {
    ...obj,
    id: String(obj.id),
    pinned: Boolean(obj.pinned),
    addedUsers: parseJsonArray(obj.addedUsers),
    questions: parseJsonArray(obj.questions),
  };
}

function normalizeBlacklist(row) {
  if (!row) return null;
  const obj = typeof row.get === 'function' ? row.get({ plain: true }) : { ...row };
  return {
    ...obj,
    id: String(obj.id),
  };
}

class SqlAdapter {
  /**
   * @param {'sqlite'|'postgres'|'mysql'|'mariadb'} dialect
   * @param {object} dbConfig
   * @param {string} rootDir
   */
  constructor(dialect, dbConfig, rootDir) {
    this.dialect = dialect;
    this.dbConfig = dbConfig || {};
    this.rootDir = rootDir;
    this.sequelize = this.createSequelize();
    this.defineModels();
  }

  buildSslOptions() {
    const cfg = this.dbConfig;
    const hasUriSsl = Boolean(cfg.ConnectionURI && /sslmode=/i.test(cfg.ConnectionURI));
    if (!cfg.SSL && !hasUriSsl) return {};

    if (cfg.SSLCACertPath) {
      const caPath = path.isAbsolute(cfg.SSLCACertPath)
        ? cfg.SSLCACertPath
        : path.join(this.rootDir, cfg.SSLCACertPath);
      const ca = fs.readFileSync(caPath, 'utf8');
      return {
        dialectOptions: {
          ssl: this.dialect === 'postgres'
            ? { require: true, rejectUnauthorized: true, ca }
            : { minVersion: 'TLSv1.2', rejectUnauthorized: true, ca },
        },
      };
    }

    return {
      dialectOptions: {
        ssl: this.dialect === 'postgres'
          ? { require: true, rejectUnauthorized: false }
          : { minVersion: 'TLSv1.2', rejectUnauthorized: false },
      },
    };
  }

  createSequelize() {
    const cfg = this.dbConfig;
    const common = {
      logging: false,
      dialect: this.dialect,
    };

    if (this.dialect === 'sqlite') {
      const storagePath = path.isAbsolute(cfg.SQLitePath || '')
        ? cfg.SQLitePath
        : path.join(this.rootDir, cfg.SQLitePath || 'data/ticketbot.sqlite');
      fs.mkdirSync(path.dirname(storagePath), { recursive: true });
      return new Sequelize({ ...common, storage: storagePath });
    }

    const sslOptions = this.buildSslOptions();

    if (cfg.ConnectionURI) {
      const parsed = new URL(cfg.ConnectionURI);
      const hasSslMode = parsed.searchParams.has('sslmode');
      if (cfg.SSL || hasSslMode) {
        parsed.searchParams.delete('sslmode');
        parsed.searchParams.delete('uselibpqcompat');
      }
      return new Sequelize(parsed.toString(), { ...common, ...sslOptions });
    }

    const defaultPort = this.dialect === 'postgres' ? 5432 : 3306;
    return new Sequelize(
      cfg.Name || 'ticketbot',
      cfg.User || 'root',
      cfg.Password || '',
      {
        ...common,
        host: cfg.Host || 'localhost',
        port: cfg.Port || defaultPort,
        ...sslOptions,
      }
    );
  }

  defineModels() {
    this.Ticket = this.sequelize.define('Ticket', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      ticketId: { type: DataTypes.INTEGER, allowNull: false },
      guildId: { type: DataTypes.STRING(32), allowNull: false },
      channelId: { type: DataTypes.STRING(32), allowNull: false, unique: true },
      userId: { type: DataTypes.STRING(32), allowNull: false },
      userTag: { type: DataTypes.STRING(100), defaultValue: '' },
      categoryKey: { type: DataTypes.STRING(64), allowNull: false },
      categoryName: { type: DataTypes.STRING(100), allowNull: false },
      status: { type: DataTypes.STRING(16), defaultValue: 'open' },
      priority: { type: DataTypes.STRING(32), defaultValue: 'Low' },
      claimedBy: { type: DataTypes.STRING(32), allowNull: true },
      pinned: { type: DataTypes.BOOLEAN, defaultValue: false },
      controlMessageId: { type: DataTypes.STRING(32), allowNull: true },
      addedUsers: {
        type: DataTypes.TEXT('long'),
        allowNull: true,
        get() { return parseJsonArray(this.getDataValue('addedUsers')); },
        set(val) { this.setDataValue('addedUsers', JSON.stringify(Array.isArray(val) ? val : [])); },
      },
      questions: {
        type: DataTypes.TEXT('long'),
        allowNull: true,
        get() { return parseJsonArray(this.getDataValue('questions')); },
        set(val) { this.setDataValue('questions', JSON.stringify(Array.isArray(val) ? val : [])); },
      },
      closeReason: {
        type: DataTypes.TEXT,
        allowNull: true,
        get() { return this.getDataValue('closeReason') || ''; },
      },
      closedBy: { type: DataTypes.STRING(32), allowNull: true },
      closedAt: { type: DataTypes.DATE, allowNull: true },
      transcriptHtml: {
        type: DataTypes.TEXT('long'),
        allowNull: true,
        get() { return this.getDataValue('transcriptHtml') || ''; },
      },
      messageCount: { type: DataTypes.INTEGER, defaultValue: 0 },
    }, {
      tableName: 'tickets',
      timestamps: true,
      indexes: [
        { unique: true, fields: ['guildId', 'ticketId'] },
        { fields: ['guildId', 'status'] },
        { fields: ['guildId', 'userId'] },
      ],
    });

    this.TicketCounter = this.sequelize.define('TicketCounter', {
      guildId: { type: DataTypes.STRING(32), primaryKey: true },
      count: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    }, {
      tableName: 'ticket_counters',
      timestamps: false,
    });

    this.Blacklist = this.sequelize.define('Blacklist', {
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      guildId: { type: DataTypes.STRING(32), allowNull: false },
      targetId: { type: DataTypes.STRING(32), allowNull: false },
      targetType: { type: DataTypes.STRING(16), allowNull: false },
      reason: {
        type: DataTypes.TEXT,
        allowNull: true,
        get() { return this.getDataValue('reason') || 'No reason provided'; },
      },
      moderatorId: { type: DataTypes.STRING(32), allowNull: false },
    }, {
      tableName: 'blacklists',
      timestamps: true,
      indexes: [
        { unique: true, fields: ['guildId', 'targetId'] },
      ],
    });
  }

  buildTicketWhere(filter = {}) {
    const where = {};
    if (filter.guildId) where.guildId = filter.guildId;
    if (filter.channelId) where.channelId = filter.channelId;
    if (filter.userId) where.userId = filter.userId;
    if (filter.claimedBy) where.claimedBy = filter.claimedBy;
    if (filter.status && filter.status !== 'all') where.status = filter.status;

    if (filter.search) {
      const search = String(filter.search).trim();
      const lowerTerm = `%${search.toLowerCase()}%`;
      const numeric = Number(search.replace(/^#/, ''));
      where[Op.or] = [
        Sequelize.where(Sequelize.fn('LOWER', Sequelize.col('userTag')), Op.like, lowerTerm),
        Sequelize.where(Sequelize.fn('LOWER', Sequelize.col('categoryName')), Op.like, lowerTerm),
        { userId: search },
        ...(Number.isInteger(numeric) && numeric > 0 ? [{ ticketId: numeric }] : []),
      ];
    }

    return where;
  }

  async connect() {
    await this.sequelize.authenticate();
    await this.sequelize.sync();
  }

  async close() {
    await this.sequelize.close();
  }

  async getNextTicketId(guildId) {
    return this.sequelize.transaction(async (t) => {
      const [counter] = await this.TicketCounter.findOrCreate({
        where: { guildId },
        defaults: { guildId, count: 0 },
        transaction: t,
      });
      await counter.increment('count', { by: 1, transaction: t });
      await counter.reload({ transaction: t });
      return counter.count;
    });
  }

  async createTicket(data) {
    const row = await this.Ticket.create(data);
    return normalizeTicket(row);
  }

  async findTicketByChannel(channelId, status = null) {
    const where = { channelId };
    if (status) where.status = status;
    const row = await this.Ticket.findOne({ where });
    return normalizeTicket(row);
  }

  async findTicketById(id) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return null;
    const row = await this.Ticket.findByPk(numId);
    return normalizeTicket(row);
  }

  async updateTicket(id, patch) {
    const row = await this.Ticket.findByPk(Number(id));
    if (!row) return null;
    await row.update(patch);
    return normalizeTicket(row);
  }

  async countTickets(filter = {}) {
    return this.Ticket.count({ where: this.buildTicketWhere(filter) });
  }

  async findTickets(filter = {}, { limit = 100 } = {}) {
    const rows = await this.Ticket.findAll({
      where: this.buildTicketWhere(filter),
      order: [['createdAt', 'DESC']],
      limit,
    });
    return rows.map(normalizeTicket);
  }

  async findBlacklistForMember(guildId, userId, roleIds = []) {
    const orConditions = [{ targetId: userId, targetType: 'user' }];
    if (roleIds.length > 0) {
      orConditions.push({ targetId: { [Op.in]: roleIds }, targetType: 'role' });
    }
    const row = await this.Blacklist.findOne({
      where: { guildId, [Op.or]: orConditions },
    });
    return normalizeBlacklist(row);
  }

  async listBlacklist(guildId, limit = 100) {
    const rows = await this.Blacklist.findAll({
      where: { guildId },
      order: [['createdAt', 'DESC']],
      limit,
    });
    return rows.map(normalizeBlacklist);
  }

  async upsertBlacklist({ guildId, targetId, targetType, reason, moderatorId }) {
    const existing = await this.Blacklist.findOne({ where: { guildId, targetId } });
    if (existing) {
      await existing.update({ targetType, reason, moderatorId });
      return normalizeBlacklist(existing);
    }
    const created = await this.Blacklist.create({ guildId, targetId, targetType, reason, moderatorId });
    return normalizeBlacklist(created);
  }

  async removeBlacklistByTarget(guildId, targetId) {
    const row = await this.Blacklist.findOne({ where: { guildId, targetId } });
    if (!row) return null;
    const normalized = normalizeBlacklist(row);
    await row.destroy();
    return normalized;
  }

  async removeBlacklistById(id, guildId) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return null;
    const row = await this.Blacklist.findOne({ where: { id: numId, guildId } });
    if (!row) return null;
    const normalized = normalizeBlacklist(row);
    await row.destroy();
    return normalized;
  }
}

module.exports = SqlAdapter;
