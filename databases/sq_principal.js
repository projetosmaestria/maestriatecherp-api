const Sequelize = require('sequelize');
const sequelize = new Sequelize(process.env.DB_PREFIX + '_principal', process.env.DB_USER, process.env.DB_PASSWORD, { dialect: 'mysql', host: process.env.DB_HOST, define: { timestamps: false, freezeTableName: true } });
module.exports = sequelize;