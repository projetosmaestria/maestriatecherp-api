const express = require('express');
const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");
const { exigir } = require('../../middlewares/permissao_ppcp');
const ordensProducao = require("../../controllers/ppcp/ordens_producao");
const consulta = require("../../controllers/ppcp/ordens_producao_consulta");
const planilha = require("../../controllers/ppcp/ordens_producao_planilha");
const acoes = require("../../controllers/ppcp/ordens_producao_acoes");
const tagOp = require("../../controllers/ppcp/ordens_producao_tag");
const filtros = require("../../controllers/ppcp/ordens_producao_filtros");
const cadastro = require("../../controllers/ppcp/ordens_producao_cadastro");
const imagens = require("../../controllers/ppcp/ordens_producao_imagens");

// GET ordens de produção (lista simples usada por outras telas)
router.get('/', verificarjwt, (req, res) => {
    ordensProducao.index(req, res);
});

// Tela PPCP > Ordens de produção: listagem com filtros, filtro avançado e colunas escolhidas (424.01)
// Também com 1038.01 e 052.01: a busca de OP do Ajuste de empenho e a do Relatório de transferências usam esta lista
// (consulta de modal de busca não é bloqueada)
router.get('/lista', verificarjwt, exigir(['424.01', '1038.01', '052.01']), consulta.lista);
// Exportar > Planilha diária de controle (relatorioPlanilhaDiariaPCP do desktop)
router.get('/planilha_diaria', verificarjwt, exigir('424.04'), planilha.planilhaDiaria);
router.get('/filtros', verificarjwt, exigir('424.01'), filtros.catalogo);

// Formulário da OP (criar, editar, duplicar), pelo serviço único services/ppcp/ordem_producao.js (rotas fixas antes de /:id)
router.get('/preparar', verificarjwt, cadastro.exigirCriarOuAlterar, cadastro.preparar);
router.get('/busca_pedidos', verificarjwt, cadastro.exigirCriarOuAlterar, cadastro.buscaPedidos);
router.get('/busca_etapas', verificarjwt, cadastro.exigirCriarOuAlterar, cadastro.buscaEtapas);
router.get('/componentes_info', verificarjwt, cadastro.exigirCriarOuAlterar, cadastro.componentesInfo);
router.get('/busca_caracteristicas', verificarjwt, cadastro.exigirCriarOuAlterar, (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Características cadastradas, para incluir na ordem de produção (texto, limit, offset). Exige 424.02 ou 424.03.' */
    imagens.buscaCaracteristicas(req, res);
});
router.get('/:id/edicao', verificarjwt, cadastro.exigirCriarOuAlterar, cadastro.edicao);

// Tag RFID da OP (producoes.TAG): consulta pela tag lida e vínculo (a rota fixa vem antes de /:id)
router.get('/tag/:hex', verificarjwt, exigir('424.01'), tagOp.consultar);
router.put('/:id/tag', verificarjwt, exigir('424.03'), tagOp.vincular);

// Prévia, visualização e consultas do "Mais ações"
router.get('/:id/resumo', verificarjwt, exigir('424.01'), consulta.resumo);
router.get('/:id/operacoes', verificarjwt, exigir('424.01'), consulta.operacoes);
router.get('/:id/componentes', verificarjwt, exigir('424.01'), consulta.componentes);
router.get('/:id/apontamentos', verificarjwt, exigir('424.01'), consulta.apontamentos);
router.get('/:id/pedidos', verificarjwt, exigir('424.01'), consulta.pedidos);

