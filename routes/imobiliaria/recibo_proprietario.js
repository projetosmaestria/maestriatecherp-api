var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var recibo = require("../../controllers/imobiliaria/recibo_proprietario");

/* GET recibos do proprietário (Imobiliária > Recibos > Consulta recibos do proprietário) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os títulos a pagar gerados no faturamento das ordens de repasse (uma linha por título e ordem, com pré-nota e movimento definitivo de repasse da mesma ordem), com a emissão do recibo e o envio por e-mail, das empresas liberadas ao usuário (empresa do título). Devolve <code>total</code> e <code>totais.valor</code>. Exige a permissão 457.01.<br><br>
        <b>Exemplo</b>: <code>GET /recibo_proprietario?situacao=nao_emitidos&referencia_inicio=2026-10-01</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Proprietário (razão social, fantasia ou CPF/CNPJ), documento ou código do título, número da ordem ou usuário emissor.', example: 'Cimentex' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'emitidos, nao_emitidos ou vazio (todos).', example: 'nao_emitidos' } */
    /* #swagger.parameters['email'] = { in: 'query', type: 'string', description: 'S (e-mail enviado), N (não enviado) ou vazio.' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Código do proprietário (fornecedor).' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do título.' } */
    /* #swagger.parameters['referencia_inicio'] = { in: 'query', type: 'string', description: 'Mês de referência da ordem a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['referencia_fim'] = { in: 'query', type: 'string', description: 'Mês de referência da ordem até (AAAA-MM-DD).' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Só estes registros (ligações, separadas por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /recibo_proprietario/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem e o total.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'competencia,historico' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;proprietario&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    recibo.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da consulta de recibos do proprietário.` */
    recibo.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário, modelos de e-mail (tipo C), o limite de recibos por vez (<code>limite_lote</code>), o parâmetro <code>exigir_empresa</code> e a empresa inicial do filtro (<code>filial_inicial</code>: a do login com o parâmetro em S, senão 0 = todas).` */
    recibo.opcoes(req, res);
});

router.get('/recibos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos recibos dos registros escolhidos, por pares ordem + proprietário (um documento por ordem, no formato de GET /ordem_repasse/:id/recibo, com <code>ids</code> em cada recibo), e <code>sem_recibo</code> (pares sem movimento). Não grava nada. 422 sem a data do pagamento ou com mais de 100 registros. Exige 457.01.` */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', required: true, description: 'Registros (ligações) separados por vírgula.', example: '20,21' } */
    /* #swagger.parameters['data_pagamento'] = { in: 'query', type: 'string', required: true, description: 'Data do pagamento (AAAA-MM-DD).', example: '2026-11-25' } */
    /* #swagger.parameters['data_faturamento'] = { in: 'query', type: 'string', description: 'Data do faturamento (padrão: a de cada ordem).' } */
    /* #swagger.parameters['referencia'] = { in: 'query', type: 'string', description: 'Texto da referência (padrão: o de cada ordem).' } */
    recibo.recibos(req, res);
});

router.post('/emissao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a emissão do recibo (data de hoje e usuário) nos títulos dos registros escolhidos, só os de ordem faturada (os demais voltam em <code>ignorados</code>), com a auditoria e o log do desktop. Exige 457.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { ids: [20, 21], lote: true, referencia: '', referencia_padrao: '' } } */
    recibo.emissao(req, res);
});

/* Relatório recibo do proprietário (Imobiliária > Recibos; desktop TFRM_RelRepasseAlugueis): o recibo de uma ordem de repasse,
   com as mesmas regras do recibo das Ordens de repasse (GET /ordem_repasse/:id/recibo*), pela permissão 457.01 */
