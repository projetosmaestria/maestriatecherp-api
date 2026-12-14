var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var sped = require("../../controllers/contabil/sped_fiscal");

/* GET histórico das gerações */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Histórico dos arquivos do SPED Fiscal (EFD ICMS/IPI) gerados pelo SAX Web nas empresas liberadas ao usuário, dos mais novos para os mais antigos: empresa, período, finalidade (0 original, 1 substituto), versão do leiaute, situação (P processando, C concluída, E erro, T transmitida), arquivo (nome, tamanho, SHA-256, linhas), transmissão e recibo. Permissão 383.01.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_sped_fiscal?filial=1&ano=2026&mes=11</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (sem ela, todas as liberadas).', example: 1 } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'P, C, E ou T.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500 (padrão 50).' } */
    sped.index(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções da geração do SPED Fiscal: empresas liberadas, período sugerido (mês anterior), versão do leiaute pela data inicial do período, contador da empresa, parâmetros do SPED da empresa (códigos de receita, dias de vencimento, conta do inventário), inventários encerrados, finalidades possíveis (substituto só com original concluída; original bloqueada depois de transmitida) e as gerações do período. Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    sped.opcoes(req, res);
});

/* POST validação prévia */
router.post('/validar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Validação prévia: monta o arquivo em memória (sem gravar nada) e devolve os bloqueios (impedem a geração: período não sincronizado no espelho fiscal, cadastro de participante incompleto, CFOP ou CST incompatível, chave inválida, unidade sem conversão, CT-e sem participante, ajuste ou obrigação incompleta, campo do leiaute inválido) e os avisos, agrupados, com até 30 exemplos cada, mais o resumo (linhas, registros, apuração do ICMS, ST, DIFAL/FCP e IPI). Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, finalidade: '0', opcoes: { perfil: 'A', apuracaoIpi: false, inventario: 3, motivoInventario: '01', saldoCredorAnterior: 0, ajustesApuracao: [{ codigo: 'PR020001', descricao: 'Outros créditos', valor: 10.5 }] } } } */
    sped.validar(req, res);
});

/* POST gerar */
router.post('/gerar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inicia a geração do arquivo em segundo plano e responde 202 com o id; o aviso chega no sino quando terminar (concluída ou com os bloqueios da validação). Uma geração por empresa e período de cada vez (409 com outra em andamento); substituto (finalidade 1) só com a original concluída do período; nova original recusada se o período já foi transmitido. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, finalidade: '0', opcoes: { perfil: 'A' } } } */
    sped.gerar(req, res);
});

/* GET uma geração */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Uma geração do SPED Fiscal: dados do histórico, opções usadas, quantidade de linhas por registro, apuração (ICMS, ST por UF, DIFAL/FCP por UF, IPI), avisos e, se falhou, os bloqueios. Permissão 383.01.` */
    sped.show(req, res);
});

/* GET arquivo */
router.get('/:id/arquivo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Download do arquivo TXT da geração concluída ou transmitida (ISO-8859-1, linhas com CR LF), com o SHA-256 no cabeçalho X-Sha256. Permissão 383.01.` */
    sped.arquivo(req, res);
});

/* PUT transmitida */
router.put('/:id/transmitida', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Marca a geração concluída como transmitida à Receita (data, padrão agora, e o número do recibo, opcional). Depois disso o período só aceita arquivo substituto. Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-12-15', recibo: '12.34.56.78.90-12' } } */
    sped.transmitida(req, res);
});

module.exports = router;
