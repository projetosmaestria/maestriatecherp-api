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

    //geral
    var grupoRouter = require('./routes/geral/grupo');
    var subgrupoRouter = require('./routes/geral/subgrupo');
    var marcaRouter = require('./routes/geral/marca');
    var categoriaRouter = require('./routes/geral/categoria');
    var clienteRouter = require('./routes/geral/cliente');
    var tipoPedidoRouter = require('./routes/geral/tipo_pedido');
    var grupoUsuarioRouter = require('./routes/geral/grupo_usuario');
    var redeGrupoRouter = require('./routes/geral/rede_grupo');
    var classFiscalRouter = require('./routes/geral/class_fiscal');
    app.use('/grupo', grupoRouter);
    app.use('/subgrupo', subgrupoRouter);
    app.use('/marca', marcaRouter);
    app.use('/categoria', categoriaRouter);
    app.use('/cliente', clienteRouter);
    app.use('/tipo_pedido', tipoPedidoRouter);
    app.use('/grupo_usuario', grupoUsuarioRouter);
    app.use('/rede_grupo', redeGrupoRouter);
    app.use('/class_fiscal', classFiscalRouter);

    //financeiro
    var centroCustoRouter = require('./routes/financeiro/centro_custo');
    var bancoRouter = require('./routes/financeiro/banco');
    var planoFinancRouter = require('./routes/financeiro/plano_financeiro');
    var formaPgtoRouter = require('./routes/financeiro/forma_pagamento');
    var tipoRecebRouter = require('./routes/financeiro/tipo_recebimento');
    app.use('/centro_custo', centroCustoRouter);
    app.use('/banco', bancoRouter);
    app.use('/plano_financeiro', planoFinancRouter);
    app.use('/forma_pagamento', formaPgtoRouter);
    app.use('/tipo_recebimento', tipoRecebRouter);
    app.use('/tabela_precos', require('./routes/financeiro/tabela_preco'));

    //parâmetro
    var empresaRouter = require('./routes/parametro/empresa');
    var espacoUsadoRouter = require('./routes/parametro/espaco_usado');
    app.use('/empresa', empresaRouter);
    app.use('/espaco_usado', espacoUsadoRouter);

    //compra
    var departamentoRouter = require('./routes/compra/departamento');
    var setorRouter = require('./routes/compra/setor');
    var unidadeMedidaRouter = require('./routes/compra/unidade_medida');
    var fornecedorRouter = require('./routes/compra/fornecedor');
    var produtoRouter = require('./routes/compra/produto');
    var tabPrecosRouter = require('./routes/compra/tabela_precos');
    var tabPrecoClienteRouter = require('./routes/compra/tabela_preco_cliente');
    app.use('/departamento', departamentoRouter);
    app.use('/setor', setorRouter);
    app.use('/unidade_medida', unidadeMedidaRouter);
    app.use('/fornecedor', fornecedorRouter);
    app.use('/produto', produtoRouter);
    app.use('/tab_precos', require('./routes/financeiro/tabela_preco'));
    app.use('/tab_preco_cliente', require('./routes/compra/tabela_preco_cliente'));

    //vendas
    var colaboradorRouter = require('./routes/vendas/colaborador');
    var permissoesRouter = require('./routes/vendas/permissoes');
    var permissoesModuloRouter = require('./routes/vendas/permissoes_modulo');
    var pedidoRouter = require('./routes/vendas/pedido');
    app.use('/colaborador', colaboradorRouter);
    app.use('/permissoes', permissoesRouter);
    app.use('/permissoes_modulo', permissoesModuloRouter);
    app.use('/pedido', require('./routes/vendas/pedido'));
    app.use('/tipo_pedido', require('./routes/vendas/tipo_pedido'));

    // Integração
    app.use('/webcontinental', require('./routes/integracao/webcontinental'));

    if (process.env.NODE_ENV !== 'test') {
        app.listen(port, "0.0.0.0", () => {
            console.log(`Api rodando em http://localhost:${port}`);
        });
    }

    module.exports = app;
})();