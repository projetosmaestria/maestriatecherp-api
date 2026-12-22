var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cobranca = require("../../controllers/financeiro/cobranca");
var acoes = require("../../controllers/financeiro/cobranca_acoes");
var envio = require("../../controllers/financeiro/cobranca_envio");
var impressos = require("../../controllers/financeiro/cobranca_impressos");

/*
 * Financeiro > Recebimentos > Cobranças (desktop: ImprimeDuplicatas). Exige 113.01 (Recebimentos > Cobrança >
 * Bloquetos e arquivos de remessa para cobrança > Acessar). Gerar o boleto pela primeira vez, a remessa, o registro
 * na API do banco e o retorno continuam no SAX desktop.
 */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Títulos a receber da tela de cobranças, com <code>total</code>, <code>valor_total</code> e, em cada título, o bloco <code>cobranca</code> (boleto gerado, impresso, duplicata impressa, em remessa/registrado, e-mail enviado) e o <code>contato</code> de cobrança do cliente (e-mail de cobrança, senão o principal; celular). Nunca traz os títulos agrupados em outro. Só as empresas liberadas. Exige 113.01.<br><br>
        <b>Exemplo</b>: <code>GET /cobranca?situacao=pendentes&tipo_recebimento=3&tipo_data=vencimento&data_inicial=2026-11-01&boleto_impresso=N</code>` */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Lista separada por vírgula: pendentes, recebidos, perdidos, caucao, cartorio; <code>todos</code> para todas. Padrão: pendentes.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas; outra responde 403).' } */
    /* #swagger.parameters['tipo_recebimento'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['cidade'] = { in: 'query', type: 'string', description: 'Cidade do cadastro do cliente (sem cliente escolhido).' } */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'vencimento (padrão) ou lancamento.' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'AAAA-MM-DD' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'AAAA-MM-DD' } */
    /* #swagger.parameters['boleto_impresso'] = { in: 'query', type: 'string', description: 'S ou N' } */
    /* #swagger.parameters['duplicata_impressa'] = { in: 'query', type: 'string', description: 'S ou N' } */
    /* #swagger.parameters['em_remessa'] = { in: 'query', type: 'string', description: 'S ou N (em remessa ou registrado na API do banco).' } */
    /* #swagger.parameters['email'] = { in: 'query', type: 'string', description: 'S = boleto enviado por e-mail; N = não enviado.' } */
    /* #swagger.parameters['carta_hoje'] = { in: 'query', type: 'string', description: 'S/N: cobrança enviada hoje pela tela (última cobrança = hoje).' } */
    /* #swagger.parameters['automatica_hoje'] = { in: 'query', type: 'string', description: 'S/N: cobrança automática enviada hoje.' } */
    /* #swagger.parameters['sem_vencidos'] = { in: 'query', type: 'string', description: 'S para desconsiderar clientes com títulos vencidos.' } */
    /* #swagger.parameters['desconto'] = { in: 'query', type: 'integer', description: 'Código do desconto de duplicatas (borderô).' } */
    /* #swagger.parameters['ordem_faturamento'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['nf_inicial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['nf_final'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['codigos'] = { in: 'query', type: 'string', description: 'Só estes títulos (vírgula), ex.: relatório dos selecionados.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Documento, bloqueto, cliente (nome, apelido, CNPJ/CPF), código ou valor (1.250,00).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON) com os campos de GET /cobranca/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: '[{&quot;campo&quot;:&quot;vencimento&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    cobranca.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Catálogo do filtro avançado da tela de cobranças: os campos de contas a receber mais os da cobrança (boleto impresso, duplicata impressa, remessa, e-mail, última cobrança, NF, borderô, ordem de faturamento, cliente com vencidos).` */
    cobranca.filtros(req, res);
});

router.get('/tipos_recebimento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Tipos de recebimento ativos (código, nome, empresa, banco e se gera cobrança), sem credenciais. Exige 113.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    acoes.tiposRecebimento(req, res);
});

router.get('/cartas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Modelos de carta de cobrança da empresa (configuracao_carta_cobranca), com o formato e se podem ser enviados pelo SAX Web (e-mail HTML, WhatsApp texto e modelos aprovados do XKEYchat); <code>limite</code> de envios por vez e <code>whatsapp</code> (XKEYchat ativo para a empresa). Exige 113.01, 102.20 ou 033.20.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true } */
    envio.cartas(req, res);
});

