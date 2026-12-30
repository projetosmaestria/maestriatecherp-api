(async () => {
    const fs = require('fs')
    const https = require('https')
    const express = require("express");
    const moment = require("moment");
    // Desativa os avisos de descontinuação do Moment ao tratar datas no formato legado
    moment.suppressDeprecationWarnings = true;
    require("dotenv-safe").config({ allowEmptyValues: true });

    // Com várias empresas na mesma API, um erro não tratado (ex.: banco de um cliente fora do ar)
    // não pode derrubar o processo e deixar todas as empresas sem acesso
    if (process.env.MULTI_EMPRESA !== 'N') {
        process.on('unhandledRejection', (erro) => {
            console.error('[API] Erro não tratado:', erro && erro.message ? erro.message : erro);
        });
    }

    let app = express();
    // Atrás de proxy reverso (nginx, balanceador): TRUST_PROXY (ex.: 1 ou loopback) faz o req.ip ser o IP real do
    // cliente, usado pela lista de IPs e pelo limite de tentativas dos tokens de integração (token_integracao.js)
    if (process.env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
    const port = process.env.PORT;
    const bodyParser = require('body-parser')

    const { exec } = require("child_process");

    // app.use(bodyParser.json());
    app.use(bodyParser.json({limit: '50mb'}));
    app.use(bodyParser.urlencoded({limit: '50mb', extended: true}));

    var cors = require('cors');
    // CORS_ORIGENS: domínios do front liberados, separados por vírgula (vazio = qualquer origem)
    const origens = String(process.env.CORS_ORIGENS || '').split(',').map((o) => o.trim()).filter(Boolean);
    // Content-Disposition exposto: o front lê o nome do arquivo dos downloads (ex.: relatório da validação da CBS)
    app.use(cors({ origin: origens.length ? origens : '*', exposedHeaders: ['Content-Disposition'] }));

    // Empresa (banco) de cada requisição: JWT, /cnpj/<cnpj>/... ou header x-empresa (ver middlewares/identificar_empresa.js)
    app.use(require('./middlewares/identificar_empresa'));

    // Assistentes de IA: o servidor MCP (/mcp) só com MCP_LIGADO=S; /mcp/remoto, chamado pela API central, sempre (mcp/index.js)
    require('./mcp').montar(app);

    const endpoints = require('./endpoints')

    app = endpoints(app)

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
        
        // Inicializa rotinas agendadas (cron)
        const openFinanceCron = require('./services/financeiro/open_finance_cron');
        openFinanceCron.iniciarCron();
        require('./services/financeiro/conciliadora/aviso_cron').iniciarCron();
        require('./services/financeiro/alcada/cron').iniciarCron();
        require('./services/financeiro/remessa_pagamento/cron').iniciarCron();
        // Cobrança registrada (boletos pela API do banco): só com COBRANCA_BANCARIA_AGENDADO=S (services/financeiro/cobranca_bancaria/cron.js)
        require('./services/financeiro/cobranca_bancaria/cron').iniciarCron();
        require('./services/compras/solicitacao_aviso_cron').iniciarCron();
        // Tarefas de projeto: avisos de prazo (vence amanhã / venceu) todo dia às 7h (services/geral/projeto_tarefa_prazo_cron.js)
        require('./services/geral/projeto_tarefa_prazo_cron').iniciarCron();
        // Acesso do contador: aviso aos supervisores antes de o prazo acabar
        require('./services/geral/acesso_contador_cron').iniciarCron();
        require('./services/contabil/contador_guia/cron').iniciarCron();
        require('./services/contabil/contador_pendencia/cron').iniciarCron();
        require('./services/contabil/contador_documento/cron').iniciarCron();
        // Pacote mensal de XML ao contador: só nas empresas que ligaram o envio (services/fiscal/pacote_xml/envio.js)
        require('./services/fiscal/pacote_xml/cron').iniciarCron();
        // Meus relatórios: envio agendado por e-mail, só com RELATORIOS_AGENDADO=S (services/relatorios/agendamento/cron.js)
        require('./services/relatorios/agendamento/cron').iniciarCron();
        // Regras de imposto programadas: aplica as que chegaram na data de início (services/geral/regra_alteracao/cron.js)
        require('./services/geral/regra_alteracao/cron').iniciarCron();
        // Notas de débito de antecipações: aviso das pendentes com o prazo acabando, todo dia às 7h30 (services/vendas/nota_debito_antecipacao/aviso_cron.js)
        require('./services/vendas/nota_debito_antecipacao/aviso_cron').iniciarCron();
        // Google Agenda: só com GOOGLE_AGENDA_AGENDADO=S (services/vendas/agenda/google/cron.js: a cada 5 min)
        require('./services/vendas/agenda/google/cron').iniciarCron();
        require('./services/compras/avaliacao_fornecedor/cron').iniciarCron();
        // BI > Planejamento estratégico: foto diária dos indicadores, às 02:20 (services/bi/planejamento/cron.js)
        require('./services/bi/planejamento/cron').iniciarCron();
        // Cartões corporativos: compras pelos títulos com o tipo de pagamento do cartão (services/financeiro/cartao_corporativo/cron.js)
        require('./services/financeiro/cartao_corporativo/cron').iniciarCron();
        // ProJuris: só com PROJURIS_AGENDADO=S (services/financeiro/projuris/cron.js)
        require('./services/financeiro/projuris/cron').iniciarCron();
        // XKEYchat (fila de envios e cobrança automática): só com XKEYCHAT_AGENDADO=S (services/integracao/xkeychat_cron.js)
        require('./services/integracao/xkeychat_cron').iniciarCron();
        // Demander: só com DEMANDER_AGENDADO=S (services/integracao/demander/cron.js: pedidos a cada 5 min)
        require('./services/integracao/demander/cron').iniciarCron();
        // Magento 2: só com MAGENTO2_AGENDADO=S (services/integracao/magento2/cron.js: pedidos a cada 5 min)
        require('./services/integracao/magento2/cron').iniciarCron();
        // Loja Integrada: só com LOJAINTEGRADA_AGENDADO=S (services/integracao/lojaintegrada/cron.js: pedidos a cada 5 min)
        require('./services/integracao/lojaintegrada/cron').iniciarCron();
        // SIS eCommerce: só com SISECOMMERCE_AGENDADO=S (services/integracao/sisecommerce/cron.js: pedidos a cada 5 min)
        require('./services/integracao/sisecommerce/cron').iniciarCron();
        // Tray: só com TRAY_AGENDADO=S (services/integracao/tray/cron.js: pedidos a cada 5 min, fila a cada minuto)
        require('./services/integracao/tray/cron').iniciarCron();
        // Wapstore: só com WAPSTORE_AGENDADO=S (services/integracao/wapstore/cron.js: pedidos a cada 5 min, fila a cada minuto)
        require('./services/integracao/wapstore/cron').iniciarCron();
        // Commerceplus: só com COMMERCEPLUS_AGENDADO=S (services/integracao/commerceplus/cron.js: pedidos a cada 5 min)
        require('./services/integracao/commerceplus/cron').iniciarCron();
        // API Distribuidor: só com DISTRIBUIDOR_AGENDADO=S (services/integracao/distribuidor/cron.js: pedidos a cada 5 min)
        require('./services/integracao/distribuidor/cron').iniciarCron();
        // Datafrete (envio das notas da cotação): só com DATAFRETE_AGENDADO=S (services/logistica/datafrete/cron.js)
        require('./services/logistica/datafrete/cron').iniciarCron();
        // Mercos: só com MERCOS_AGENDADO=S (services/integracao/mercos/cron.js: pedidos a cada 5 min)
        require('./services/integracao/mercos/cron').iniciarCron();
        // AnyMarket: só com ANYMARKET_AGENDADO=S (services/integracao/anymarket/cron.js: pedidos a cada 5 min, fila a cada minuto)
        require('./services/integracao/anymarket/cron').iniciarCron();
        // Conciliação Shopee (repasses das lojas): só com SHOPEE_AGENDADO=S (services/marketplace/shopee/cron.js: diária às 06:30)
        require('./services/marketplace/shopee/cron').iniciarCron();
        // Conciliação Pagar.me e Mercado Pago: só com PAGARME_AGENDADO=S / MERCADO_PAGO_AGENDADO=S (services/marketplace/gateways/cron.js: diária às 06:45)
        require('./services/marketplace/gateways/cron').iniciarCron();
        // Xkey Marketplace (Plug4Market): só com PLUG4MARKET_AGENDADO=S (services/integracao/plug4market/cron.js)
        require('./services/integracao/plug4market/cron').iniciarCron();
        // Documentos fiscais recebidos (Distribuição DF-e e avisos): só com DFE_AGENDADO=S (services/fiscal/dfe/cron.js)
        require('./services/fiscal/dfe/cron').iniciarCron();
        // Créditos de CBS/IBS (busca diária na Receita): só com CBS_AGENDADO=S (services/fiscal/credito_ibscbs/cron.js)
        require('./services/fiscal/credito_ibscbs/cron').iniciarCron();
        // Débitos de CBS (busca diária na Receita, mesma credencial): só com CBS_AGENDADO=S (services/fiscal/debito_cbs/cron.js)
        require('./services/fiscal/debito_cbs/cron').iniciarCron();
        // Monitor da CBS: e-mail diário às 9h só com MONITOR_CBS_EMAIL (services/fiscal/monitor_cbs/cron.js)
        require('./services/fiscal/monitor_cbs/cron').iniciarCron();
        // SAX PDV: NFC-e em contingência transmitidas a cada 5 min, só com PDV_CONTINGENCIA_AGENDADO=S (services/vendas/pdv/contingencia_cron.js)
        require('./services/vendas/pdv/contingencia_cron').iniciarCron();
        // Módulos contratados à parte: rotinas que cada módulo declara, só com a trava do servidor ligada (utils/modulos_rotinas.js)
        require('./utils/modulos_rotinas').iniciarRotinas();
        
    }

    // Documentação (npm run doc): /doc/integracao só com o que um token de integração pode chamar, /doc com todos os endpoints
    // A página e a collection do Postman (/doc/integracao/collection.json) ficam em utils/documentacao
    require('./utils/documentacao').montar(app, {
        integracao: require('./swagger_integracao.json'),
        completa: require('./swagger_output.json'),
    })
    require('./endpoints')(app)

    module.exports = app;
})();