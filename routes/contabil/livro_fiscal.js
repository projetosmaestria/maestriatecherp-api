var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var livroFiscal = require("../../controllers/contabil/livro_fiscal");

/* GET opções dos filtros */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, situações da NF-e/NFS-e, agrupamentos e o período inicial (mês anterior) do livro fiscal. Com <code>livro=E</code> exige 069.01; com <code>livro=S</code>, 097.01; sem o livro, qualquer permissão do livro fiscal (403).` */
    /* #swagger.parameters['livro'] = { in: 'query', type: 'string', description: 'E (entradas) ou S (saídas).', example: 'S' } */
    livroFiscal.opcoes(req, res);
});

/* GET séries da empresa que geram livro fiscal */
router.get('/series', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Séries da empresa marcadas para gerar livro fiscal. Exige 069.01 ou 097.01 (403); 422 se a empresa não existir ou não estiver liberada.` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    livroFiscal.series(req, res);
});

/* GET modelos do termo disponíveis na empresa */
router.get('/termo/modelos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Modelos de documento do tipo "Termo de abertura/encerramento do livro fiscal" que o usuário pode usar na empresa (ativos e liberados a ele), o padrão primeiro. Exige 067.01 (403).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    livroFiscal.termoModelos(req, res);
});

/* GET termo de abertura/encerramento pronto */
router.get('/termo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Termo de abertura ou de encerramento do livro de entradas ou de saídas (SAX desktop: Termo de Abertura/Encerramento): HTML completo para gerar o PDF. O texto é o modelo escolhido (<code>documento</code>) ou o padrão do tipo na empresa (Parâmetros > Modelos de documentos); sem modelo, o texto que a empresa tinha no SAX desktop; sem ele, o texto padrão (<code>origem</code>: web, desktop ou padrao). Exige 067.01 (403); 422 com os problemas dos valores; 404 se o modelo escolhido não estiver liberado.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_livro_fiscal/termo?filial=1&livro=E&tipo=A&numero=12&folhas=500&modelo=1</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['livro'] = { in: 'query', type: 'string', description: 'E (entradas) ou S (saídas).', example: 'E' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'A (abertura) ou E (encerramento).', example: 'A' } */
    /* #swagger.parameters['numero'] = { in: 'query', type: 'integer', description: 'Número do livro (1 a 999999).', example: 12 } */
    /* #swagger.parameters['folhas'] = { in: 'query', type: 'integer', description: 'Quantidade de folhas (1 a 99999).', example: 500 } */
    /* #swagger.parameters['modelo'] = { in: 'query', type: 'string', description: 'Modelo do livro (até 20 caracteres).', example: '1' } */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Data do termo (AAAA-MM-DD); padrão: hoje.', example: '2026-12-01' } */
    /* #swagger.parameters['documento'] = { in: 'query', type: 'string', description: 'Código do modelo de documento escolhido (opcional).' } */
    livroFiscal.termo(req, res);
});

/* GET livro de entradas (E) ou de saídas (S) */
router.get('/livro/:livro', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Livro registro de entradas (E, exige 069.01) ou de saídas (S, exige 097.01) do período (SAX desktop: Livro fiscal > Registros de entrada/saída). Notas da empresa de série que gera livro fiscal, pela data de entrada/saída, uma linha por CFOP + CST + alíquota dos itens (serviços com o ISS à parte; CT-e, complemento e nota sem itens com os valores da nota), com valor contábil (total − desconto + frete + seguro + outras despesas + IPI + ICMS ST + FCP ST), base e ICMS, outras, ST, IPI, PIS, COFINS, FCP e ISS. Devolve os totais, as canceladas à parte (quando pedidas), os subtotais do agrupamento, os resumos por CFOP, por CST + CFOP + alíquota e por UF, as notas cujos itens não fecham com o total (<code>divergentes</code>) e as linhas paginadas (<code>todos=1</code> devolve todas). 422 com os problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_livro_fiscal/livro/S?filial=1&inicio=2026-11-01&fim=2026-11-30&situacoes=A,N&agrupar=cfop&limit=50</code>` */
    /* #swagger.parameters['livro'] = { in: 'path', type: 'string', description: 'E (entradas) ou S (saídas).', example: 'S' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data inicial (AAAA-MM-DD).', example: '2026-11-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data final (AAAA-MM-DD); até 366 dias.', example: '2026-11-30' } */
    /* #swagger.parameters['numero'] = { in: 'query', type: 'integer', description: 'Número do livro (só vai no cabeçalho).', example: 12 } */
    /* #swagger.parameters['cfop'] = { in: 'query', type: 'string', description: 'Só as linhas deste CFOP.', example: '5.102' } */
    /* #swagger.parameters['series'] = { in: 'query', type: 'string', description: 'Códigos das séries, separados por vírgula (vazio = todas).', example: '3,5' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'A (autorizadas), N (não transmitidas), D (denegadas), R (rejeitadas), C (canceladas); padrão A,N.', example: 'A,N' } */
    /* #swagger.parameters['suprimir'] = { in: 'query', type: 'string', description: 'S zera a base e o ICMS dos CFOP 1.403 e 2.403.', example: 'N' } */
    /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'nenhum, data, uf, cfop ou natureza.', example: 'cfop' } */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'espelho (padrão: o espelho fiscal, o que o SPED Fiscal lê; a resposta traz em espelho as notas do faturamento ainda fora dele) ou notas (as notas do faturamento).', example: 'espelho' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por número da nota, cliente/fornecedor, CFOP ou natureza.' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 1000.', example: 50 } */
    /* #swagger.parameters['todos'] = { in: 'query', type: 'string', description: '1 devolve todas as linhas (exportação).' } */
    livroFiscal.livro(req, res);
});

module.exports = router;
