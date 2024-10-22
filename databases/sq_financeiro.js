const Sequelize = require('sequelize');
const sequelize = new Sequelize(
    process.env.DB_PREFIX + '_financeiro', 
    process.env.DB_USER, 
    process.env.DB_PASSWORD, 
    { 
        dialect: 'mysql', 
        logging: false,
        host: process.env.DB_HOST, 
        port: process.env.DB_PORT,
        define: { 
            timestamps: false, 
            freezeTableName: true 
        }, 
        // dialectOptions: { 
        //     options: { 
        //         requestTimeout: 3000 
        //     } 
        // }, 
        pool: { 
            max: 3, 
            min: 0, 
            acquire: 1000000, 
            idle: 1000 * 30 
        } 
    }
);
module.exports = sequelize;