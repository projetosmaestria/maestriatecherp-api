var express = require('express');
var router = express.Router();

var auth = require("../controllers/auth");

router.post('/', async (req, res) => {
    auth.auth(req, res)
});

module.exports = router;
