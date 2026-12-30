var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var etiquetas = require('../../controllers/geral/etiquetas');

/*
 * Etiquetas do SAX Web (controllers/geral/etiquetas.js, docs/etiquetas/02_fase1_api.md). Permissões conferidas no
 * controller: modelos 085.02/.03/.04 (exportar a configuração 085.01, importar 085.02); geração de pedido/caixa 322.01 ou 017.27, de faturamento 112.01 ou 033.11,
 * de ordem de serviço 017.27, de recebimento 151.01 e da produção (entrada, apontamento e ordem) 400.08.
 */

router.get('/gabaritos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Gabaritos de mídia (rolos térmicos, Correios 106,36 × 138,11, folhas Pimaco Carta e A4; conferir: true = medidas a conferir com a folha física).'
	etiquetas.gabaritos(req, res);
});
router.get('/catalogo/:origem', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Variáveis da origem (PEDIDO, FATURAMENTO, CAIXA, ENDERECO, CLIENTE, PRODUTO, GRADE, SERIE_LOTE, VEICULO, ORDEM_SERVICO, RECEBIMENTO, ENTRADA, APONTAMENTO, ORDEM_PRODUCAO) por grupo, com exemplo; restritas sem permissão vêm com bloqueado e mensagem.'
	etiquetas.catalogo(req, res);
});
router.get('/modelos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'texto, origem (lista), unidade (lista), ativo (S padrão, N, vazio = todos), sistema, padrao=S, filial, codigos, ordem, offset, limit, somente_total=1, layout=1. Só modelos de todas as empresas ou das liberadas.'
	etiquetas.listar(req, res);
});
router.get('/modelos/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Catálogo do filtro avançado da listagem de modelos (campos, operadores, opções e filtros prontos).'
	etiquetas.filtros(req, res);
});
router.get('/modelos/exportar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Arquivo .json com a configuração dos modelos para importar em outra base: ids=1,2,3 ou os filtros da listagem (até 50). Sem código, empresa, padrão, usuários nem datas; imagens embutidas. 085.01.'
	etiquetas.exportar(req, res);
});
router.post('/modelos/importar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Importa o arquivo exportado { arquivo, nome_arquivo, bytes, simular }: simular=true só analisa; sem simular cria modelos novos (nome repetido ganha &quot; (importado)&quot;), nunca sobrescreve. Até 2 MB e 50 modelos. 085.02.'
	etiquetas.importar(req, res);
});
router.get('/modelos/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	etiquetas.ler(req, res);
});
router.post('/modelos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Inclui um modelo { nome, descricao, origem, unidade, gabarito | midia, layout, ajuste_x, ajuste_y, volumes_produto, filial, padrao, ativo }. 085.02; 422 com a lista dos problemas.'
	etiquetas.criar(req, res);
});
router.put('/modelos/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Altera o modelo (085.03). Modelo pronto do sistema: só padrao, ativo, filial e ajuste X/Y.'
	etiquetas.alterar(req, res);
});
router.delete('/modelos/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Exclui o modelo (085.04). 409 se já foi usado em emissões ou é o modelo do parâmetro ao faturar; modelo do sistema não é excluído.'
	etiquetas.excluir(req, res);
});
router.post('/modelos/:id/copiar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Copia o modelo (inclusive os prontos do sistema) com outro nome { nome, filial }. 085.02.'
	etiquetas.copiar(req, res);
});
router.post('/gerar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'PDF das etiquetas { modelo_id | origem, registros: [{ id, copias, volumes, itens: [{ seq, copias, volumes }], caixas: [ids] }], copias, posicao_inicial, extras: { texto1, texto2, texto3 }, setor, incluir_faturadas, simular }. Mala direta (origem CLIENTE): registros com quantidade e dados (3 textos) por cliente, mala_direta: { endereco: PRINCIPAL | COBRANCA | ENTREGA, tipo: CLIENTES | SOCIOS } (com SOCIOS, os ids são os dos sócios) e filial (empresa das variáveis empresa.*); até 2.000 clientes. Mala direta de produtos (origem PRODUTO): uma linha por registro (o mesmo produto pode repetir), com id (produto), copias, quantidade, dados_adicionais, tabela, unidade, lote, referencia e documento: { origem: ORCAMENTO | PEDIDO | FATURAMENTO | LOTE_MONTAGEM, id, item } (tabela, unidade e referência da linha de documento vêm do item), setor (local do produto) e filial; até 2.000 linhas. Mala direta de grades (GRADE) e de séries/lotes (SERIE_LOTE): uma linha por registro, com id (grade ou série/lote), copias, quantidade, dados_adicionais e documento: { origem, id, item }; mala direta de veículos (VEICULO): id do veículo e copias. Ordem de serviço (ORDEM_SERVICO, 017.27), título a receber (RECEBIMENTO, 151.01), entrada e apontamento da operação e ordem de produção (ENTRADA, APONTAMENTO e ORDEM_PRODUCAO, 400.08): id do registro e copias; registro de empresa não liberada ou sem acesso não é encontrado. O modelo do DANFE simplificado marca a nota como impressa. simular=true devolve só a contagem. Cabeçalhos X-Etiquetas-Total, -Paginas, -Geracao, -Avisos.'
	etiquetas.gerar(req, res);
});
router.post('/previa', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'PDF de prévia do layout em edição ou do modelo (modelo_id), com os dados de exemplo ou de um documento (registro); quantidade, posicao_inicial. Não grava histórico.'
	etiquetas.previa(req, res);
});
router.post('/calibracao', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Folha de calibração { modelo_id | gabarito | midia, ajuste_x, ajuste_y }: bordas, cruz e número de cada etiqueta.'
	etiquetas.calibracao(req, res);
});
router.get('/documentos/:origem', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Documentos para a tela de geração: ids=1,2,3, setor (local do produto), incluir_faturadas=S (caixas). Itens, volumes e caixas; ordem de serviço, recebimento, entrada, apontamento e ordem de produção trazem o resumo do registro.'
	etiquetas.documentos(req, res);
});
router.get('/emissoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Histórico das emissões: origem, registros=1,2,3, limit.'
	etiquetas.emissoes(req, res);
});
router.get('/parametros/faturar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Etiquetas']
	// #swagger.description = 'Parâmetro &quot;imprimir etiquetas ao faturar&quot; da empresa (filial): imprimir S/N e o modelo (o do parâmetro ou o padrão de faturamento).'
	etiquetas.parametroFaturar(req, res);
});

module.exports = router;
