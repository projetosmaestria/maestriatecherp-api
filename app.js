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
    app.use('/', indexRouter);
    app.use('/auth', authRouter);

    //general
    var grupoRouter = require('./routes/general/grupo');
    var subgrupoRouter = require('./routes/general/subgrupo');
    var marcaRouter = require('./routes/general/marca');
    var categoriaRouter = require('./routes/general/categoria');
    var clienteRouter = require('./routes/general/cliente');
    app.use('/grupo', grupoRouter);
    app.use('/subgrupo', subgrupoRouter);
    app.use('/marca', marcaRouter);
    app.use('/categoria', categoriaRouter);
    app.use('/cliente', clienteRouter);

    //var pedidoRouter = require('./routes/pedido');
    //app.use('/pedido', pedidoRouter);

    app.listen(port, () => {
        console.log(`Api rodando em http://localhost:${port}`);
    });

    module.exports = app;
})();