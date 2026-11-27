const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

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
  return {
    ...row,
    id: String(row.id),
    pinned: Boolean(row.pinned),
    addedUsers: parseJsonArray(row.addedUsers),
    questions: parseJsonArray(row.questions),
    closedAt: row.closedAt ? new Date(row.closedAt) : null,
    createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
  };
}

function normalizeBlacklist(row) {
  if (!row) return null;
  return {
    ...row,
    id: String(row.id),
    createdAt: row.createdAt ? new Date(row.createdAt) : new Date(),
    updatedAt: row.updatedAt ? new Date(row.updatedAt) : new Date(),
  };
}

class SqliteAdapter {
  constructor(dbConfig, rootDir) {
    this.dbConfig = dbConfig || {};
    this.rootDir = rootDir;
    this.db = null;
  }

  async connect() {
    const storagePath = path.isAbsolute(this.dbConfig.SQLitePath || '')
      ? this.dbConfig.SQLitePath
      : path.join(this.rootDir, this.dbConfig.SQLitePath || 'data/ticketbot.sqlite');
    fs.mkdirSync(path.dirname(storagePath), { recursive: true });

    this.db = new DatabaseSync(storagePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS tickets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ticketId INTEGER NOT NULL,
        guildId TEXT NOT NULL,
        channelId TEXT NOT NULL UNIQUE,
        userId TEXT NOT NULL,
        userTag TEXT DEFAULT '',
        categoryKey TEXT NOT NULL,
        categoryName TEXT NOT NULL,
        status TEXT DEFAULT 'open',
        priority TEXT DEFAULT 'Low',
        claimedBy TEXT,
        pinned INTEGER DEFAULT 0,
        controlMessageId TEXT,
        addedUsers TEXT DEFAULT '[]',
        questions TEXT DEFAULT '[]',
        closeReason TEXT DEFAULT '',
        closedBy TEXT,
        closedAt TEXT,
        transcriptHtml TEXT DEFAULT '',
        messageCount INTEGER DEFAULT 0,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(guildId, ticketId)
      );

      CREATE INDEX IF NOT EXISTS idx_tickets_guild_status ON tickets(guildId, status);
      CREATE INDEX IF NOT EXISTS idx_tickets_guild_user ON tickets(guildId, userId);

      CREATE TABLE IF NOT EXISTS ticket_counters (
        guildId TEXT PRIMARY KEY,
        count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS blacklists (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        guildId TEXT NOT NULL,
        targetId TEXT NOT NULL,
        targetType TEXT NOT NULL,
        reason TEXT DEFAULT 'No reason provided',
        moderatorId TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(guildId, targetId)
      );
    `);
  }

  async close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async getNextTicketId(guildId) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR IGNORE INTO ticket_counters (guildId, count) VALUES (?, 0)').run(guildId);
      this.db.prepare('UPDATE ticket_counters SET count = count + 1 WHERE guildId = ?').run(guildId);
      const row = this.db.prepare('SELECT count FROM ticket_counters WHERE guildId = ?').get(guildId);
      this.db.exec('COMMIT');
      return row.count;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async createTicket(data) {
    const now = new Date().toISOString();
    const res = this.db.prepare(`
      INSERT INTO tickets (
        ticketId, guildId, channelId, userId, userTag, categoryKey, categoryName,
        status, priority, claimedBy, pinned, controlMessageId, addedUsers, questions,
        closeReason, closedBy, closedAt, transcriptHtml, messageCount, createdAt, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.ticketId,
      data.guildId,
      data.channelId,
      data.userId,
      data.userTag || '',
      data.categoryKey,
      data.categoryName,
      data.status || 'open',
      data.priority || 'Low',
      data.claimedBy || null,
      data.pinned ? 1 : 0,
      data.controlMessageId || null,
      JSON.stringify(data.addedUsers || []),
      JSON.stringify(data.questions || []),
      data.closeReason || '',
      data.closedBy || null,
      data.closedAt ? new Date(data.closedAt).toISOString() : null,
      data.transcriptHtml || '',
      data.messageCount || 0,
      now,
      now
    );

    return this.findTicketById(res.lastInsertRowid);
  }

  async findTicketByChannel(channelId, status = null) {
    const row = status
      ? this.db.prepare('SELECT * FROM tickets WHERE channelId = ? AND status = ?').get(channelId, status)
      : this.db.prepare('SELECT * FROM tickets WHERE channelId = ?').get(channelId);
    return normalizeTicket(row);
  }

  async findTicketById(id) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return null;
    const row = this.db.prepare('SELECT * FROM tickets WHERE id = ?').get(numId);
    return normalizeTicket(row);
  }

  async updateTicket(id, patch) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return null;

    const allowedFields = [
      'categoryKey', 'categoryName', 'status', 'priority', 'claimedBy',
      'pinned', 'controlMessageId', 'addedUsers', 'questions',
      'closeReason', 'closedBy', 'closedAt', 'transcriptHtml', 'messageCount',
    ];

