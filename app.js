(async () => {
    const express = require("express");
    require("dotenv-safe").config();

    const app = express();
    const port = 3000;
    const bodyParser = require('body-parser')
    app.use(bodyParser.json());

    var cors = require('cors');
    app.use(cors({ origin: '*' }));

    var indexRouter = require('./routes/index');
    var authRouter = require('./routes/auth');
    //var pedidoRouter = require('./routes/pedido');
    var grupoRouter = require('./routes/general/grupo');
    var subgrupoRouter = require('./routes/general/subgrupo');
    var clienteRouter = require('./routes/general/cliente');
    app.use('/', indexRouter);
    app.use('/auth', authRouter);
    //app.use('/pedido', pedidoRouter);
    app.use('/grupo', grupoRouter);
    app.use('/subgrupo', subgrupoRouter);
    app.use('/cliente', clienteRouter);

    app.listen(port, () => {
        console.log(`Api rodando em http://localhost:${port}`);
    });

    module.exports = app;
})();