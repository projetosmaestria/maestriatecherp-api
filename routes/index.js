var express = require('express');
var path = require('path');
var router = express.Router();

var index = require("../controllers/index");

/* GET home page. */
router.get('/', function (req, res, next) {
    index.index(req, res, next)
});

/* Logo da página de status (GET /) */
router.get('/maestriatech-logo.png', function (req, res) {
    res.set('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(__dirname, '..', 'assets', 'maestriatech-logo.png'));
});

module.exports = router;
