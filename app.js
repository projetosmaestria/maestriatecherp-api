(async () => {
    const fs = require('fs')
    const https = require('https')
    const express = require("express");
    require("dotenv-safe").config();

    let app = express();
    const port = process.env.PORT;
    const bodyParser = require('body-parser')

    const { exec } = require("child_process");

    app.use(bodyParser.json());
    // app.use(bodyParser.json({limit: '50mb'}));
    // app.use(bodyParser.urlencoded({limit: '50mb', extended: true}));

    var cors = require('cors');
    app.use(cors({ origin: '*' }));

    const endpoints = require('./endpoints')

    app = endpoints(app)

    /*
    //Auth
    app.use('/', require('./routes/index'));
    app.use('/auth', require('./routes/auth'));
    
    //geral
    app.use('/grupo', require('./routes/geral/grupo'));
    app.use('/subgrupo', require('./routes/geral/subgrupo'));
    app.use('/marca', require('./routes/geral/marca'));
    app.use('/categoria', require('./routes/geral/categoria'));
    app.use('/cliente', require('./routes/geral/cliente'));
    //app.use('/tipo_pedido', require('./routes/geral/tipo_pedido'));
    app.use('/grupo_usuario', require('./routes/geral/grupo_usuario'));
    app.use('/rede_grupo', require('./routes/geral/rede_grupo'));
    app.use('/class_fiscal', require('./routes/geral/class_fiscal'));
    app.use('/carac_grade', require('./routes/geral/carac_grade'));
    app.use('/caracteristica', require('./routes/geral/caracteristica'));
    app.use('/grade', require('./routes/geral/grade'));
    app.use('/projeto', require('./routes/geral/projeto'));
    app.use('/projeto_atividade', require('./routes/geral/projeto_atividade'));
    
    //financeiro
    app.use('/centro_custo', require('./routes/financeiro/centro_custo'));
    app.use('/banco', require('./routes/financeiro/banco'));
    app.use('/plano_financeiro', require('./routes/financeiro/plano_financeiro'));
    app.use('/forma_pagamento', require('./routes/financeiro/forma_pagamento'));
    app.use('/tipo_recebimento', require('./routes/financeiro/tipo_recebimento'));
    app.use('/tabela_precos', require('./routes/financeiro/tabela_preco'));
    
    //parâmetro
    app.use('/empresa', require('./routes/parametro/empresa'));
    app.use('/espaco_usado', require('./routes/parametro/espaco_usado'));
    app.use('/campos', require('./routes/parametro/parametro_web_campos'));
    app.use('/atividade', require('./routes/parametro/atividade'));
    
    //compra
    app.use('/departamento', require('./routes/compra/departamento'));
    app.use('/setor', require('./routes/compra/setor'));
    app.use('/unidade_medida', require('./routes/compra/unidade_medida'));
    app.use('/fornecedor', require('./routes/compra/fornecedor'));
    app.use('/produto', require('./routes/compra/produto'));
    app.use('/padronizado', require('./routes/compra/padronizado'));
    app.use('/servico', require('./routes/compra/servico'));
    app.use('/tab_precos', require('./routes/financeiro/tabela_preco'));
    app.use('/tab_preco_cliente', require('./routes/compra/tabela_preco_cliente'));
    
    //vendas
    app.use('/colaborador', require('./routes/vendas/colaborador'));
    app.use('/permissoes', require('./routes/vendas/permissoes'));
    app.use('/permissoes_modulo', require('./routes/vendas/permissoes_modulo'));
    app.use('/pedido', require('./routes/vendas/pedido'));
    app.use('/tipo_pedido', require('./routes/vendas/tipo_pedido'));
    app.use('/serie', require('./routes/vendas/serie'));
    app.use('/expedicao', require('./routes/vendas/expedicao'));
    app.use('/tab_preco_vendedor', require('./routes/vendas/tabela_preco_vendedor'));
    app.use('/status', require('./routes/vendas/status'));
    app.use('/nfe', require('./routes/vendas/nfe'));
    app.use('/microregiao', require('./routes/vendas/vend_microrregiao'));
    app.use('/parametros', require('./routes/parametro/parametros'));

    // Integração
    app.use('/webcontinental', require('./routes/integracao/webcontinental'));
    app.use('/chavenco', require('./routes/integracao/chavenco'));
    */

    if (process.env.NODE_ENV !== 'test') {
        if(process.env.MODE == 'HTTPS'){
            var options = {
                key: fs.readFileSync(process.env.SSL_KEY),
                cert: fs.readFileSync(process.env.SSL_CERT),
            };

            https.createServer(options, app).listen(port, function(){
                console.log(`Api rodando em https://localhost:${process.env.PORT}`);
            });
        }else{
            app.listen(process.env.PORT, "0.0.0.0", () => {
                console.log(`Api rodando em http://localhost:${process.env.PORT}`);
            });
        }
        
        //exec("mount -t cifs //192.168.15.150/SISTEMAXKEY " + process.env.PASTA_SAX + " -o username='xkey',password='Alf@7410147'")
    }

    const swaggerUi = require('swagger-ui-express')
    const swaggerFile = require('./swagger_output.json')

    app.use('/doc', swaggerUi.serve, swaggerUi.setup(swaggerFile))
    require('./endpoints')(app)

    module.exports = app;
})();