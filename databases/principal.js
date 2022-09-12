const mysql = require('mysql2');

var connection = mysql.createConnection({
    host: '192.168.100.241',
    user: 'xkey',     
    password: 'Alfa7410147',
    database : 'trilar_principal' 
});

connection.connect(function (error) {
    if (error)
        throw error;
    else
        console.log('Mysql principal conectada!');
});

module.exports = connection;