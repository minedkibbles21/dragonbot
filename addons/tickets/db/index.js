const MongoAdapter = require('./mongoAdapter');
const SqlAdapter = require('./sqlAdapter');
const SqliteAdapter = require('./sqliteAdapter');
const { config, ROOT_DIR } = require('../utils/config');

const DIALECT_ALIASES = {
  mongo: 'mongodb',
  mongodb: 'mongodb',
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  pg: 'postgres',
  postgres: 'postgres',
  postgresql: 'postgres',
  mysql: 'mysql',
  mysql2: 'mysql',
  mariadb: 'mariadb',
};

function createDatabase(overrideConfig = null) {
  const activeConfig = overrideConfig || config;
  const dbCfg = activeConfig.Database || {};
  const rawType = String(dbCfg.Type || 'sqlite').toLowerCase().trim();
  const type = DIALECT_ALIASES[rawType];

  if (!type) {
    throw new Error(`Unsupported Database.Type "${rawType}". Supported: sqlite, mongodb, postgres, mysql, mariadb.`);
  }

  if (type === 'mongodb') {
    const uri = dbCfg.ConnectionURI || activeConfig.RootMongoURI || activeConfig.MongoURI;
    return new MongoAdapter(uri);
  }

  if (type === 'sqlite') {
    return new SqliteAdapter(dbCfg, ROOT_DIR);
  }

  const sequelizeDialect = type === 'mariadb' ? 'mysql' : type;
  return new SqlAdapter(sequelizeDialect, dbCfg, ROOT_DIR);
}

const db = createDatabase();

module.exports = db;
module.exports.createDatabase = createDatabase;
module.exports.MongoAdapter = MongoAdapter;
module.exports.SqlAdapter = SqlAdapter;
module.exports.SqliteAdapter = SqliteAdapter;
