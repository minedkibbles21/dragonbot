const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { ButtonStyle, PermissionsBitField } = require('discord.js');

const ROOT_DIR = path.join(__dirname, '..');
const BOT_ROOT_DIR = path.join(ROOT_DIR, '..', '..');

function loadYaml(filePath) {
  return yaml.load(fs.readFileSync(filePath, 'utf8'));
}

const config = loadYaml(path.join(ROOT_DIR, 'config.yml'));
const commandsConfig = loadYaml(path.join(ROOT_DIR, 'commands.yml'));

// Inherit GuildID, Timezone, and MongoURI from Dragon Bot's root config.yml when omitted or left as placeholders.
const rootConfigPath = path.join(BOT_ROOT_DIR, 'config.yml');
if (fs.existsSync(rootConfigPath)) {
  const rootConfig = loadYaml(rootConfigPath) || {};
  if ((!config.GuildID || config.GuildID === 'GUILD_ID') && rootConfig.GuildID) {
    config.GuildID = rootConfig.GuildID;
  }
  if (!config.Timezone && rootConfig.Timezone) {
    config.Timezone = rootConfig.Timezone;
  }
  if (rootConfig.mongoURI) {
    config.RootMongoURI = rootConfig.mongoURI;
  }
}

function isValidId(value) {
  return typeof value === 'string' && /^\d{17,20}$/.test(value.trim());
}

function getSupportRoles(categoryKey) {
  const globalRoles = Array.isArray(config.StaffRoles) ? config.StaffRoles : [];
  const category = config.Categories?.[categoryKey];
  const catRoles = Array.isArray(category?.SupportRoles) ? category.SupportRoles : [];
  return [...new Set([...globalRoles, ...catRoles].filter(isValidId))];
}

function isStaff(member, categoryKey = null) {
  if (!member) return false;
  if (member.permissions?.has(PermissionsBitField.Flags.Administrator)) return true;

  const allowed = categoryKey
    ? getSupportRoles(categoryKey)
    : [
        ...(Array.isArray(config.StaffRoles) ? config.StaffRoles : []),
        ...Object.values(config.Categories || {}).flatMap((c) => c.SupportRoles || []),
      ].filter(isValidId);

  return allowed.some((roleId) => member.roles?.cache?.has(roleId));
}

function getButtonStyle(styleName) {
  const map = {
    Primary: ButtonStyle.Primary,
    Secondary: ButtonStyle.Secondary,
    Success: ButtonStyle.Success,
    Danger: ButtonStyle.Danger,
  };
  return map[styleName] || ButtonStyle.Primary;
}

function formatTicketNumber(num) {
  return String(num).padStart(4, '0');
}

module.exports = {
  ROOT_DIR,
  BOT_ROOT_DIR,
  config,
  commandsConfig,
  isValidId,
  getSupportRoles,
  isStaff,
  getButtonStyle,
  formatTicketNumber,
};
