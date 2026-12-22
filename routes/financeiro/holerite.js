var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var holerite = require("../../controllers/financeiro/holerite");

/*
 * Financeiro > Gestão de pessoal > Holerites (SAX desktop: TFRM_ConsultaHolerite; permissão 138).
 * As rotas fixas (filtros, opcoes, funcionario, irrf, lote, importacao) vêm antes de /:id.
 */

/* GET holerites */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os holerites com o funcionário, os valores e o pagamento gerado (título a pagar, plano, centro de custo, tipo, vencimento e pagamento). <code>resumo</code> traz as quantidades por situação (todos, sem pagamento, com pagamento, pagos) e as somas do líquido, dos vencimentos e dos descontos do que atende. Exige a permissão 138.01.<br><br>
        <b>Exemplo</b>: <code>GET /holerite?competencia=06/2026&situacao=SEM_PAGAMENTO</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras do funcionário, da observação, do fornecedor ou do plano do título; uma palavra também acha pelo código do holerite, do funcionário ou do título, pela competência e pelo CPF.', example: 'maria' } */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Competência mm/aaaa.', example: '06/2026' } */
    /* #swagger.parameters['funcionario'] = { in: 'query', type: 'string', description: 'Código do funcionário (colaborador).' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'TODOS, SEM_PAGAMENTO, COM_PAGAMENTO ou PAGOS.', example: 'SEM_PAGAMENTO' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /holerite/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (as calculadas voltam como col_<chave>).', example: 'itens' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos (até 20.000).', example: 100 } */
    /* #swagger.parameters['com_itens'] = { in: 'query', type: 'string', description: '1 para trazer os vencimentos/descontos de cada holerite (<code>itens</code>), como no relatório.', example: '1' } */
    holerite.listar(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado dos holerites.` */
    holerite.filtros(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Permissões do usuário (novo, alterar, excluir, gerar, estornar, importacao) com os avisos, as situações e, para o pagamento, as empresas liberadas, as séries de cada empresa e os tipos de pagamento ativos.` */
    holerite.opcoes(req, res);
});

/* GET funcionário */
router.get('/funcionario/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Funcionário para o cadastro do holerite: nome, salário (remuneração 1), CPF (<code>cpf_valido</code>) e o cadastro de fornecedor com o mesmo CPF, para onde vai o pagamento.` */
    holerite.funcionario(req, res);
});

/* GET cálculo do IRRF */
router.get('/irrf', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `IRRF da base pela tabela progressiva vigente no ano inteiro da competência (Tabelas do IRPF): faixa, alíquota, dedução e valor. Sem tabela, valor 0 e <code>aviso</code>.<br><br>
        <b>Exemplo</b>: <code>GET /holerite/irrf?competencia=06/2026&base=5000</code>` */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', example: '06/2026' } */
    /* #swagger.parameters['base'] = { in: 'query', type: 'number', example: 5000 } */
    holerite.irrf(req, res);
});

/* GET holerites do lote */
router.get('/lote', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Holerites da competência ainda sem pagamento, com o fornecedor de cada funcionário pelo CPF e se pode gerar (<code>pode_gerar</code>/<code>motivo</code>). Com projeto, só os colaboradores interessados nele. Exige a permissão 138.07.` */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', example: '06/2026' } */
    /* #swagger.parameters['projeto'] = { in: 'query', type: 'string', description: 'Código do projeto (opcional).' } */
    holerite.lote(req, res);
});

/* POST gerar o lote */
router.post('/lote', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera um título a pagar em aberto para cada holerite escolhido (fornecedor pelo CPF do funcionário, documento mmaaaa/fornecedor, parcela 1, o usuário como comprador) e liga o holerite a ele. Tudo ou nada: holerite sem fornecedor, sem valor, já pago ou de outra competência recusa o lote (422 com <code>erros</code>). Exige a permissão 138.07.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { competencia: '06/2026', holerites: [101, 102], empresa: 1, serie: 0, plano: 45, centro: 3, tipo_pagamento: 2, vencimento: '2026-07-05' } } */
    holerite.gerarLote(req, res);
});

/* GET opções da importação */
router.get('/importacao/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Sistemas de folha que têm layout de importação (Domínio, Pholha e Questor) e o aviso de permissão para substituir holerites. Exige a permissão 138.02.` */
    holerite.opcoesImportacao(req, res);
});

/* POST prévia da importação */
router.post('/importacao/previa', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lê o arquivo da folha e devolve, sem gravar, cada funcionário com os vencimentos/descontos, o colaborador achado (CPF exato no Pholha e no Questor; registro, CTPS e série no Domínio), a situação (<code>importa</code>, <code>substitui</code>, <code>desmarcado</code> ou <code>fora</code>, com o motivo), os códigos da folha sem ligação com o SAX e a <code>conferencia</code> que a gravação exige. No Pholha e no Questor a competência é a do arquivo. <code>funcionarios</code> liga o número do funcionário no arquivo ao código do colaborador. Exige a permissão 138.02 (e a 138.04 com <code>existentes: "substituir"</code>).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { sistema: 1, competencia: '06/2026', decimo: false, existentes: 'pular', arquivo: { nome: 'folha.xls', conteudo: '<base64>' }, desmarcados: [3], funcionarios: { '4': 27 } } } */
    holerite.analisarImportacao(req, res);
});

