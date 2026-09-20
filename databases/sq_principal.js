const Sequelize = require('sequelize');
const sequelize = new Sequelize(
    process.env.DB_PREFIX + '_principal', 
    process.env.DB_USER, 
    process.env.DB_PASSWORD, 
    { 
        dialect: 'mysql', 
        logging: false,
        host: process.env.DB_HOST, 
        port: process.env.DB_PORT,
        timezone: '-03:00',
        define: { 
            timestamps: false, 
            freezeTableName: true 
        }, 
        dialectOptions: {
            connectTimeout: 60000,
            enableKeepAlive: true,
            keepAliveInitialDelay: 10000
        },
        pool: { 
            max: 10, 
            min: 0, 
            acquire: 60000, 
            idle: 30000,
            evict: 10000
        } 
    });
module.exports = sequelize;