    const sets = [];
    const values = [];

    for (const key of allowedFields) {
      if (!(key in patch)) continue;
      sets.push(`${key} = ?`);
      if (key === 'pinned') {
        values.push(patch[key] ? 1 : 0);
      } else if (key === 'addedUsers' || key === 'questions') {
        values.push(JSON.stringify(Array.isArray(patch[key]) ? patch[key] : []));
      } else if (key === 'closedAt') {
        values.push(patch[key] ? new Date(patch[key]).toISOString() : null);
      } else {
        values.push(patch[key] ?? null);
      }
    }

    if (sets.length === 0) return this.findTicketById(numId);

    sets.push('updatedAt = ?');
    values.push(new Date().toISOString(), numId);

    this.db.prepare(`UPDATE tickets SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.findTicketById(numId);
  }

  buildWhere(filter = {}) {
    const clauses = [];
    const params = [];

    if (filter.guildId) { clauses.push('guildId = ?'); params.push(filter.guildId); }
    if (filter.channelId) { clauses.push('channelId = ?'); params.push(filter.channelId); }
    if (filter.userId) { clauses.push('userId = ?'); params.push(filter.userId); }
    if (filter.claimedBy) { clauses.push('claimedBy = ?'); params.push(filter.claimedBy); }
    if (filter.status && filter.status !== 'all') { clauses.push('status = ?'); params.push(filter.status); }

    if (filter.search) {
      const search = String(filter.search).trim();
      const term = `%${search.toLowerCase()}%`;
      const numeric = Number(search.replace(/^#/, ''));
      if (Number.isInteger(numeric) && numeric > 0) {
        clauses.push('(LOWER(userTag) LIKE ? OR LOWER(categoryName) LIKE ? OR userId = ? OR ticketId = ?)');
        params.push(term, term, search, numeric);
      } else {
        clauses.push('(LOWER(userTag) LIKE ? OR LOWER(categoryName) LIKE ? OR userId = ?)');
        params.push(term, term, search);
      }
    }

    return {
      sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
      params,
    };
  }

  async countTickets(filter = {}) {
    const { sql, params } = this.buildWhere(filter);
    const row = this.db.prepare(`SELECT COUNT(*) AS total FROM tickets ${sql}`).get(...params);
    return row.total;
  }

  async findTickets(filter = {}, { limit = 100 } = {}) {
    const { sql, params } = this.buildWhere(filter);
    const rows = this.db
      .prepare(`SELECT * FROM tickets ${sql} ORDER BY id DESC LIMIT ?`)
      .all(...params, limit);
    return rows.map(normalizeTicket);
  }

  async findBlacklistForMember(guildId, userId, roleIds = []) {
    const placeholders = roleIds.map(() => '?').join(',');
    const query = roleIds.length > 0
      ? `SELECT * FROM blacklists WHERE guildId = ? AND ((targetId = ? AND targetType = 'user') OR (targetId IN (${placeholders}) AND targetType = 'role')) LIMIT 1`
      : `SELECT * FROM blacklists WHERE guildId = ? AND targetId = ? AND targetType = 'user' LIMIT 1`;

    const row = this.db.prepare(query).get(guildId, userId, ...roleIds);
    return normalizeBlacklist(row);
  }

  async listBlacklist(guildId, limit = 100) {
    const rows = this.db
      .prepare('SELECT * FROM blacklists WHERE guildId = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, limit);
    return rows.map(normalizeBlacklist);
  }

  async upsertBlacklist({ guildId, targetId, targetType, reason, moderatorId }) {
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO blacklists (guildId, targetId, targetType, reason, moderatorId, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guildId, targetId) DO UPDATE SET
        targetType = excluded.targetType,
        reason = excluded.reason,
        moderatorId = excluded.moderatorId,
        updatedAt = excluded.updatedAt
    `).run(guildId, targetId, targetType, reason || 'No reason provided', moderatorId, now, now);

    const row = this.db.prepare('SELECT * FROM blacklists WHERE guildId = ? AND targetId = ?').get(guildId, targetId);
    return normalizeBlacklist(row);
  }

  async removeBlacklistByTarget(guildId, targetId) {
    const row = this.db.prepare('SELECT * FROM blacklists WHERE guildId = ? AND targetId = ?').get(guildId, targetId);
    if (!row) return null;
    this.db.prepare('DELETE FROM blacklists WHERE guildId = ? AND targetId = ?').run(guildId, targetId);
    return normalizeBlacklist(row);
  }

  async removeBlacklistById(id, guildId) {
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) return null;
    const row = this.db.prepare('SELECT * FROM blacklists WHERE id = ? AND guildId = ?').get(numId, guildId);
    if (!row) return null;
    this.db.prepare('DELETE FROM blacklists WHERE id = ? AND guildId = ?').run(numId, guildId);
    return normalizeBlacklist(row);
  }
}

module.exports = SqliteAdapter;