// Características e imagens da ordem (as características gravam com a ordem; as imagens, na hora)
router.get('/:id/caracteristicas', verificarjwt, exigir('424.01'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Características da ordem de produção: caracteristica, descricao, unidade, tipo (NUMERO ou TEXTO) e valor. Exige 424.01.' */
    imagens.caracteristicas(req, res);
});
router.get('/:id/imagens', verificarjwt, exigir('424.01'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Relação das imagens da ordem de produção (codigo, seq, descricao, tipo JPG ou PDF, tamanho), sem o conteúdo. Exige 424.01.' */
    imagens.listar(req, res);
});
router.get('/:id/imagens/:foto', verificarjwt, exigir('424.01'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Conteúdo de uma imagem da ordem (JPG ou PDF). <code>?largura=</code> devolve a miniatura da imagem. Exige 424.01.' */
    imagens.abrir(req, res);
});
router.post('/:id/imagens', verificarjwt, exigir(['424.03', '424.02']), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.consumes = ['multipart/form-data']
       #swagger.description = 'Inclui uma imagem na ordem (campos foto e descricao): JPG, PNG (gravada como JPG) ou PDF, até 5 MB e 10 por ordem. 409 em ordem encerrada ou arquivo repetido. Exige 424.03; com 424.02, só na ordem que o próprio usuário criou na última hora.' */
    imagens.incluir(req, res);
});
router.put('/:id/imagens/:foto', verificarjwt, exigir('424.03'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Altera a descrição de uma imagem da ordem ({ descricao }, até 50 caracteres). Exige 424.03.' */
    imagens.alterar(req, res);
});
router.delete('/:id/imagens/:foto', verificarjwt, exigir('424.03'), (req, res) => {
    /* #swagger.tags = ['PPCP']
       #swagger.description = 'Remove uma imagem da ordem e renumera as demais. 409 em ordem encerrada. Exige 424.03.' */
    imagens.remover(req, res);
});
router.get('/:id/ordem_servico', verificarjwt, exigir('424.01'), consulta.ordemServico);
router.get('/:id/albuns', verificarjwt, exigir('424.01'), consulta.albuns);
router.get('/:id/encerramento', verificarjwt, exigir('424.06'), (req, res) => {
    /* #swagger.tags = ['PPCP'] */
    /* #swagger.description = 'Prévia do encerramento da ordem de produção: entrada do produto acabado, custo previsto, componentes (com o custo de cada um no empenho) e as perdas do ajuste de empenho com produto destino (perdas_destino), que entram no estoque do destino, no setor do produto acabado e sem valor. perdas_problemas lista o que impede encerrar (destino sem cadastro, ou que controla lote e está sem lote). Permissão 424.06.' */
    require('../../controllers/ppcp/ordens_producao_encerramento').previaHttp(req, res);
});

// Encerramento parcial (424.08) e estorno do último encerramento parcial (424.09): services/ppcp/encerramento_parcial.js
router.get('/:id/encerramento_parcial', verificarjwt, exigir('424.08'), (req, res) => {
	/* #swagger.summary = 'Encerramento parcial da ordem de produção: apontamentos da última operação que vão entrar no estoque, setor e custo' */
	acoes.parcialPrevia(req, res);
});
router.post('/:id/encerramento_parcial', verificarjwt, exigir('424.08'), (req, res) => {
	/* #swagger.summary = 'Encerra parcialmente a ordem de produção: entrada do produto acabado já apontado, sem baixar os componentes'
	   #swagger.parameters['body'] = { in: 'body', schema: { setor_acabado: 1, apontamentos: [10], lotes: [{ apontamento: 10, lotes: [{ lote: 'L1', validade: '2027-12-31', quantidade: 5 }] }] } }
	   #swagger.responses[409] = { description: 'Ordem encerrada, sem produção a encerrar, já completa (encerrar_ordem) ou em balanço' }
	   #swagger.responses[422] = { description: 'Falta o setor ou os lotes (lotes_necessarios)' } */
	acoes.parcialEncerrar(req, res);
});
router.get('/:id/encerramento_parcial/estorno', verificarjwt, exigir('424.09'), (req, res) => {
	/* #swagger.summary = 'Último encerramento parcial da ordem de produção (o que o estorno desfaz)' */
	acoes.parcialEstornoPrevia(req, res);
});
router.post('/:id/encerramento_parcial/estorno', verificarjwt, exigir('424.09'), (req, res) => {
	/* #swagger.summary = 'Estorna o último encerramento parcial da ordem de produção'
	   #swagger.parameters['body'] = { in: 'body', schema: { apontamento: 10 } }
	   #swagger.responses[409] = { description: 'Ordem encerrada, sem encerramento parcial, com lotes gravados pelo SAX desktop ou em balanço' }
	   #swagger.responses[422] = { description: 'Estoque insuficiente no setor ou no lote' } */
	acoes.parcialEstornar(req, res);
});

