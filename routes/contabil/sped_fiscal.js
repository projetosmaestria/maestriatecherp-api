var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var sped = require("../../controllers/contabil/sped_fiscal");

/* GET histórico das gerações */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Histórico dos arquivos do SPED Fiscal (EFD ICMS/IPI) gerados pelo SAX Web nas empresas liberadas ao usuário, no padrão das listagens (filtros, filtro avançado, colunas escolhidas e exportação): empresa, período, finalidade (0 original, 1 substituto), versão do leiaute, situação (P processando, C concluída, E erro, T transmitida), arquivo (nome, tamanho, SHA-256, linhas), transmissão e recibo. Responde <code>{ total, data }</code> (ou só <code>{ total }</code> com somente_total=1). Permissão 383.01.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_sped_fiscal?filial=1&periodo_inicio=2026-01&periodo_fim=2026-11&situacao=C,T</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no nome do arquivo, recibo, período (MM/AAAA) e empresa.' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (sem ela, todas as liberadas).', example: 1 } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    /* #swagger.parameters['periodo_inicio'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['periodo_fim'] = { in: 'query', type: 'string', description: 'AAAA-MM.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'P, C, E ou T (várias separadas por vírgula).' } */
    /* #swagger.parameters['finalidade'] = { in: 'query', type: 'string', description: '0 original, 1 substituto.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON) com os campos de /contabil_sped_fiscal/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas (a,b,c), devolvidas como col_<chave>.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a contagem.' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 50, até 1000; -1 = todas (exportação).' } */
    sped.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Catálogo do filtro avançado e das colunas do histórico das gerações do SPED Fiscal (campos, comparações, opções das listas e filtros prontos). Permissão 383.01.` */
    sped.filtros(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções da geração do SPED Fiscal: empresas liberadas, período sugerido (mês anterior), versão do leiaute pela data inicial do período, contador da empresa, parâmetros do SPED da empresa (códigos de receita, dias de vencimento, conta do inventário), inventários encerrados, finalidades possíveis (substituto só com original concluída; original bloqueada depois de transmitida), as gerações do período, o catálogo das opções da geração com os valores padrão (opcoes_geracao, padroes; as exportações e os valores por município voltam com o que foi informado no último arquivo do período), a sincronização do espelho fiscal no período (espelho), as notas de exportação (CFOP 7) dos últimos 12 meses para ligar à DU-E, com o país do cadastro no código do SISCOMEX (notas_exportacao), a UF da empresa (uf), os últimos 24 meses com a situação do arquivo (periodos) e se o usuário pode marcar como transmitida (pode_transmitir, 383.03). Permissão 383.01.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'integer', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', example: 11 } */
    sped.opcoes(req, res);
});

/* POST validação prévia */
router.post('/validar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Validação prévia: monta o arquivo em memória (sem gravar nada) e devolve os bloqueios (impedem a geração: período não sincronizado no espelho fiscal, cadastro de participante incompleto, CFOP ou CST incompatível, chave inválida, unidade sem conversão, CT-e sem participante, ajuste ou obrigação incompleta, campo do leiaute inválido) e os avisos, agrupados, com até 30 exemplos cada, mais o resumo (linhas, registros, apuração do ICMS, ST, DIFAL/FCP e IPI). Permissão 383.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, ano: 2026, mes: 11, finalidade: '0', opcoes: { perfil: 'A', apuracaoIpi: false, inventario: 3, motivoInventario: '01', saldoCredorAnterior: 0, ajustesApuracao: [{ codigo: 'PR020001', descricao: 'Outros créditos', valor: 10.5 }], exportacoes: [{ documento: '2', numero: '26BR0001234567', data: '2026-11-06', natureza: '0', conhecimento: 'BL-9', dataConhecimento: '2026-11-08', dataAverbacao: '2026-11-18', tipoConhecimento: '10', pais: '249', notas: [99393] }], valoresAgregados: [{ origem: 'TABELA', item: 'PRIPM01', municipio: '4115200', valor: 1500.5 }] } } } */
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
    /* #swagger.description = `Marca a geração concluída como transmitida à Receita (data, padrão agora, e o número do recibo, opcional). Depois disso o período só aceita arquivo substituto. Permissões 383.01 e 383.03 (Marcar como transmitida).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-12-15', recibo: '12.34.56.78.90-12' } } */
    sped.transmitida(req, res);
});

/* Arquivo do recibo */
router.put('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Anexa o arquivo do recibo de entrega do SPED Fiscal (PDF, .rec, TXT, JPG ou PNG, até 5 MB) ou troca o que existe. Só em arquivo já marcado como transmitido (409). Permissões 383.01 e 383.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'recibo.pdf', conteudo: 'JVBERi0xLjQK (base64)' } } */
    sped.gravarRecibo(req, res);
});

router.get('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Baixa o arquivo do recibo de entrega do SPED Fiscal. 404 sem recibo anexado. Permissão 383.01.` */
    sped.recibo(req, res);
});

router.delete('/:id/recibo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Remove o arquivo do recibo de entrega do SPED Fiscal; o número do recibo continua gravado. Permissões 383.01 e 383.03.` */
    sped.removerRecibo(req, res);
});

module.exports = router;
