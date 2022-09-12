var express = require('express');
var router = express.Router();
var jwt = require('jsonwebtoken');

//var db_publico = require('../databases/publico');

router.post('/', async (req, res) => {
    if (req.body.usuario === 'test' && req.body.senha === '123') {
        const id = 1; //esse id viria do banco de dados
        const token = jwt.sign({ id }, process.env.SECRET, {
            //expiresIn: 300 // expires in 5min
        });
        return res.json({ auth: true, token: token });
    }

    res.status(500).json({ message: 'Login inválido!' });
});

module.exports = router;
