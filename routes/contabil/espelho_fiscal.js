var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var espelho = require("../../controllers/contabil/espelho_fiscal");

/* GET notas do espelho */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista as notas do espelho fiscal (cópia das notas do faturamento que o SPED Fiscal lê) das empresas liberadas ao usuário, com série, modelo, participante, transação, valores, situação e a comparação com o faturamento (I igual, D diferente, X excluída do faturamento).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_espelho_fiscal?filial=1&mes=2026-08&faturamento=DX</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número da nota, chave de acesso (44 dígitos), data (dd/mm/aaaa) ou palavras do nome/documento do participante.', example: 'transportes' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês da data de entrada/saída (AAAA-MM). Ou data_inicial e data_final (AAAA-MM-DD).', example: '2026-08' } */
    /* #swagger.parameters['ent_sai'] = { in: 'query', type: 'string', description: 'E = entradas; S = saídas (pela transação).', example: 'E' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'N = normais; C = canceladas.' } */
    /* #swagger.parameters['faturamento'] = { in: 'query', type: 'string', description: 'I = iguais ao faturamento; D = diferentes; X = excluídas do faturamento; DX = diferentes ou excluídas.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_espelho_fiscal/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/contabil_espelho_fiscal).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total.' } */
    espelho.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:codigo) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado do espelho fiscal.` */
    espelho.filtros(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, o mês que a tela abre (o anterior) e as permissões do usuário nas ações (sincronizar, recuperação de ST, excluir nota/período, atualizar do faturamento).` */
    espelho.opcoes(req, res);
});

/* GET situação do mês */
router.get('/situacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Situação do espelho no período: notas no espelho, notas e CT-e do faturamento ainda fora dele, notas diferentes ou excluídas do faturamento e os meses com SPED Fiscal já gerado. estado: sincronizado, pendente, diferente, nao_sincronizado ou sem_notas.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_espelho_fiscal/situacao?filiais=1,2&mes=2026-08</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas (códigos separados por vírgula).', example: '1,2' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM). Ou data_inicial e data_final.', example: '2026-08' } */
    espelho.situacao(req, res);
});

/* GET auditoria do mês */
router.get('/auditoria', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Auditoria das notas do espelho no período: totais da nota diferentes da soma dos itens (produtos, base e valor do ICMS, IPI), situação diferente do faturamento, chave de acesso inválida (NF-e, CT-e, NFC-e), CFOP incompatível com entrada/saída, CST incompatível com o regime da empresa (saídas) e nota sem itens. Devolve a contagem por regra e as notas (até 1.000) com os problemas.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_espelho_fiscal/auditoria?filiais=1,2&mes=2026-08</code>` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas (códigos separados por vírgula).', example: '1,2' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM). Ou data_inicial e data_final.', example: '2026-08' } */
    /* #swagger.parameters['regras'] = { in: 'query', type: 'string', description: 'Regras a conferir, separadas por vírgula: totais, situacao, chave, cfop, cst, sem_itens. Padrão: todas.' } */
    espelho.auditoria(req, res);
});

/* GET notas pendentes */
router.get('/pendentes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas do faturamento do período que entram no espelho (série que gera livro fiscal, sem erro de gravação, com número) e ainda não estão nele, e a quantidade de CT-e na mesma situação.` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas.', example: '1' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM).', example: '2026-08' } */
    espelho.pendentes(req, res);
});

/* GET diferenças com o faturamento */
router.get('/diferencas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Notas do espelho do período que não existem mais no faturamento ou cujo cabeçalho (datas, número, transação, chave, situação, totais e impostos) ou itens (quantidade, total e ICMS) mudaram depois da sincronização, campo a campo.` */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas.', example: '1' } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', description: 'Mês (AAAA-MM).', example: '2026-08' } */
    espelho.diferencas(req, res);
});

/* POST sincronizar */
router.post('/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Copia para o espelho as notas pendentes do período (só as que ainda não estão nele, com os itens, tributos e serviços) e os CT-e, numa transação. Com <code>codigos</code>, só essas notas pendentes. Com a permissão 381.02, inclui na recuperação de ST as compras com ST até o fim do período. Permissão 381.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filiais: [1, 2], mes: '2026-08', codigos: [] } } */
    espelho.sincronizar(req, res);
});

/* POST atualizar do faturamento */
router.post('/atualizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Copia de novo do faturamento as notas escolhidas (com os itens); a que não existe mais no faturamento sai do espelho. Se o mês já tem SPED Fiscal gerado, responde 409 (tipo sped_gerado) até vir <code>confirmar_sped: true</code>. Permissão 382.05.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [33904], confirmar_sped: false } } */
    espelho.atualizar(req, res);
});

/* POST recalcular */
router.post('/recalcular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Recalcula os impostos das notas do espelho pelo serviço único de tributação (as mesmas regras do faturamento). Sem gravar: devolve, por nota, os totais e os itens que mudam (atual × recalculado). Com gravar: regrava itens, tributos e totais (permissão 382.04), uma transação por nota, com log. Ficam de fora: canceladas, NF-e própria autorizada, complemento e transação sem tributação. Mês com SPED Fiscal gerado: 409 até confirmar_sped. Até 200 notas por vez.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [33076, 33077], gravar: false, confirmar_sped: false } } */
    espelho.recalcular(req, res);
});

/* DELETE notas escolhidas */
router.delete('/notas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui do espelho as notas escolhidas (tudo ou nada), com os itens e a recuperação de ST gerada pelo SPED ainda não usada. 409 (sped_gerado) se o mês já tem SPED, até vir <code>confirmar_sped: true</code>. Permissão 382.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigos: [33904], confirmar_sped: false } } */
    espelho.excluir(req, res);
});

/* DELETE período */
router.delete('/periodo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui do espelho todas as notas e CT-e do período nas empresas escolhidas, numa transação. 409 (sped_gerado) se o mês já tem SPED, até vir <code>confirmar_sped: true</code>. Permissão 382.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filiais: [1], mes: '2026-08', confirmar_sped: false } } */
    espelho.excluirPeriodo(req, res);
});

/* GET nota do espelho */
router.get('/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Nota do espelho com a comparação campo a campo com o faturamento e os tributos da nota e dos itens. 404 se a nota não está no espelho ou é de empresa não liberada.` */
    espelho.read(req, res);
});

/* PUT corrigir a nota */
router.put('/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Corrige uma nota do espelho fiscal (permissão 033.35). Nas entradas: chave de acesso, transação e data de entrada. Nos itens: CFOP, CST do ICMS (a origem não muda), CST do IPI/PIS/COFINS, alíquotas, bases e valores do ICMS, ICMS-ST, IPI, PIS e COFINS e os créditos. NF-e própria autorizada: só PIS/COFINS e créditos. Nota cancelada: 422. Os totais dos impostos alterados são refeitos pela soma dos itens; o total da nota acompanha a diferença do IPI e do ICMS-ST. Mês com SPED Fiscal gerado: 409 até confirmar_sped. Registra o log campo a campo.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nota: { chave: '41260850271989000146550010000123451000007628', transacao: 12, data_saida_entrada: '2026-08-28' }, itens: [{ item: 1, cfop: '1.102', cst: '000', aliq_icms: 12, base_icms: 100, valor_icms: 12, creditar_icms: 'S' }], confirmar_sped: false } } */
    espelho.corrigir(req, res);
});

module.exports = router;