router.post('/carta/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Carta de cobrança montada para os primeiros títulos (até 10), em HTML, com o destino de cada um. Exige 113.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], carta: 5 } } */
    envio.previa(req, res);
});

router.post('/carta/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia a carta de cobrança por e-mail (servidor do financeiro da empresa) ou WhatsApp (XKEYchat, pela fila de envios: a mensagem entra na fila na hora e a situação aparece em Envios do XKEYchat; cliente com "Não receber mensagens por WhatsApp" fica de fora), uma por título. Em cada envio certo (ou na fila) grava a última cobrança no título e o registro em cobranca_conta_receber. Responde <code>enviados</code> e <code>falhas</code> (422 quando nenhum foi enviado). Limite: parâmetro ENVIO_MAX_SIMULTANEIO_EMAIL. Exige 113.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], carta: 5, canal: 'email' } } */
    envio.enviarCarta(req, res);
});

router.post('/boleto/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Como está o boleto de cada título: <code>motivo</code> quando não há 2ª via (não gerado, recebido), se está vencido, os dias de atraso, o valor registrado no boleto e o valor atualizado com os juros e a multa do tipo de recebimento. Com <code>nota: true</code> e um só título, traz as parcelas em aberto da mesma nota. Nada é gravado. Exige 113.01, 102.20 ou 033.20; sem a 113.01, só os títulos que o usuário vê em Recebimentos.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], nota: false } } */
    acoes.situacaoBoletos(req, res);
});

router.post('/boleto/pdf', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `2ª via dos boletos em PDF (um por página), redesenhados a partir da linha digitável gravada pelo SAX desktop. Título sem boleto gerado ou já recebido responde 422 com a lista. Marca o boleto como impresso. Até 200 por vez. Exige 113.01 ou 102.20 (sem a 113.01, só os títulos que o usuário vê em Recebimentos).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102] } } */
    acoes.boletoPdf(req, res);
});

router.post('/boleto/enviar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Envia a 2ª via do boleto em PDF por e-mail ou WhatsApp, com o texto do modelo de carta (opcional). E-mail grava a data do envio, STATUS_ENVIO_EMAIL e impresso; WhatsApp grava ct_receb_envios; os dois, o histórico de cobrança quando a empresa usa o histórico automático. E-mail exige 033.20; WhatsApp, 113.01 ou 102.20 (sem a 113.01, só os títulos que o usuário vê em Recebimentos).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], canal: 'whatsapp', carta: 7 } } */
    envio.enviarBoleto(req, res);
});

router.get('/cabecalho', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados da empresa (razão social, CNPJ, inscrição, endereço, bairro, cidade, UF, CEP e telefone) para preencher o cabeçalho da duplicata (desktop: F4 "Cabeçalho..."). Só empresa liberada. Nada é gravado. Exige 113.01 ou 102.20 (sem a 113.01, só os títulos que o usuário vê em Recebimentos).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true } */
    impressos.cabecalho(req, res);
});

router.post('/duplicata', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados das duplicatas dos títulos (ou de uma duplicata agrupada, com <code>agrupar: true</code>, só para o mesmo cliente e vencimento) e marca os títulos com duplicata impressa. Com <code>cabecalho</code> (razão social preenchida), os dados do emitente de todas as duplicatas saem do cabeçalho informado, só nesta impressão (desktop: F4 "Cabeçalho..."; 422 com <code>erros</code> se algum campo for inválido). O PDF é montado pelo front. Exige 113.01 ou 102.20 (sem a 113.01, só os títulos que o usuário vê em Recebimentos).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], agrupar: false, cabecalho: { razao_social: 'Empresa', cnpj: '00.000.000/0001-00', inscricao: '', endereco: 'Rua A, 10', bairro: 'Centro', cidade: 'Curitiba', estado: 'PR', cep: '80000-000', telefone: '' } } } */
    impressos.duplicata(req, res);
});

router.post('/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados dos recibos dos títulos (valor recebido ou, em aberto, o valor a receber, por extenso). O PDF é montado pelo front. Exige 113.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102] } } */
    impressos.recibo(req, res);
});

router.put('/tipo_recebimento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Troca o tipo de recebimento dos títulos em aberto; o acréscimo passa a ser o do tipo novo. Recusa (422, nenhum alterado) título recebido, de outra empresa ou com bloqueto repetido no banco/cedente do tipo novo. Exige 113.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [101, 102], tipo_recebimento: 4 } } */
    acoes.alterarTipo(req, res);
});

module.exports = router;
