var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var parametros = require('../../controllers/geral/parametros_api');

/* Parâmetros > Parâmetros da API (470 - API SAX) — uFrmConsultaParametroAPISAX.pas e uFrmParametrosAPISAX.pas do desktop. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Catálogo da tela: <b>recursos</b> (grupos com prefixo e rótulo), <b>metodos</b>, <b>situacoes</b> de pedido, <b>identificacoes</b> de produto, opções da fila (<b>pedido_fila</b>, <b>produto_fila</b>), <b>listas</b>, <b>limites</b> e <b>empresas</b>. Exige 470.01.' */
	parametros.opcoes(req, res);
});

router.get('/faturamento/:empresa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Opções do faturamento de pedido de compra da empresa: <b>compra</b> (transações de entrada tipo C) e <b>venda</b> (saída tipo V), ativas, cada uma com { codigo, nome, plano, setor, series }, e os <b>setores</b> da empresa. Exige 470.01.' */
	parametros.faturamento(req, res);
});

router.get('/token', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Gera um token novo (25 letras/números + "." + 25), sem gravar. Exige 470.01.' */
	parametros.token(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Parâmetros da API. Responde <code>{ total, data: [{ id, descricao, token (mascarado), usuario, ativo, fila_ativa, fila_integracao }] }</code>. Exige 470.01.' */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, parte da descrição ou do usuário, ou o token completo.' } */
	/* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N (vazio: todos).' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 100.' } */
	parametros.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Um parâmetro: dados, token completo, <b>tem_senha</b> (a senha não é devolvida), <b>permissoes</b> { PREFIXO: { GET, POST, PUT, DELETE } }, <b>permitir</b>, <b>listas</b> (códigos) e <b>itens</b> (com nomes) e <b>faturamento</b>. Exige 470.01.' */
	parametros.ver(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Inclui um parâmetro (token vazio: gera um). Corpo: ver PUT. Exige 470.02.' */
	parametros.novo(req, res);
});

router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Altera o parâmetro. Corpo: <code>{ descricao, token, ativo: "S"|"N", usuario, senha (vazia mantém a atual), limpar_senha, fila_ativa, pedido_fila, produto_fila, atualizar_cliente, identificacao, situacoes_compra: ["AI"], situacoes_venda, permissoes: { PRODUTO: { GET: true } }, permitir: { empresas, sem_empresas, marcas, fornecedores, setores, centros_custo }, listas: { empresas: [1], marcas, fornecedores, setores, centros_custo, setores_fila, tabelas_preco }, faturamento: [{ empresa, transacao, serie, plano, setor, faturar_venda, transacao_venda, serie_venda, plano_venda, setor_venda }] }</code>. As listas e o faturamento são regravados. 422 com <b>erros</b> quando há dados inválidos, 409 com token repetido. Exige 470.03.' */
	parametros.alterar(req, res);
});

router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros - Parâmetros da API']
	   #swagger.description = 'Exclui o parâmetro e as listas dele. O parâmetro 1 (fila de integração) não é excluído (409). Exige 470.04.' */
	parametros.excluir(req, res);
});

module.exports = router;
