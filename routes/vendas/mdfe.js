var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mdfe = require("../../controllers/vendas/mdfe");
var cadastro = require("../../controllers/vendas/mdfe_cadastro");

/* GET MDF-e (consulta) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta de MDF-e, só das empresas liberadas ao usuário. Mais recentes primeiro. Cada linha traz <code>pode_transmitir</code>, <code>pode_consultar_sefaz</code> e <code>pode_damdfe</code>.<br><br>
        <b>Exemplo</b>: <code>GET /mdfe?filial=1&data_inicial=2023-01-01&situacoes=A,E&texto=120</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Emissão a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Emissão até (AAAA-MM-DD).' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Empresa e transação no formato filial-código.', example: '1-33' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Código da série.' } */
    /* #swagger.parameters['cancelada'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: N, P, T, R, A, E, D, C.', example: 'A,E' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número, chave de acesso (com ou sem máscara) ou placa; vale junto com os demais filtros.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /mdfe/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'chave,condutores' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data_emissao&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    mdfe.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da consulta de MDF-e.` */
    mdfe.filtros(req, res);
});

/* GET opções dos filtros rápidos */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas do usuário, séries de MDF-e (modelo 58), transações usadas em MDF-e e situações.` */
    mdfe.opcoes(req, res);
});

/* Cadastro (incluir/alterar): leituras do formulário. Exigem a 033.01 (403 com o caminho). */
router.get('/cadastro/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Listas do cadastro de MDF-e (emitente, transportador, modal, carroceria, rodado, eixos, tipo de carga...), empresas liberadas ao usuário e o vendedor padrão (parâmetro VENDEDOR_PRINC).` */
    cadastro.opcoes(req, res);
});

router.get('/cadastro/empresa/:filial', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transações de MDF-e (tipo H, ativas, liberadas ao vendedor) com as séries modelo 58 de cada uma (numeração, próximo número e dados adicionais), RNTRC e UF/cidade da empresa. ?transacao= mantém a transação já gravada na lista.` */
    cadastro.empresa(req, res);
});

router.get('/cadastro/municipios', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cidades da UF (código IBGE e nome). <code>GET /mdfe/cadastro/municipios?uf=PR</code>` */
    cadastro.municipios(req, res);
});

router.get('/cadastro/documento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `NF-e (faturamento) ou CT-e próprio para referenciar no MDF-e, com chave, valor, peso e produto: mesma matriz/filial da empresa, não cancelado e com chave; 422 com o motivo. <code>?filial=1&tipo=NFE&codigo=123</code>` */
    cadastro.documento(req, res);
});

router.get('/cadastro/veiculo/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Dados do veículo (cadastro de veículos) para a tração e para o reboque, com o proprietário. ?filial= compara o proprietário com a empresa.` */
    cadastro.veiculo(req, res);
});

router.get('/cadastro/condutor/:codigo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Nome e CPF do colaborador escolhido como condutor.` */
    cadastro.condutor(req, res);
});

router.get('/:id/edicao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e no formato do formulário de alteração; <code>editavel</code> diz se ainda pode ser alterado (não transmitido ou rejeitado, sem protocolo).` */
    cadastro.edicao(req, res);
});

/* POST MDF-e */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Inclui o MDF-e (não transmite: use <code>POST /mdfe/:id/transmitir</code>). Numera pela série (automática, sugerida ou informada). No transporte para terceiros (tipo de emitente 1, 3, ou 2 com veículo de terceiro) o CIOT é obrigatório e, com um único documento, também o NCM do produto e o pagamento do frete (parcelas do CT-e com banco e agência). Exige 033.01; 422 com todos os campos a corrigir em <code>erros</code>; 409 com número já usado na série.` */
    cadastro.create(req, res);
});

/* PUT MDF-e */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o MDF-e não transmitido ou rejeitado, sem protocolo (409 nos demais). Empresa e série não mudam. Exige 033.01.` */
    cadastro.update(req, res);
});

/* GET XML do MDF-e */
router.get('/:id/xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo XML guardado do MDF-e (autorizado, encerrado, cancelado ou denegado). ?tipo=cancelamento devolve o XML do cancelamento. Exige 033.20 (403 com o caminho); sem XML guardado, 422.` */
    mdfe.xml(req, res);
});

/* Emissão pelo SysNF */
router.get('/:id/previa_emissao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Confere o MDF-e antes de transmitir pelo SysNF, sem enviar: <code>{ pronto, pendencias (configuração da empresa, situação e cadastro), erros, configuracao, avisos (não impedem), situacao, usa_sysnf, ambiente, numero, serie, corpo }</code>. Só modal rodoviário. Exige 033.20; 404 se a empresa não é liberada ao usuário.` */
    mdfe.previaEmissao(req, res);
});

router.post('/:id/transmitir', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Transmite o MDF-e à SEFAZ pelo SysNF (sem corpo). 200 autorizado: <code>{ situacao: 'A', mensagem, numero, serie, chave_acesso, protocolo, ambiente, xml_gravado }</code>. Erros com <code>{ message, erros, situacao, codigo, chave_acesso }</code>: 422 cadastro incompleto ou rejeitado (situacao R); 409 já transmitido, em andamento, pendente ou empresa não habilitada; 504 sem resposta conclusiva (situacao P: não transmita de novo, use consultar_sefaz). Exige 033.20.` */
    mdfe.transmitir(req, res);
});

router.post('/:id/consultar_sefaz', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta o MDF-e na SEFAZ e atualiza a situação (autorizado, encerrado, cancelado; o pendente que a SEFAZ não conhece volta a rejeitado). Vale também para o transmitido pelo SAX desktop. <code>{ situacao, situacao_sefaz, mensagem, atualizado, chave_acesso, protocolo, cstat, motivo, ambiente }</code>. 422 sem chave de acesso. Exige 033.20.` */
    mdfe.consultarSefaz(req, res);
});

router.get('/:id/damdfe', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `DAMDFE em PDF do MDF-e autorizado, encerrado ou cancelado. O transmitido pelo SAX desktop sai do XML guardado; 404 sem o XML e 409 se não foi autorizado. Exige 033.02 (403 com o caminho).` */
    mdfe.damdfe(req, res);
});

/* GET MDF-e completo */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e com transmissão, transporte, percurso, veículo, reboque, carga, condutores, CIOT, notas referenciadas, seguros e observações, mais <code>pode_transmitir</code>, <code>pode_consultar_sefaz</code> e <code>pode_damdfe</code> (pela situação do MDF-e) e <code>usa_sysnf</code> (a empresa emite MDF-e pelo SysNF).` */
    mdfe.read(req, res);
});

/* DELETE MDF-e */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários MDF-e (códigos separados por vírgula), tudo ou nada: só não transmitidos ou rejeitados e sem protocolo na SEFAZ; os demais respondem 409 com a lista em <code>bloqueados</code>. Apaga junto condutores, CIOT, notas, trajeto, seguros e XML. Exige 033.04 e 033.09.` */
    mdfe.delete(req, res);
});

module.exports = router;
