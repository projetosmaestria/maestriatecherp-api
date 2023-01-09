const jwt = require('jsonwebtoken');
module.exports = function (req, res, next) {
    const token = req.headers['x-access-token'];
    if (!token) return res.status(401).json({ auth: false, message: 'Nenhum token enviado.' });

    jwt.verify(token, process.env.SECRET, function (err, decoded) {
        if (err) return res.status(500).json({ auth: false, message: 'Falha na autenticação do token.' });

        // se tudo estiver ok, salva no request para uso posterior
        console.log(decoded.codigo)
        req.userId = decoded.codigo;
        next();
    });
}