// PPCP > Ajuste de empenho (1038): empenho da OP sem encerrar, pelo serviço único services/ppcp/ajuste_empenho.js
const empenho = require("../../controllers/ppcp/ajuste_empenho");
router.get('/:id/empenho', verificarjwt, exigir('1038.01'), empenho.ler);
router.get('/:id/empenho/historico', verificarjwt, exigir('1038.01'), empenho.historico);
router.get('/:id/empenho/componentes/:item/lotes', verificarjwt, exigir('1038.01'), empenho.lotes);
router.put('/:id/empenho', verificarjwt, exigir('1038.02'), empenho.gravar);
router.post('/:id/empenho/componentes', verificarjwt, exigir('1038.03'), empenho.incluirComponente);
router.put('/:id/empenho/componentes/:item', verificarjwt, exigir('1038.03'), empenho.trocarComponente);
router.delete('/:id/empenho/componentes/:item', verificarjwt, exigir('1038.03'), empenho.excluirComponente);
router.post('/:id/empenho/perdas', verificarjwt, exigir('1038.04'), empenho.registrarPerda);
router.delete('/:id/empenho/perdas/:item', verificarjwt, exigir('1038.04'), empenho.removerPerda);
// Separar estoque (424.05): reserva dos lotes/séries dos componentes da ordem aberta (services/ppcp/separacao_estoque.js)
const separacao = require("../../controllers/ppcp/separacao_estoque");
router.get('/:id/separacao', verificarjwt, exigir('424.05'), (req, res) => {
    // #swagger.tags = ['PPCP']
    // #swagger.description = 'Componentes da ordem aberta que controlam lote/série, com o previsto, o setor do empenho (setor_liberado = o usuário tem acesso) e os lotes já separados. 409 se a ordem está encerrada. Permissão 424.05.'
    separacao.ler(req, res);
});
router.put('/:id/separacao', verificarjwt, exigir('424.05'), (req, res) => {
    // #swagger.tags = ['PPCP']
    // #swagger.description = 'Grava a separação dos componentes enviados (lista de lotes vazia retira a do componente; os não enviados ficam como estão). Reserva os lotes: eles deixam de estar disponíveis para outras ordens e para a separação de pedidos; o estoque não muda. Tudo ou nada: 422 com os problemas (sem saldo disponível, acima do previsto, setor sem acesso) e 409 com a ordem encerrada. Permissão 424.05.'
    /* #swagger.parameters['body'] = { in: 'body', schema: { componentes: [{ item: 1, produto: 222, lotes: [{ lote_serie_id: 2, quantidade: 1 }] }] } } */
    separacao.gravar(req, res);
});
router.delete('/:id/separacao', verificarjwt, exigir('424.05'), (req, res) => {
    // #swagger.tags = ['PPCP']
    // #swagger.description = 'Retira toda a separação de estoque da ordem aberta (os lotes voltam a ficar disponíveis). 409 se a ordem está encerrada ou não tem separação. Permissão 424.05.'
    separacao.limpar(req, res);
});
router.get('/:id/relatorio',verificarjwt, exigir('424.04'), acoes.relatorio);
router.get('/:id/etiquetas', verificarjwt, exigir('400.08'), acoes.etiquetasInfo);
router.post('/:id/etiquetas', verificarjwt, exigir('400.08'), acoes.etiquetasRegistrar);

// GET ordem de produção por ID
router.get('/:id', verificarjwt, (req, res) => {
    ordensProducao.read(req, res);
});

// POST encerrar ordem de produção (baixa de estoque dos componentes + situação = Encerrada)
router.post('/:id/encerrar', verificarjwt, exigir('424.06'), (req, res) => {
    ordensProducao.encerrar(req, res);
});

// POST estornar o encerramento (reabre a OP e desfaz o movimento de estoque do encerramento)
router.post('/:id/estornar', verificarjwt, exigir('424.07'), acoes.estornar);

// POST nova OP com o saldo que faltou produzir (depois do encerramento), como o desktop
router.post('/:id/saldo', verificarjwt, exigir('424.02'), acoes.criarSaldo);

// PUT altera a OP pelo serviço único (validação 422, conflitos 409, auditoria); substitui o update genérico
router.put('/:id', verificarjwt, exigir('424.03'), cadastro.alterar);

// POST cria a OP pelo serviço único (o mesmo do Gerador de OPs e da OP com o saldo); substitui o create genérico
router.post('/', verificarjwt, exigir('424.02'), cadastro.criar);

// DELETE ordens de produção sem uso (tudo ou nada; motivo obrigatório)
router.delete('/:id', verificarjwt, exigir('424.11'), acoes.excluir);

module.exports = router;