/* POST importar */
router.post('/importacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Importa os holerites do arquivo da folha, tudo ou nada: mesmo corpo da prévia mais a <code>conferencia</code> devolvida por ela. Se algo mudou desde a prévia, 409 com <code>refazer_previa</code>. Código da folha sem ligação com o SAX recusa a importação (422). Holerite digitado à mão ou com pagamento gerado nunca é substituído. Exige a permissão 138.02 (e a 138.04 com <code>existentes: "substituir"</code>).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { sistema: 1, competencia: '06/2026', decimo: false, existentes: 'pular', arquivo: { nome: 'folha.xls', conteudo: '<base64>' }, desmarcados: [], funcionarios: {}, conferencia: '<da prévia>' } } */
    holerite.importar(req, res);
});

/* GET holerite */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Holerite com os vencimentos/descontos (<code>itens</code>) e o pagamento gerado. Exige a permissão 138.01.` */
    holerite.ler(req, res);
});

/* POST holerite */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um holerite. Funcionário e competência obrigatórios; cada item com um vencimento/desconto e só o valor do tipo dele. Os totais são recalculados: soma dos itens e, com <code>somar_salario_base</code>, o salário nos vencimentos e INSS + IRRF + FGTS nos descontos (como o desktop). Líquido negativo é recusado. Exige a permissão 138.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { funcionario: 12, competencia: '06/2026', salario_base: 3000, inss: 280, fgts: 240, fgts_mes: 240, base_irrf: 2720, valor_irrf: 0, faixa_irrf: 1, somar_salario_base: true, observacao: '', itens: [{ evento: 5, vencimento: 150, desconto: 0 }] } } */
    holerite.incluir(req, res);
});

/* PUT holerite */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o holerite e regrava os vencimentos/descontos. Holerite com pagamento gerado não muda (409: estorne o pagamento antes). Exige a permissão 138.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { funcionario: 12, competencia: '06/2026', salario_base: 3000, itens: [] } } */
    holerite.alterar(req, res);
});

/* DELETE holerite */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui o holerite com os itens. Com título gerado pago, com lançamento ou em remessa: 409. Com título em aberto: 409 com <code>requer_confirmacao</code> até vir <code>confirmar=1</code>, e então o título é excluído junto. Exige a permissão 138.04.` */
    /* #swagger.parameters['confirmar'] = { in: 'query', type: 'string', example: '1' } */
    holerite.excluir(req, res);
});

/* GET sugestões do pagamento */
router.get('/:id/pagamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Sugestões para gerar o pagamento do holerite: fornecedor com o CPF do funcionário, documento, histórico, vencimento (hoje) e valor (líquido). Exige a permissão 138.07.` */
    holerite.prepararPagamento(req, res);
});

/* POST gerar o pagamento */
router.post('/:id/pagamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Gera o título a pagar em aberto do holerite (valor líquido, competência do holerite) e liga o holerite a ele. Empresa liberada ao usuário, plano analítico e tipo de pagamento ativo. Exige a permissão 138.07.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { empresa: 1, serie: 0, fornecedor: 88, plano: 45, centro: 3, tipo_pagamento: 2, documento: '062026/88', vencimento: '2026-07-05', historico: '' } } */
    holerite.gerarPagamento(req, res);
});

/* DELETE estornar o pagamento */
router.delete('/:id/pagamento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna o pagamento: exclui o título ainda em aberto (mesma exclusão do Contas a pagar; pago, com lançamento ou em remessa: 409) e solta o holerite. Exige a permissão 138.08.` */
    holerite.estornarPagamento(req, res);
});

/* GET impressão do holerite */
router.get('/:id/impressao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Recibo de pagamento do holerite pronto para o PDF, com o texto configurado na empresa (Parâmetros > Configuração do holerite) ou, sem ele, com o texto sugerido: <code>forma</code> H (HTML) ou M (texto) e <code>texto</code>. Exige a permissão 138.01.` */
    /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, description: 'Empresa do recibo (liberada ao usuário).', example: 1 } */
    holerite.impressao(req, res);
});

/* GET importação da planilha */
router.get('/:id/importacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Quantos holerites vieram da mesma importação de planilha deste (observação "Importação da Planilha ...") e quais já geraram pagamento. Exige a permissão 138.04.` */
    holerite.previaImportacao(req, res);
});

/* DELETE estornar a importação */
router.delete('/:id/importacao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro - Holerites'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estorna a importação da planilha: exclui todos os holerites dela com os itens, tudo ou nada (409 se algum já gerou pagamento). Exige a permissão 138.04.` */
    holerite.estornarImportacao(req, res);
});

module.exports = router;
