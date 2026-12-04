const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const passport = require('passport');
const { Strategy: DiscordStrategy } = require('passport-discord');
const { PermissionsBitField } = require('discord.js');
const colors = require('ansi-colors');
const db = require('../db');
const { config, isValidId, formatTicketNumber } = require('../utils/config');

async function getMemberAccess(client, userId) {
  if (!isValidId(config.GuildID)) return { inGuild: false, isStaff: false };
  const guild = client.guilds.cache.get(config.GuildID) || await client.guilds.fetch(config.GuildID).catch(() => null);
  if (!guild) return { inGuild: false, isStaff: false };

  const member = await guild.members.fetch(userId).catch(() => null);
  if (!member) return { inGuild: false, isStaff: false };

  const isAdmin = member.permissions.has(PermissionsBitField.Flags.Administrator);
  const adminRoles = [
    ...(config.Dashboard?.AdminRoles || []),
    ...(config.StaffRoles || []),
    ...Object.values(config.Categories || {}).flatMap((c) => c.SupportRoles || []),
  ].filter(isValidId);

  const hasRole = adminRoles.some((r) => member.roles.cache.has(r));
  return { inGuild: true, isStaff: isAdmin || hasRole, guild };
}

function getAvatarUrl(user) {
  if (user?.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`;
  }
  return 'https://cdn.discordapp.com/embed/avatars/0.png';
}

function startDashboard(client) {
  const dashCfg = config.Dashboard || {};
  if (
    !dashCfg.ClientID ||
    dashCfg.ClientID === 'DISCORD_CLIENT_ID' ||
    !dashCfg.ClientSecret ||
    dashCfg.ClientSecret === 'DISCORD_CLIENT_SECRET' ||
    dashCfg.ClientSecret === 'REPLACE ME WITH CLIENT SECRET'
  ) {
    console.warn(colors.yellow('[DASHBOARD] Skipped startup: configure Dashboard.ClientID and ClientSecret in config.yml.'));
    return null;
  }

  const app = express();
  const secret = dashCfg.SessionSecret && dashCfg.SessionSecret !== 'change-this-to-a-long-random-secret'
    ? dashCfg.SessionSecret
    : crypto.randomBytes(32).toString('hex');

  passport.serializeUser((user, done) => done(null, user));
  passport.deserializeUser((obj, done) => done(null, obj));

  passport.use(
    new DiscordStrategy(
      {
        clientID: dashCfg.ClientID,
        clientSecret: dashCfg.ClientSecret,
        callbackURL: dashCfg.CallbackURL || `http://localhost:${dashCfg.Port || 3001}/auth/discord/callback`,
        scope: ['identify'],
      },
      (_accessToken, _refreshToken, profile, done) => process.nextTick(() => done(null, profile))
    )
  );

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));
  app.use(express.static(path.join(__dirname, 'public')));
  app.use((req, res, next) => {
    res.locals.currentPath = req.path;
    next();
  });
  app.use(express.urlencoded({ extended: true }));
  app.use(
    session({
      secret,
      resave: false,
      saveUninitialized: false,
      cookie: { httpOnly: true },
    })
  );
  app.use(passport.initialize());
  app.use(passport.session());

  function ensureAuth(req, res, next) {
    if (req.isAuthenticated()) return next();
    return res.redirect('/login');
  }

  app.get('/login', (req, res) => {
    if (req.isAuthenticated()) return res.redirect('/');
    return res.render('login', { botName: config.BotName || 'Support Tickets' });
  });

  app.get('/auth/discord', passport.authenticate('discord'));

  app.get(
    '/auth/discord/callback',
    passport.authenticate('discord', { failureRedirect: '/login' }),
    (_req, res) => res.redirect('/')
  );

  app.get('/logout', (req, res, next) => {
    req.logout((err) => {
      if (err) return next(err);
      return res.redirect('/login');
    });
  });

  app.get('/', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const baseFilter = access.isStaff
      ? { guildId: config.GuildID }
      : { guildId: config.GuildID, userId: req.user.id };

    const [total, open, closed, deleted, recentTickets] = await Promise.all([
      db.countTickets(baseFilter),
      db.countTickets({ ...baseFilter, status: 'open' }),
      db.countTickets({ ...baseFilter, status: 'closed' }),
      db.countTickets({ ...baseFilter, status: 'deleted' }),
      db.findTickets(baseFilter, { limit: 8 }),
    ]);

    return res.render('home', {
      botName: config.BotName || 'Support Tickets',
      user: { name: req.user.username, avatar: getAvatarUrl(req.user), isStaff: access.isStaff },
      stats: { total, open, closed, deleted },
      recentTickets,
      formatTicketNumber,
    });
  });

  app.get('/tickets', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const status = ['open', 'closed', 'deleted'].includes(req.query.status) ? req.query.status : 'all';
    const search = String(req.query.q || '').trim();

    const filter = { guildId: config.GuildID, status, search };
    if (!access.isStaff) filter.userId = req.user.id;

    const tickets = await db.findTickets(filter, { limit: 100 });

    return res.render('tickets', {
      botName: config.BotName || 'Support Tickets',
      user: { name: req.user.username, avatar: getAvatarUrl(req.user), isStaff: access.isStaff },
      tickets,
      status,
      search,
      formatTicketNumber,
    });
  });

  app.get('/tickets/:id', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const ticket = await db.findTicketById(req.params.id);
    if (!ticket || ticket.guildId !== config.GuildID) {
      return res.status(404).send('Ticket not found.');
    }
    if (!access.isStaff && ticket.userId !== req.user.id) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    return res.render('view-ticket', {
      botName: config.BotName || 'Support Tickets',
      user: { name: req.user.username, avatar: getAvatarUrl(req.user), isStaff: access.isStaff },
      ticket,
      formatTicketNumber,
    });
  });

  app.get('/transcript/:id', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const ticket = await db.findTicketById(req.params.id);
    if (!ticket || ticket.guildId !== config.GuildID) {
      return res.status(404).send('Transcript not found.');
    }
    if (!access.isStaff && ticket.userId !== req.user.id) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }
    if (!ticket.transcriptHtml) {
      return res.status(404).send('Transcript has not been generated for this ticket yet.');
    }

    return res.type('html').send(ticket.transcriptHtml);
  });

  app.get('/blacklist', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild || !access.isStaff) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const entries = await db.listBlacklist(config.GuildID);
    return res.render('blacklist', {
      botName: config.BotName || 'Support Tickets',
      user: { name: req.user.username, avatar: getAvatarUrl(req.user), isStaff: true },
      entries,
    });
  });

  app.post('/blacklist/add', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild || !access.isStaff) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    const targetId = String(req.body.targetId || '').trim();
    const targetType = req.body.targetType === 'role' ? 'role' : 'user';
    const reason = String(req.body.reason || 'No reason provided').trim();

    if (isValidId(targetId)) {
      await db.upsertBlacklist({
        guildId: config.GuildID,
        targetId,
        targetType,
        reason,
        moderatorId: req.user.id,
      });
    }
    return res.redirect('/blacklist');
  });

  app.post('/blacklist/remove', ensureAuth, async (req, res) => {
    const access = await getMemberAccess(client, req.user.id);
    if (!access.inGuild || !access.isStaff) {
      return res.status(403).render('noaccess', { botName: config.BotName || 'Support Tickets' });
    }

    await db.removeBlacklistById(req.body.id, config.GuildID);
    return res.redirect('/blacklist');
  });

  const port = dashCfg.Port || 3001;
  return app.listen(port, '0.0.0.0', () => {
    console.log(colors.cyan(`[DASHBOARD] Listening on 0.0.0.0:${port} (${dashCfg.BaseURL || `http://localhost:${port}`})`));
  });
}

module.exports = { startDashboard };