router.get('/ordens', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca de ordens de repasse para o Relatório recibo do proprietário: por padrão só as em prévia e as faturadas (as que têm pré-nota), das empresas liberadas ao usuário (empresa da ordem), as mais novas primeiro. Devolve <code>total</code> e <code>data</code> (código, descrição, empresa, situação, mês de referência, data de faturamento e quantidade de proprietários). Exige 457.01.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número ou descrição da ordem, proprietário ou box/imóvel do movimento.', example: 'NOVEMBRO' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da ordem.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'P, F ou P,F (padrão); todas para qualquer situação.', example: 'F' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 20, até 100.', example: 20 } */
    recibo.ordens(req, res);
});

router.get('/ordem/:ordem/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Relatório recibo do proprietário: a ordem (situação, empresa), a data do faturamento e o texto da referência iniciais, os proprietários com taxa de administração na pré-nota (e-mail, título a pagar, NFS-e gerada, datas de emissão e envio) e os modelos de e-mail (tipo C). Ordem de empresa não liberada: 404. Exige 457.01.` */
    /* #swagger.parameters['tipo_pessoa'] = { in: 'query', type: 'integer', description: '0 todos, 1 jurídica, 2 física.', example: 0 } */
    recibo.ordemOpcoes(req, res);
});

router.get('/ordem/:ordem/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos recibos do proprietário da ordem (um por proprietário do movimento), no formato de GET /ordem_repasse/:id/recibo. Não grava nada. 422 sem a data do pagamento. Exige 457.01.` */
    /* #swagger.parameters['data_pagamento'] = { in: 'query', type: 'string', required: true, description: 'Data do pagamento (AAAA-MM-DD).', example: '2026-11-25' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer', description: 'Só este proprietário (vazio = todos).' } */
    /* #swagger.parameters['tipo_pessoa'] = { in: 'query', type: 'integer', description: '0 todos, 1 jurídica, 2 física.' } */
    /* #swagger.parameters['data_faturamento'] = { in: 'query', type: 'string', description: 'Data do faturamento (padrão: a da ordem).' } */
    /* #swagger.parameters['referencia'] = { in: 'query', type: 'string', description: 'Texto &quot;Este recibo refere-se a...&quot; (padrão: Ref.Crédito de Aluguel - Repasse Mes <descrição>).' } */
    recibo.ordemRecibo(req, res);
});

router.post('/ordem/:ordem/emissao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a emissão do recibo (data de hoje e usuário) nos títulos dos proprietários do filtro (proprietário e tipo de pessoa), só com a ordem faturada e só de pré-nota com título a pagar; com a referência alterada grava o log do desktop. Exige 457.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 0, tipo_pessoa: 0, referencia: '', data_faturamento: '' } } */
    recibo.ordemEmissao(req, res);
});

router.post('/ordem/:ordem/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia o recibo de um proprietário da ordem por e-mail (como POST /ordem_repasse/:id/recibo/enviar): servidor do financeiro da empresa da ordem, modelo de e-mail ou <code>mensagem</code> e o PDF em <code>pdf</code> (base64). Sucesso grava a data do envio. <code>somente_montar</code> devolve a mensagem sem enviar. 422 com e-mail inválido ou servidor não configurado. Exige 457.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { proprietario: 712, modelo: 0, mensagem: '', pdf: 'JVBERi0...', somente_montar: true } } */
    recibo.ordemEnviar(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Resumo do registro para a prévia: proprietário com contato, ordem, título a pagar e situação do recibo (emissão, usuário e envio do e-mail), mais a referência padrão do recibo. Registro de empresa não liberada: 404. Exige 457.01.` */
    recibo.resumo(req, res);
});

router.post('/:id/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia o recibo do registro por e-mail ao proprietário (mesmo e-mail do recibo das ordens de repasse: servidor do financeiro da empresa da ordem, modelo de e-mail ou <code>mensagem</code> e o PDF em <code>pdf</code>, base64). Sucesso grava a data do envio, com a auditoria. <code>somente_montar</code> devolve a mensagem sem enviar. 422 com e-mail inválido ou servidor não configurado. Exige 457.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { modelo: 0, mensagem: '', pdf: 'JVBERi0...', somente_montar: true } } */
    recibo.enviar(req, res);
});

module.exports = router;
